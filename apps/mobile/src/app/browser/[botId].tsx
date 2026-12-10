import { Stack, useLocalSearchParams } from "expo-router";
import { SymbolView, type SFSymbol } from "expo-symbols";
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { ActionSheetIOS, ActivityIndicator, Alert, Image, PanResponder, Pressable, StyleSheet, Text, TextInput, View, type LayoutRectangle } from "react-native";

import { CONTROL_LINE, LIVE_START, click, key, liveEvent, pagePoint, scroll, typed, webAddress, type LiveState } from "../../lib/browser-live.ts";
import { useFtbot } from "../../state/ftbot.tsx";
import { type, useTheme } from "../../ui/theme.ts";

const MOVED = 8;
const WHEEL_SCALE = 2;

export default function BrowserScreen() {
  const theme = useTheme();
  const { botId } = useLocalSearchParams<{ botId: string }>();
  const { model, status, browserLive, browserAction } = useFtbot();
  const bot = model.bots.find((item) => item.id === botId);
  const threadId = bot?.threadId;
  const route = status?.kind === "open" ? status.route : null;
  const currentRoute = useRef(route);
  currentRoute.current = route;
  const [live, setLive] = useState<LiveState>(LIVE_START);
  const [ended, setEnded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [stage, setStage] = useState<LayoutRectangle | null>(null);
  const [under, setUnder] = useState<string | null>(null);
  const [typing, setTyping] = useState("");
  const keyboard = useRef<ComponentRef<typeof TextInput>>(null);
  const viewer = useRef<string | null>(null);
  viewer.current = live.viewerId;
  const mine = live.controller === "you";
  const holding = useRef(false);
  holding.current = mine;

  const calls = useRef({ browserLive, browserAction });
  calls.current = { browserLive, browserAction };

  const act = (body: Record<string, unknown>) => {
    const id = viewer.current;
    if (!bot || !threadId || !id) return Promise.resolve();
    return browserAction(bot.id, threadId, id, body);
  };
  const failed = (cause: unknown) => Alert.alert("Not done", cause instanceof Error ? cause.message : String(cause));

  useEffect(() => {
    if (!route || !bot || !threadId) return;
    let stopped = false;
    let stream: Awaited<ReturnType<typeof browserLive>> | null = null;
    setLive(LIVE_START);
    setEnded(false);
    void (async () => {
      try {
        stream = await calls.current.browserLive(bot.id, threadId);
        if (stopped) { stream.close(); return; }
        for await (const event of stream.events) {
          if (stopped) break;
          setLive((current) => liveEvent(current, event));
        }
      } catch (cause) {
        if (!stopped) setLive((current) => ({ ...current, error: { message: cause instanceof Error ? cause.message : String(cause), retryable: true } }));
      }
      if (!stopped) setEnded(true);
    })();
    return () => {
      stopped = true;
      const id = viewer.current;
      const closing = stream;
      const leaving = currentRoute.current === route;
      if (leaving && holding.current && id) void calls.current.browserAction(bot.id, threadId, id, { type: "release" }).catch(() => undefined).finally(() => closing?.close());
      else closing?.close();
    };
  }, [route, bot?.id, threadId, attempt]);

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
  const latest = useRef({ mine, shown, frame });
  latest.current = { mine, shown, frame };
  const touches = useMemo(() => PanResponder.create({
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
      const scale = page.width / size.width * WHEEL_SCALE;
      const deltaX = -(move.dx - now.lastX) * scale;
      const deltaY = -(move.dy - now.lastY) * scale;
      now.lastX = move.dx;
      now.lastY = move.dy;
      void act(scroll(pagePoint({ x: now.x, y: now.y }, size, page), deltaX, deltaY)).catch(() => undefined);
    },
    onPanResponderRelease: () => {
      const { shown: size, frame: page } = latest.current;
      if (!size || !page || gesture.current.moved) return;
      void act(click(pagePoint(gesture.current, size, page))).catch(failed);
    },
  }), []);

  const take = () => void act({ type: "take" }).catch(failed);
  const handBack = () => {
    keyboard.current?.blur();
    void act({ type: "release" }).catch(failed);
  };
  const goTo = () => {
    Alert.prompt("Open a page", undefined, [
      { text: "Cancel", style: "cancel" },
      { text: "Open", onPress: (value?: string) => {
        const url = webAddress(value ?? "");
        if (!url) return Alert.alert("Not a web address", "Type an address like tiktok.com.");
        void act({ type: "navigate", url }).catch(failed);
      } },
    ], "plain-text", live.url, "url");
  };
  const pickTab = () => {
    const tabs = live.tabs;
    ActionSheetIOS.showActionSheetWithOptions(
      { title: "Tabs", options: [...tabs.map((tab) => `${tab.active ? "✓ " : ""}${tab.title || tab.url || "New tab"}`), "New tab", "Cancel"], cancelButtonIndex: tabs.length + 1 },
      (index) => {
        if (index < tabs.length) void act({ type: "tab-select", tabId: tabs[index]!.tabId }).catch(failed);
        else if (index === tabs.length) void act({ type: "tab-new" }).catch(failed);
      },
    );
  };
  const onType = (text: string) => {
    if (!text) return;
    setTyping("");
    void act(typed(text)).catch(failed);
  };

  const tool = (name: SFSymbol, label: string, run: () => void, enabled = mine) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={!enabled} onPress={run} hitSlop={8} style={styles.tool}>
      <SymbolView name={name} size={20} tintColor={enabled ? theme.text : theme.faint} />
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <Stack.Screen
        options={{
          title: bot ? `${bot.name}'s browser` : "Browser",
          headerRight: () =>
            live.viewerId ? (
              <Pressable accessibilityRole="button" onPress={mine ? handBack : take} hitSlop={8}>
                <Text style={[type.headline, { color: theme.working }]}>{mine ? "Hand back" : "Take over"}</Text>
              </Pressable>
            ) : null,
        }}
      />
      <Pressable accessibilityRole="button" accessibilityLabel="Address" disabled={!mine} onPress={goTo} style={[styles.address, { backgroundColor: theme.surface }]}>
        <SymbolView name="globe" size={14} tintColor={theme.muted} />
        <Text numberOfLines={1} style={[type.footnote, { color: theme.text, flex: 1 }]}>{live.url || "No page open"}</Text>
      </Pressable>
      <View style={styles.stage} onLayout={(event) => setStage(event.nativeEvent.layout)}>
        {frame && shown ? (
          <View style={{ width: shown.width, height: shown.height }} {...touches.panHandlers}>
            {under ? <Image source={{ uri: under }} style={StyleSheet.absoluteFill} /> : null}
            <Image source={{ uri: frame.uri }} style={StyleSheet.absoluteFill} onLoad={() => setUnder(frame.uri)} accessibilityLabel="The page the bot's browser shows" />
          </View>
        ) : live.error || ended ? (
          <View style={styles.center}>
            <Text style={[type.body, { color: theme.muted, textAlign: "center" }]}>{live.error?.message ?? "The browser view closed."}</Text>
            <Pressable accessibilityRole="button" onPress={() => setAttempt((count) => count + 1)} style={[styles.retry, { borderColor: theme.border }]}>
              <Text style={[type.headline, { color: theme.working }]}>Try again</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.center}>
            <ActivityIndicator />
            {live.waiting ? <Text style={[type.footnote, { color: theme.muted }]}>The browser is starting…</Text> : null}
          </View>
        )}
      </View>
      {frame && (live.error || ended) ? (
        <Pressable accessibilityRole="button" onPress={() => setAttempt((count) => count + 1)} style={styles.note}>
          <Text style={[type.footnote, { color: theme.danger, textAlign: "center" }]}>{live.error?.message ?? "The browser view closed."} Tap to reconnect.</Text>
        </Pressable>
      ) : (
        <Text style={[type.footnote, styles.note, { color: theme.muted }]}>{CONTROL_LINE[live.controller]}</Text>
      )}
      <View style={[styles.toolbar, { borderTopColor: theme.border }]}>
        {tool("chevron.left", "Back", () => void act({ type: "back" }).catch(failed))}
        {tool("chevron.right", "Forward", () => void act({ type: "forward" }).catch(failed))}
        {tool("arrow.clockwise", "Reload", () => void act({ type: "reload" }).catch(failed))}
        {tool("square.on.square", "Tabs", pickTab)}
        {tool("keyboard", "Type", () => keyboard.current?.focus())}
      </View>
      <TextInput
        ref={keyboard}
        value={typing}
        onChangeText={onType}
        onKeyPress={(event) => { if (event.nativeEvent.key === "Backspace") void act(key("Backspace")).catch(failed); }}
        onSubmitEditing={() => void act(key("Enter")).catch(failed)}
        submitBehavior="submit"
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.hidden}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  address: { flexDirection: "row", alignItems: "center", gap: 6, marginHorizontal: 12, marginVertical: 8, paddingHorizontal: 12, minHeight: 36, borderRadius: 18 },
  stage: { flex: 1, alignItems: "center", justifyContent: "center" },
  center: { alignItems: "center", gap: 12, padding: 24 },
  retry: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
  note: { paddingHorizontal: 16, paddingVertical: 8, textAlign: "center" },
  toolbar: { flexDirection: "row", justifyContent: "space-around", paddingTop: 8, paddingBottom: 28, borderTopWidth: StyleSheet.hairlineWidth },
  tool: { padding: 8 },
  hidden: { position: "absolute", width: 1, height: 1, opacity: 0, left: -10 },
});
