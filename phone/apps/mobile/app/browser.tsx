import { useLingui } from "@lingui/react/macro";
import * as Clipboard from "expo-clipboard";
import { Stack, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { type ComponentRef, memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Animated,
  Image,
  type LayoutRectangle,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { NativeSymbol } from "../components/native/native-symbol";
import {
  browserAction,
  browserLive,
  click,
  controlLine,
  hover,
  type LiveFrame,
  isControlRefusal,
  key,
  type KeyName,
  LIVE_FPS,
  LIVE_START,
  type LiveState,
  liveEvent,
  movePointer,
  type Pointer,
  pointerAt,
  scroll,
  typed,
  typingChange,
  webAddress,
} from "../lib/ftbot/browser-live";
import {
  type BrowserStats,
  createFrameFeed,
  type FrameFeed,
  frameOf,
  frameRateFor,
} from "../lib/ftbot/browser-frames";
import {
  coast,
  follow,
  inView,
  type GestureMode,
  NO_ZOOM,
  pageAt,
  pan,
  PINCH_START,
  pinch,
  viewAt,
  type Zoom,
} from "../lib/ftbot/browser-gestures";
import { createInputQueue, type InputBody } from "../lib/ftbot/browser-input";
import { computerStatus, currentComputer, subscribeComputer } from "../lib/ftbot/computer";
import { native, useMobileTokens } from "../lib/native/native";
import { rpcQuery } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";

const MOVED = 8;
const WHEEL_SCALE = 2;
const DOUBLE_TAP_MS = 450;
const DOUBLE_TAP_SLOP = 0.02;
/** A finger held still this long before lifting ends the scroll without momentum. */
const FLICK_MS = 100;
/** Spreading with one finger still moves the midpoint half the spread change; a pan travels further than this share. */
const ONE_SIDED_PINCH = 0.75;
const CENTER: Pointer = { x: 0.5, y: 0.5 };

export default function BrowserScreen() {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const { botId = "", name } = useLocalSearchParams<{ botId?: string; name?: string }>();
  const bot = useScreenQuery(rpcQuery("bots/get", { botId }), { enabled: Boolean(botId) }).data;
  const threadId = bot?.threadId;
  const status = useSyncExternalStore(subscribeComputer, computerStatus);
  const route = status?.kind === "open" ? status.route : null;
  const currentRoute = useRef(route);
  currentRoute.current = route;
  const [live, setLive] = useState<LiveState>(LIVE_START);
  const [ended, setEnded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [stage, setStage] = useState<LayoutRectangle | null>(null);
  const [frame, setFrame] = useState<Pick<LiveFrame, "width" | "height"> | null>(null);
  const [showStats, setShowStats] = useState(false);
  const keyboardShown = useKeyboardState((state) => state.isVisible);
  const sent = useRef("");
  const keyboard = useRef<ComponentRef<typeof TextInput>>(null);
  const viewer = useRef<string | null>(null);
  viewer.current = live.viewerId;
  const mine = live.controller === "you";
  const holding = useRef(false);
  holding.current = mine;

  const act = (body: Record<string, unknown>) => {
    const client = currentComputer();
    const id = viewer.current;
    if (!client || !threadId || !id) return Promise.resolve();
    return browserAction(client, botId, threadId, id, body);
  };
  const failed = (cause: unknown) => {
    if (isControlRefusal(cause)) return;
    Alert.alert(t`Could not do that`, cause instanceof Error ? cause.message : String(cause));
  };
  const batch = useRef(1);
  batch.current = live.inputBatch;
  const feed = useMemo(
    () => createFrameFeed((seq) => latest.current.act({ type: "ack", seq })),
    [],
  );
  const input = useMemo(() => {
    const queue = createInputQueue(
      (body, requestId) => latest.current.act({ ...body, requestId }),
      (cause) => {
        latest.current.failed(cause);
        queueMicrotask(() => queue.clear());
      },
      { batchLimit: () => batch.current, onDelivered: (ms, bytes) => feed.sent(ms, bytes) },
    );
    return queue;
  }, []);
  const send = (body: InputBody) => input.enqueue(body);

  useEffect(() => {
    const client = currentComputer();
    if (!route || !client || !threadId) return;
    let stopped = false;
    let stream: Awaited<ReturnType<typeof browserLive>> | null = null;
    setLive(LIVE_START);
    setFrame(null);
    setEnded(false);
    feed.reset();
    input.clear();
    void (async () => {
      try {
        stream = await browserLive(client, botId, threadId);
        if (stopped) {
          stream.close();
          return;
        }
        let size: Pick<LiveFrame, "width" | "height"> | null = null;
        for await (const event of stream.events) {
          if (stopped) break;
          if (event.event !== "frame") {
            setLive((current) => liveEvent(current, event));
            continue;
          }
          const next = frameOf(event.data, event.bytes);
          if (!next) continue;
          if (!size) setLive((current) => liveEvent(current, event));
          if (!size || size.width !== next.width || size.height !== next.height) {
            size = { width: next.width, height: next.height };
            setFrame(size);
          }
          feed.push(next);
        }
      } catch (cause) {
        if (!stopped)
          setLive((current) => ({
            ...current,
            error: { message: cause instanceof Error ? cause.message : String(cause), retryable: true },
          }));
      }
      if (!stopped) setEnded(true);
    })();
    return () => {
      stopped = true;
      const id = viewer.current;
      const closing = stream;
      if (currentRoute.current === route && holding.current && id)
        void browserAction(client, botId, threadId, id, { type: "release" })
          .catch(() => undefined)
          .finally(() => closing?.close());
      else closing?.close();
    };
  }, [route, botId, threadId, attempt]);

  useEffect(() => {
    if (!live.binary || !live.viewerId) return;
    let asked = LIVE_FPS;
    const timer = setInterval(() => {
      const fps = frameRateFor(feed.stats().latencyMs);
      if (fps === asked) return;
      asked = fps;
      void latest.current.act({ type: "frame_rate", fps }).catch(() => undefined);
    }, 2_000);
    return () => clearInterval(timer);
  }, [live.binary, live.viewerId]);

  useEffect(() => {
    input.clear();
  }, [mine]);

  const shown = useMemo(() => {
    if (!stage || !frame) return null;
    const scale = Math.min(stage.width / frame.width, stage.height / frame.height);
    return { width: frame.width * scale, height: frame.height * scale };
  }, [stage, frame]);

  const [mode, setMode] = useState<GestureMode>("trackpad");
  const pointer = useRef<Pointer>(CENTER);
  const drawn = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const zoom = useRef<Zoom>(NO_ZOOM);
  const zoomScale = useRef(new Animated.Value(1)).current;
  const zoomShift = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const surface = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0 });
  const measure = () => surface.current?.measureInWindow((x, y) => (origin.current = { x, y }));
  const draw = () => {
    const size = latest.current.shown;
    if (!size) return;
    const at = viewAt(zoom.current, pointer.current);
    drawn.setValue({ x: at.x * size.width, y: at.y * size.height });
  };
  const applyZoom = (next: Zoom) => {
    zoom.current = next;
    const size = latest.current.shown;
    if (!size) return;
    zoomScale.setValue(next.scale);
    zoomShift.setValue({ x: -next.x * size.width * next.scale, y: -next.y * size.height * next.scale });
    draw();
  };
  useEffect(() => applyZoom(zoom.current), [shown?.width, shown?.height]);
  useEffect(() => applyZoom(NO_ZOOM), [frame?.width, frame?.height]);

  const glide = useRef<number | null>(null);
  const stopGlide = () => {
    if (glide.current !== null) cancelAnimationFrame(glide.current);
    glide.current = null;
  };
  const startGlide = (velocity: { x: number; y: number }, at: { x: number; y: number }) => {
    stopGlide();
    let left: { x: number; y: number } | null = velocity;
    const step = () => {
      if (!left || !latest.current.mine) return void (glide.current = null);
      if (Math.round(left.x) || Math.round(left.y)) latest.current.send(scroll(at, left.x, left.y));
      left = coast(left);
      glide.current = requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
  };
  useEffect(() => stopGlide, []);

  const gesture = useRef({
    moved: false,
    movedAt: 0,
    fingers: 1,
    lastX: 0,
    lastY: 0,
    start: { x: 0, y: 0 },
    two: null as {
      spread: number;
      first: number;
      mid: { x: number; y: number };
      start: { x: number; y: number };
      kind: "pinch" | "pan" | null;
    } | null,
  });
  const lastTap = useRef({ at: 0, pointer: CENTER, clicks: 0 });
  const latest = useRef({ mine, shown, frame, act, failed, send, mode });
  latest.current = { mine, shown, frame, act, failed, send, mode };
  const touches = useMemo(() => {
    const viewPoint = (x: number, y: number) => {
      const size = latest.current.shown!;
      return { x: (x - origin.current.x) / size.width, y: (y - origin.current.y) / size.height };
    };
    const wheel = () => {
      const { shown: size, frame: page } = latest.current;
      return (page!.width / size!.width) * (WHEEL_SCALE / zoom.current.scale);
    };
    const tap = (at: Pointer) => {
      const page = latest.current.frame!;
      const now = Date.now();
      const before = lastTap.current;
      const near =
        Math.abs(before.pointer.x - at.x) <= DOUBLE_TAP_SLOP && Math.abs(before.pointer.y - at.y) <= DOUBLE_TAP_SLOP;
      const clicks = now - before.at < DOUBLE_TAP_MS && near ? (before.clicks % 3) + 1 : 1;
      lastTap.current = { at: now, pointer: at, clicks };
      latest.current.send(click(pointerAt(at, page), clicks));
    };
    const twoFingers = (a: { pageX: number; pageY: number }, b: { pageX: number; pageY: number }) => {
      const now = gesture.current;
      const size = latest.current.shown!;
      const spread = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
      const mid = { x: (a.pageX + b.pageX) / 2, y: (a.pageY + b.pageY) / 2 };
      now.fingers = 2;
      now.moved = true;
      now.movedAt = Date.now();
      const two = now.two;
      if (!two || !(two.spread > 0)) {
        now.two = { spread, first: spread, mid, start: mid, kind: null };
        return;
      }
      const dx = mid.x - two.mid.x;
      const dy = mid.y - two.mid.y;
      if (!two.kind) {
        if (Math.abs(spread / two.first - 1) > PINCH_START) two.kind = "pinch";
        else {
          const travel = Math.hypot(mid.x - two.start.x, mid.y - two.start.y);
          if (travel > MOVED / 2 && travel > Math.abs(spread - two.first) * ONE_SIDED_PINCH) two.kind = "pan";
        }
      }
      if (latest.current.mode === "trackpad" && two.kind === "pan") {
        const scale = wheel();
        latest.current.send(scroll(pointerAt(pointer.current, latest.current.frame!), -dx * scale, -dy * scale));
      } else if (two.kind) {
        const zoomed = pinch(zoom.current, spread / two.spread, viewPoint(two.mid.x, two.mid.y));
        applyZoom(pan(zoomed, dx / size.width, dy / size.height));
        if (latest.current.mode === "trackpad") {
          pointer.current = inView(zoom.current, pointer.current);
          draw();
        }
      }
      two.spread = spread;
      two.mid = mid;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => latest.current.mine,
      onMoveShouldSetPanResponder: () => latest.current.mine,
      onPanResponderGrant: (event, start) => {
        stopGlide();
        measure();
        gesture.current = {
          moved: false,
          movedAt: 0,
          fingers: start.numberActiveTouches,
          lastX: 0,
          lastY: 0,
          start: { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY },
          two: null,
        };
      },
      onPanResponderStart: (_, start) => {
        gesture.current.fingers = Math.max(gesture.current.fingers, start.numberActiveTouches);
      },
      onPanResponderMove: (event, move) => {
        const { shown: size, frame: page } = latest.current;
        if (!size || !page) return;
        const now = gesture.current;
        const fingers = event.nativeEvent.touches;
        if (fingers.length >= 2) return twoFingers(fingers[0]!, fingers[1]!);
        if (now.fingers > 1) return;
        if (!now.moved && Math.hypot(move.dx, move.dy) < MOVED) return;
        now.moved = true;
        now.movedAt = Date.now();
        const stepX = move.dx - now.lastX;
        const stepY = move.dy - now.lastY;
        now.lastX = move.dx;
        now.lastY = move.dy;
        if (latest.current.mode === "touch") {
          const scale = wheel();
          const at = pageAt(zoom.current, viewPoint(now.start.x, now.start.y));
          latest.current.send(scroll(pointerAt(at, page), -stepX * scale, -stepY * scale));
          return;
        }
        const scale = zoom.current.scale;
        const speed = (Math.hypot(move.vx, move.vy) * 1000) / (size.width * scale);
        pointer.current = movePointer(pointer.current, stepX / (size.width * scale), stepY / (size.height * scale), speed);
        if (zoom.current.scale > 1) applyZoom(follow(zoom.current, pointer.current));
        else draw();
        latest.current.send(hover(pointerAt(pointer.current, page)));
      },
      onPanResponderRelease: (_, end) => {
        const { frame: page } = latest.current;
        if (!page) return;
        const now = gesture.current;
        const touch = latest.current.mode === "touch";
        const scrolled = now.moved && (touch ? now.fingers === 1 : now.two?.kind === "pan");
        if (scrolled) {
          if (Date.now() - now.movedAt > FLICK_MS) return;
          const scale = wheel() * 16;
          const from = touch ? pageAt(zoom.current, viewPoint(now.start.x, now.start.y)) : pointer.current;
          startGlide({ x: -end.vx * scale, y: -end.vy * scale }, pointerAt(from, page));
          return;
        }
        if (now.moved || now.fingers > 1) return;
        if (touch) {
          pointer.current = pageAt(zoom.current, viewPoint(now.start.x, now.start.y));
          draw();
        }
        tap(pointer.current);
      },
    });
  }, []);

  useEffect(() => {
    if (!mine) keyboard.current?.blur();
  }, [mine]);

  const toggleKeyboard = () => {
    const input = keyboard.current;
    if (keyboardShown) return input?.blur();
    if (input?.isFocused()) input.blur();
    input?.focus();
  };
  const take = () => void act({ type: "take" }).catch(failed);
  const handBack = () => {
    keyboard.current?.blur();
    void input
      .drain()
      .then(() => act({ type: "release" }))
      .catch(failed);
  };
  const goTo = () => {
    Alert.prompt(
      t`Open a page`,
      undefined,
      [
        { text: t`Cancel`, style: "cancel" },
        {
          text: t`Open`,
          onPress: (value?: string) => {
            const url = webAddress(value ?? "");
            if (!url) return Alert.alert(t`Not a web address`, t`Type an address like tiktok.com.`);
            void act({ type: "navigate", url }).catch(failed);
          },
        },
      ],
      "plain-text",
      live.url,
      "url",
    );
  };
  const pickTab = () => {
    const tabs = live.tabs;
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: t`Tabs`,
        options: [
          ...tabs.map((tab) => `${tab.active ? "✓ " : ""}${tab.title || tab.url || t`New tab`}`),
          t`New tab`,
          t`Cancel`,
        ],
        cancelButtonIndex: tabs.length + 1,
      },
      (index) => {
        if (index < tabs.length)
          void act({ type: "tab-select", tabId: tabs[index]!.tabId }).catch(failed);
        else if (index === tabs.length) void act({ type: "tab-new" }).catch(failed);
      },
    );
  };
  const onType = (text: string) => {
    const { erase, add } = typingChange(sent.current, text);
    sent.current = text;
    for (let left = erase; left > 0; left -= 1) send(key("Backspace"));
    for (const chunk of typed(add)) send(chunk);
  };
  const paste = async () => {
    const text = await Clipboard.getStringAsync().catch(() => "");
    if (!text) return Alert.alert(t`Nothing to paste`, t`Copy some text on this iPhone first.`);
    for (const chunk of typed(text)) send(chunk);
  };
  const press = (name: KeyName) => send(key(name));

  const tool = (
    ios: string,
    android: Parameters<typeof NativeSymbol>[0]["android"],
    label: string,
    run: () => void,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={!mine}
      onPress={run}
      hitSlop={8}
      style={[styles.tool, { backgroundColor: native.fill }]}
    >
      <NativeSymbol
        ios={ios}
        android={android}
        size={20}
        color={mine ? native.label : native.tertiaryLabel}
      />
    </Pressable>
  );
  const keys: Array<{ name: KeyName; label: string; accessibilityLabel: string }> = [
    { name: "Escape", label: "Esc", accessibilityLabel: t`Escape` },
    { name: "Tab", label: "Tab", accessibilityLabel: t`Tab` },
    { name: "ArrowLeft", label: "←", accessibilityLabel: t`Left` },
    { name: "ArrowUp", label: "↑", accessibilityLabel: t`Up` },
    { name: "ArrowDown", label: "↓", accessibilityLabel: t`Down` },
    { name: "ArrowRight", label: "→", accessibilityLabel: t`Right` },
  ];
  const tabCount = live.tabs.length;
  const shownName = bot?.name ?? name;
  const headerHeight = useHeaderHeight();
  const closedLine = live.error?.message ?? t`The browser view closed.`;

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={{ flex: 1, paddingTop: headerHeight, backgroundColor: native.page }}
    >
      <Stack.Screen
        options={{
          title: shownName ? t`${shownName}'s browser` : t`Browser`,
          headerRight: () =>
            live.viewerId ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={mine ? t`Hand back` : t`Take over`}
                onPress={mine ? handBack : take}
                hitSlop={8}
              >
                <NativeSymbol
                  ios={mine ? "hand.raised.slash" : "hand.point.up.left"}
                  android={mine ? "hand-left" : "hand-left-outline"}
                  size={20}
                  color={tokens.primary}
                />
              </Pressable>
            ) : null,
        }}
      />
      <View style={styles.addressRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t`Address`}
          disabled={!mine}
          onPress={goTo}
          style={[styles.address, { backgroundColor: native.fill }]}
        >
          <NativeSymbol ios="globe" android="globe-outline" size={14} color={native.secondaryLabel} />
          <Text numberOfLines={1} style={[styles.footnote, { color: native.label, flex: 1 }]}>
            {live.url || t`No page open`}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t`Reload`}
          disabled={!mine}
          onPress={() => void act({ type: "reload" }).catch(failed)}
          hitSlop={8}
          style={styles.reload}
        >
          <NativeSymbol
            ios="arrow.clockwise"
            android="refresh"
            size={17}
            color={mine ? native.label : native.tertiaryLabel}
          />
        </Pressable>
      </View>
      <View style={styles.stage} onLayout={(event) => setStage(event.nativeEvent.layout)}>
        {frame && shown ? (
          <View
            ref={surface}
            onLayout={measure}
            style={{ width: shown.width, height: shown.height, overflow: "hidden" }}
            {...touches.panHandlers}
          >
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                {
                  transformOrigin: [0, 0, 0],
                  transform: [{ translateX: zoomShift.x }, { translateY: zoomShift.y }, { scale: zoomScale }],
                },
              ]}
            >
              <FrameView feed={feed} label={t`The page the bot's browser shows`} />
            </Animated.View>
            {showStats ? <StatsView feed={feed} /> : null}
            {mine && mode === "trackpad" ? (
              <Animated.View
                pointerEvents="none"
                style={[styles.pointer, { transform: drawn.getTranslateTransform() }]}
              >
                <NativeSymbol ios="cursorarrow" android="navigate" size={24} color="#ffffff" />
              </Animated.View>
            ) : null}
          </View>
        ) : live.error || ended ? (
          <View style={styles.center}>
            <Text style={[styles.body, { color: native.secondaryLabel }]}>{closedLine}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setAttempt((count) => count + 1)}
              style={[styles.retry, { borderColor: native.separator }]}
            >
              <Text style={[styles.headerAction, { color: tokens.primary }]}>{t`Try again`}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.center}>
            <ActivityIndicator />
            {live.waiting ? (
              <Text style={[styles.footnote, { color: native.secondaryLabel }]}>
                {t`The browser is starting…`}
              </Text>
            ) : null}
          </View>
        )}
      </View>
      {frame && (live.error || ended) ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setAttempt((count) => count + 1)}
          style={styles.note}
        >
          <Text style={[styles.footnote, { color: tokens.destructive, textAlign: "center" }]}>
            {closedLine} {t`Tap to reconnect.`}
          </Text>
        </Pressable>
      ) : (
        <Text
          onLongPress={() => setShowStats((on) => !on)}
          style={[styles.footnote, styles.note, { color: native.secondaryLabel }]}
        >
          {!mine
            ? controlLine(live.controller)
            : mode === "trackpad"
              ? t`Drag to move the pointer, tap to click, swipe with two fingers to scroll, and pinch to zoom.`
              : t`Tap to click, swipe to scroll, and pinch or drag with two fingers to zoom.`}
        </Text>
      )}
      {mine && keyboardShown ? (
        <View style={styles.keys}>
          {keys.map((item) => (
            <Pressable
              key={item.name}
              accessibilityRole="button"
              accessibilityLabel={item.accessibilityLabel}
              onPress={() => press(item.name)}
              style={[styles.key, { backgroundColor: native.fill }]}
            >
              <Text style={[styles.keyLabel, { color: native.label }]}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={[styles.toolbar, { paddingBottom: keyboardShown ? 8 : 28 }]}>
        {tool("chevron.left", "chevron-back", t`Back`, () => void act({ type: "back" }).catch(failed))}
        {tool("chevron.right", "chevron-forward", t`Forward`, () =>
          void act({ type: "forward" }).catch(failed),
        )}
        {tool("doc.on.clipboard", "clipboard-outline", t`Paste`, () => void paste())}
        {mode === "trackpad"
          ? tool("cursorarrow", "navigate-outline", t`Trackpad mode: switch to touch`, () => setMode("touch"))
          : tool("hand.point.up.left", "hand-left-outline", t`Touch mode: switch to trackpad`, () =>
              setMode("trackpad"),
            )}
        {tool(
          keyboardShown ? "keyboard.chevron.compact.down" : "keyboard",
          "keypad-outline",
          keyboardShown ? t`Hide keyboard` : t`Show keyboard`,
          toggleKeyboard,
        )}
        {tool(
          tabCount > 0 && tabCount <= 50 ? `${tabCount}.square` : "square.on.square",
          "copy-outline",
          t`Tabs`,
          pickTab,
        )}
      </View>
      <TextInput
        ref={keyboard}
        onChangeText={onType}
        onKeyPress={(event) => {
          if (event.nativeEvent.key === "Backspace" && !sent.current) send(key("Backspace"));
        }}
        onSubmitEditing={() => send(key("Enter"))}
        submitBehavior="submit"
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.hidden}
      />
    </KeyboardAvoidingView>
  );
}

const FrameView = memo(function FrameView({ feed, label }: { feed: FrameFeed; label: string }) {
  const { shown, painting } = useSyncExternalStore(feed.subscribe, feed.current);
  const top = painting ?? shown;
  return (
    <>
      {shown ? <Image source={{ uri: shown.uri }} style={StyleSheet.absoluteFill} fadeDuration={0} /> : null}
      {top ? (
        <Image
          source={{ uri: top.uri }}
          style={StyleSheet.absoluteFill}
          fadeDuration={0}
          onLoad={() => feed.painted(top.seq)}
          onError={() => feed.painted(top.seq)}
          accessibilityLabel={label}
        />
      ) : null}
    </>
  );
});

function StatsView({ feed }: { feed: FrameFeed }) {
  const { t } = useLingui();
  const [stats, setStats] = useState<BrowserStats>(feed.stats);
  useEffect(() => {
    const timer = setInterval(() => setStats(feed.stats()), 1_000);
    return () => clearInterval(timer);
  }, [feed]);
  const latency = stats.latencyMs === null ? "–" : String(stats.latencyMs);
  const { fps, downKBps: down, upKBps: up, skipped } = stats;
  return (
    <View pointerEvents="none" style={styles.stats}>
      <Text style={styles.statsText}>
        {t`Delay ${latency} ms · ${fps} fps · ↓ ${down} KB/s · ↑ ${up} KB/s · skipped ${skipped}`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stats: {
    position: "absolute",
    left: 6,
    top: 6,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  statsText: { color: "#ffffff", fontSize: 11, fontVariant: ["tabular-nums"] },
  addressRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 12,
    marginVertical: 8,
  },
  address: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    minHeight: 36,
    borderRadius: 18,
  },
  reload: { padding: 8 },
  stage: { flex: 1, alignItems: "center", justifyContent: "center" },
  pointer: {
    position: "absolute",
    left: -5,
    top: -3,
    shadowColor: "#000000",
    shadowOpacity: 0.6,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
  },
  center: { alignItems: "center", gap: 12, padding: 24 },
  retry: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  note: { paddingHorizontal: 16, paddingVertical: 8, textAlign: "center" },
  keys: { flexDirection: "row", gap: 6, paddingHorizontal: 12, paddingBottom: 8 },
  key: { flex: 1, minHeight: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  keyLabel: { fontSize: 15, fontWeight: "500" },
  toolbar: {
    flexDirection: "row",
    justifyContent: "space-around",
    paddingTop: 8,
    paddingHorizontal: 12,
  },
  tool: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  hidden: { position: "absolute", width: 1, height: 1, opacity: 0, left: -10 },
  headerAction: { fontSize: 17, fontWeight: "600" },
  body: { fontSize: 17, textAlign: "center" },
  footnote: { fontSize: 13 },
});
