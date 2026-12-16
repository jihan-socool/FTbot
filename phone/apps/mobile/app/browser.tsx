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
import { createInputQueue, type InputBody } from "../lib/ftbot/browser-input";
import { computerStatus, currentComputer, subscribeComputer } from "../lib/ftbot/computer";
import { native, useMobileTokens } from "../lib/native/native";
import { rpcQuery } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";

const MOVED = 8;
const WHEEL_SCALE = 2;
const DOUBLE_TAP_MS = 450;
const DOUBLE_TAP_SLOP = 0.02;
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

  const pointer = useRef<Pointer>(CENTER);
  const drawn = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const draw = () => {
    const size = latest.current.shown;
    if (size) drawn.setValue({ x: pointer.current.x * size.width, y: pointer.current.y * size.height });
  };
  useEffect(draw, [shown?.width, shown?.height]);

  const gesture = useRef({ moved: false, fingers: 1, lastX: 0, lastY: 0 });
  const lastTap = useRef({ at: 0, pointer: CENTER, clicks: 0 });
  const latest = useRef({ mine, shown, frame, act, failed, send });
  latest.current = { mine, shown, frame, act, failed, send };
  const touches = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => latest.current.mine,
        onMoveShouldSetPanResponder: () => latest.current.mine,
        onPanResponderGrant: (_, start) => {
          gesture.current = { moved: false, fingers: start.numberActiveTouches, lastX: 0, lastY: 0 };
        },
        onPanResponderStart: (_, start) => {
          gesture.current.fingers = Math.max(gesture.current.fingers, start.numberActiveTouches);
        },
        onPanResponderMove: (_, move) => {
          const { shown: size, frame: page } = latest.current;
          if (!size || !page) return;
          const now = gesture.current;
          now.fingers = Math.max(now.fingers, move.numberActiveTouches);
          if (!now.moved && Math.hypot(move.dx, move.dy) < MOVED) return;
          now.moved = true;
          const stepX = move.dx - now.lastX;
          const stepY = move.dy - now.lastY;
          now.lastX = move.dx;
          now.lastY = move.dy;
          if (now.fingers > 1) {
            const scale = (page.width / size.width) * WHEEL_SCALE;
            latest.current.send(scroll(pointerAt(pointer.current, page), -stepX * scale, -stepY * scale));
            return;
          }
          const speed = (Math.hypot(move.vx, move.vy) * 1000) / size.width;
          pointer.current = movePointer(pointer.current, stepX / size.width, stepY / size.height, speed);
          draw();
          latest.current.send(hover(pointerAt(pointer.current, page)));
        },
        onPanResponderRelease: () => {
          const { frame: page } = latest.current;
          if (!page || gesture.current.moved || gesture.current.fingers > 1) return;
          const now = Date.now();
          const before = lastTap.current;
          const near =
            Math.abs(before.pointer.x - pointer.current.x) <= DOUBLE_TAP_SLOP &&
            Math.abs(before.pointer.y - pointer.current.y) <= DOUBLE_TAP_SLOP;
          const clicks = now - before.at < DOUBLE_TAP_MS && near ? (before.clicks % 3) + 1 : 1;
          lastTap.current = { at: now, pointer: pointer.current, clicks };
          latest.current.send(click(pointerAt(pointer.current, page), clicks));
        },
      }),
    [],
  );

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
              <Pressable accessibilityRole="button" onPress={mine ? handBack : take} hitSlop={8}>
                <Text style={[styles.headerAction, { color: tokens.primary }]}>
                  {mine ? t`Hand back` : t`Take over`}
                </Text>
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
          <View style={{ width: shown.width, height: shown.height }} {...touches.panHandlers}>
            <FrameView feed={feed} label={t`The page the bot's browser shows`} />
            {showStats ? <StatsView feed={feed} /> : null}
            {mine ? (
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
          {mine
            ? t`Drag to move the pointer, tap to click, and swipe with two fingers to scroll.`
            : controlLine(live.controller)}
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
