// One bot's current conversation: messages arrive live, approvals are answered in place, and the composer sends.
import { Stack, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Keyboard, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "expo-symbols";

import { botStatus, currentStep, quietRow, threadWorking, visibleMessages, type WireMessage } from "../../lib/model.ts";
import { useFtbot } from "../../state/ftbot.tsx";
import { BotAvatar, ConnectionBanner, MessageBubble, WorkingRow } from "../../ui/components.tsx";
import { type, useTheme } from "../../ui/theme.ts";

export default function ChatScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { botId } = useLocalSearchParams<{ botId: string }>();
  const { model, status, loadThread, send, stop, answer, press, markRead, retry } = useFtbot();
  const bot = model.bots.find((item) => item.id === botId);
  const threadId = bot?.threadId;
  const messages = threadId ? visibleMessages(model, threadId) : undefined;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadedFor = useRef<string | null>(null);
  const headerHeight = useHeaderHeight();
  const [keyboardUp, setKeyboardUp] = useState(false);
  const list = useRef<FlatList<WireMessage>>(null);
  const [scrolledUp, setScrolledUp] = useState(false);

  useEffect(() => {
    const show = Keyboard.addListener("keyboardWillShow", () => setKeyboardUp(true));
    const hide = Keyboard.addListener("keyboardWillHide", () => setKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const open = status?.kind === "open";

  useEffect(() => {
    if (!threadId || !open || loadedFor.current === threadId) return;
    loadedFor.current = threadId;
    loadThread(threadId).then(() => setLoadError(null), (error: unknown) => {
      loadedFor.current = null;
      setLoadError(error instanceof Error ? error.message : String(error));
    });
  }, [threadId, open, loadThread]);

  useEffect(() => {
    if (bot) markRead(bot);
  }, [bot?.id, messages?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Newest at the bottom: the list is inverted, so it gets the messages newest first.
  const rows = useMemo(() => (messages ? messages.filter((message) => !quietRow(message)).reverse() : []), [messages]);

  const submit = async () => {
    const text = draft.trim();
    if (!bot || !text || sending) return;
    setSending(true);
    try {
      await send(bot, text);
      setDraft("");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      setSending(false);
    }
  };

  const olderPage = async () => {
    if (!threadId || loadingOlder || !model.more[threadId]) return;
    setLoadingOlder(true);
    try {
      await loadThread(threadId, true);
    } catch {}
    setLoadingOlder(false);
  };

  const status_ = bot ? botStatus(bot) : null;
  const working = !!bot && threadWorking(bot, bot.threadId);
  const canSend = !!draft.trim() && open && !sending;
  const stopTurn = async () => {
    if (!bot) return;
    try {
      await stop(bot, bot.threadId);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.background }} behavior="padding" keyboardVerticalOffset={headerHeight}>
      <Stack.Screen
        options={{
          // An opaque header: the chat scrolls below it, never under its buttons.
          headerTransparent: false,
          headerStyle: { backgroundColor: theme.background },
          headerShadowVisible: false,
          headerTitle: () =>
            bot ? (
              <View style={[styles.titlePill, { backgroundColor: theme.surface }]}>
                <BotAvatar bot={bot} size={24} working={working} />
                <Text style={[styles.titleName, { color: theme.text }]} numberOfLines={1}>{bot.name}</Text>
                {status_ && status_.tone !== "idle" ? (
                  <View style={[styles.titleDot, { backgroundColor: status_.tone === "needs" ? theme.needs : theme.working }]} />
                ) : null}
              </View>
            ) : null,
        }}
      />
      <ConnectionBanner status={status} onRetry={retry} />
      {loadError ? <Text style={[type.footnote, styles.error, { color: theme.danger }]}>{loadError}</Text> : null}
      {!bot ? (
        <Text style={[type.body, styles.center, { color: theme.muted }]}>This bot is not on the computer any more.</Text>
      ) : !messages ? (
        <View style={styles.center}>{open ? <ActivityIndicator /> : null}</View>
      ) : (
        <FlatList
          ref={list}
          inverted
          data={rows}
          onScroll={(event) => setScrolledUp(event.nativeEvent.contentOffset.y > 400)}
          scrollEventThrottle={100}
          keyExtractor={(message: WireMessage) => message.id}
          contentContainerStyle={{ paddingVertical: 10 }}
          onEndReached={() => void olderPage()}
          onEndReachedThreshold={0.4}
          ListHeaderComponent={working ? <WorkingRow bot={bot} step={threadId ? currentStep(model, threadId) : null} /> : undefined}
          ListFooterComponent={loadingOlder ? <ActivityIndicator style={{ margin: 12 }} /> : undefined}
          ListEmptyComponent={<Text style={[type.body, styles.empty, { color: theme.muted }]}>Say hello to {bot.name}.</Text>}
          renderItem={({ item }) => (
            <MessageBubble
              message={item}
              onAnswer={item.card && threadId ? (choice) => answer(bot.id, threadId, item.id, item.card!, choice) : undefined}
              onPress={item.widget && threadId && open ? (ref) => press(bot, threadId, item, ref) : undefined}
            />
          )}
        />
      )}
      {scrolledUp ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Scroll to the newest message"
          onPress={() => list.current?.scrollToOffset({ offset: 0, animated: true })}
          style={[styles.toBottom, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}
        >
          <SymbolView name="arrow.down" size={16} weight="semibold" tintColor={theme.text} />
        </Pressable>
      ) : null}
      <View style={[styles.composer, { backgroundColor: theme.background, paddingBottom: keyboardUp ? 8 : Math.max(insets.bottom, 8) }]}>
        <View style={[styles.field, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={bot ? `Message ${bot.name}` : "Message"}
            placeholderTextColor={theme.muted}
            multiline
            editable={!!bot}
            accessibilityLabel="Message"
            style={[type.body, styles.input, { color: theme.text }]}
          />
          {working ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Stop" disabled={!open} onPress={() => void stopTurn()} style={[styles.send, { backgroundColor: theme.text }]}>
              <SymbolView name="stop.fill" size={14} tintColor={theme.background} />
            </Pressable>
          ) : null}
          {!working || draft.trim() ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Send" disabled={!canSend} onPress={() => void submit()} style={[styles.send, { backgroundColor: canSend ? theme.accent : theme.surfaceRaised }]}>
              {sending ? <ActivityIndicator color={theme.accentText} /> : <SymbolView name="arrow.up" size={16} weight="bold" tintColor={canSend ? theme.accentText : theme.muted} />}
            </Pressable>
          ) : null}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  titlePill: { flexDirection: "row", alignItems: "center", gap: 7, paddingLeft: 6, paddingRight: 12, height: 36, borderRadius: 18, maxWidth: 240 },
  titleName: { fontSize: 16, fontWeight: "600", flexShrink: 1 },
  titleDot: { width: 7, height: 7, borderRadius: 4 },
  toBottom: { alignSelf: "center", width: 40, height: 40, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center", marginTop: -46, marginBottom: 6, zIndex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center" },
  empty: { textAlign: "center", padding: 32, transform: [{ scaleY: -1 }] },
  error: { paddingHorizontal: 16, paddingVertical: 6 },
  composer: { paddingHorizontal: 10, paddingTop: 6 },
  field: { flexDirection: "row", alignItems: "flex-end", gap: 6, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 14, paddingRight: 5, paddingVertical: 5 },
  input: { flex: 1, minHeight: 34, maxHeight: 140, paddingTop: 6, paddingBottom: 6 },
  send: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
});
