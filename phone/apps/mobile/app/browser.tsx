import { useLingui } from "@lingui/react/macro";
import { Stack, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { type ComponentRef, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Image,
  type LayoutRectangle,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { NativeSymbol } from "../components/native/native-symbol";
import {
  browserAction,
  browserLive,
  click,
  controlLine,
  key,
  LIVE_START,
  type LiveState,
  liveEvent,
  pagePoint,
  scroll,
  typed,
  typingChange,
  webAddress,
} from "../lib/ftbot/browser-live";
import { computerStatus, currentComputer, subscribeComputer } from "../lib/ftbot/computer";
import { native, useMobileTokens } from "../lib/native/native";
import { rpcQuery } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";

const MOVED = 8;
const WHEEL_SCALE = 2;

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
  const [under, setUnder] = useState<string | null>(null);
  const sent = useRef("");
  const typing = useRef(Promise.resolve());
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
  const failed = (cause: unknown) =>
    Alert.alert(t`Could not do that`, cause instanceof Error ? cause.message : String(cause));

  useEffect(() => {
    const client = currentComputer();
    if (!route || !client || !threadId) return;
    let stopped = false;
    let stream: Awaited<ReturnType<typeof browserLive>> | null = null;
    setLive(LIVE_START);
    setEnded(false);
    void (async () => {
      try {
        stream = await browserLive(client, botId, threadId);
        if (stopped) {
          stream.close();
          return;
        }
        for await (const event of stream.events) {
          if (stopped) break;
          setLive((current) => liveEvent(current, event));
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

  const frame = live.frame;
  useEffect(() => {
    if (frame) void act({ type: "ack", seq: frame.seq }).catch(() => undefined);
  }, [frame?.seq]);

  const shown = useMemo(() => {
    if (!stage || !frame) return null;
    const scale = Math.min(stage.width / frame.width, stage.height / frame.height);
    return { width: frame.width * scale, height: frame.height * scale };
  }, [stage, frame?.width, frame?.height]);

  const gesture = useRef({ x: 0, y: 0, moved: false, lastX: 0, lastY: 0 });
  const latest = useRef({ mine, shown, frame, act });
  latest.current = { mine, shown, frame, act };
  const touches = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => latest.current.mine,
        onMoveShouldSetPanResponder: () => latest.current.mine,
        onPanResponderGrant: (event) => {
          const { locationX, locationY } = event.nativeEvent;
          gesture.current = { x: locationX, y: locationY, moved: false, lastX: 0, lastY: 0 };
        },
        onPanResponderMove: (_, move) => {
          const { shown: size, frame: page } = latest.current;
          if (!size || !page) return;
          const now = gesture.current;
          if (!now.moved && Math.hypot(move.dx, move.dy) < MOVED) return;
          now.moved = true;
          const scale = (page.width / size.width) * WHEEL_SCALE;
          const deltaX = -(move.dx - now.lastX) * scale;
          const deltaY = -(move.dy - now.lastY) * scale;
          now.lastX = move.dx;
          now.lastY = move.dy;
          void latest.current
            .act(scroll(pagePoint({ x: now.x, y: now.y }, size, page), deltaX, deltaY))
            .catch(() => undefined);
        },
        onPanResponderRelease: () => {
          const { shown: size, frame: page } = latest.current;
          if (!size || !page || gesture.current.moved) return;
          void latest.current.act(click(pagePoint(gesture.current, size, page))).catch(failed);
        },
      }),
    [],
  );

  useEffect(() => {
    if (!mine) keyboard.current?.blur();
  }, [mine]);

  const showKeyboard = () => {
    const input = keyboard.current;
    if (input?.isFocused()) input.blur();
    input?.focus();
  };
  const take = () => void act({ type: "take" }).catch(failed);
  const handBack = () => {
    keyboard.current?.blur();
    void act({ type: "release" }).catch(failed);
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
  const inOrder = (run: () => Promise<unknown>) => {
    typing.current = typing.current
      .then(run)
      .then(() => undefined)
      .catch(failed);
  };
  const onType = (text: string) => {
    const { erase, add } = typingChange(sent.current, text);
    sent.current = text;
    if (!erase && !add) return;
    inOrder(async () => {
      for (let left = erase; left > 0; left -= 1) await act(key("Backspace"));
      for (const chunk of typed(add)) await act(chunk);
    });
  };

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
      style={styles.tool}
    >
      <NativeSymbol
        ios={ios}
        android={android}
        size={20}
        color={mine ? native.label : native.tertiaryLabel}
      />
    </Pressable>
  );
  const shownName = bot?.name ?? name;
  const headerHeight = useHeaderHeight();
  const closedLine = live.error?.message ?? t`The browser view closed.`;

  return (
    <View style={{ flex: 1, paddingTop: headerHeight, backgroundColor: native.page }}>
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
      <View style={styles.stage} onLayout={(event) => setStage(event.nativeEvent.layout)}>
        {frame && shown ? (
          <View style={{ width: shown.width, height: shown.height }} {...touches.panHandlers}>
            {under ? <Image source={{ uri: under }} style={StyleSheet.absoluteFill} /> : null}
            <Image
              source={{ uri: frame.uri }}
              style={StyleSheet.absoluteFill}
              onLoad={() => setUnder(frame.uri)}
              accessibilityLabel={t`The page the bot's browser shows`}
            />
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
        <Text style={[styles.footnote, styles.note, { color: native.secondaryLabel }]}>
          {controlLine(live.controller)}
        </Text>
      )}
      <View style={[styles.toolbar, { borderTopColor: native.separator }]}>
        {tool("chevron.left", "chevron-back", t`Back`, () => void act({ type: "back" }).catch(failed))}
        {tool("chevron.right", "chevron-forward", t`Forward`, () =>
          void act({ type: "forward" }).catch(failed),
        )}
        {tool("arrow.clockwise", "refresh", t`Reload`, () => void act({ type: "reload" }).catch(failed))}
        {tool("square.on.square", "copy-outline", t`Tabs`, pickTab)}
        {tool("keyboard", "keypad-outline", t`Show keyboard`, showKeyboard)}
      </View>
      <TextInput
        ref={keyboard}
        onChangeText={onType}
        onKeyPress={(event) => {
          if (event.nativeEvent.key === "Backspace" && !sent.current) inOrder(() => act(key("Backspace")));
        }}
        onSubmitEditing={() => inOrder(() => act(key("Enter")))}
        submitBehavior="submit"
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.hidden}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  address: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginHorizontal: 12,
    marginVertical: 8,
    paddingHorizontal: 12,
    minHeight: 36,
    borderRadius: 18,
  },
  stage: { flex: 1, alignItems: "center", justifyContent: "center" },
  center: { alignItems: "center", gap: 12, padding: 24 },
  retry: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  note: { paddingHorizontal: 16, paddingVertical: 8, textAlign: "center" },
  toolbar: {
    flexDirection: "row",
    justifyContent: "space-around",
    paddingTop: 8,
    paddingBottom: 28,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tool: { padding: 8 },
  hidden: { position: "absolute", width: 1, height: 1, opacity: 0, left: -10 },
  headerAction: { fontSize: 17, fontWeight: "600" },
  body: { fontSize: 17, textAlign: "center" },
  footnote: { fontSize: 13 },
});
