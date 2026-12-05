// One bot's current conversation: messages arrive live, approvals are answered in place, and the composer sends.
import { Stack, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Keyboard, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { botStatus, type WireMessage } from "../../lib/model.ts";
import { useFtbot } from "../../state/ftbot.tsx";
import { BotAvatar, ConnectionBanner, MessageBubble } from "../../ui/components.tsx";
import { type, useTheme } from "../../ui/theme.ts";

export default function ChatScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { botId } = useLocalSearchParams<{ botId: string }>();
  const { model, status, loadThread, send, answer, markRead, retry } = useFtbot();
  const bot = model.bots.find((item) => item.id === botId);
  const threadId = bot?.threadId;
  const messages = threadId ? model.threads[threadId] : undefined;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadedFor = useRef<string | null>(null);
  const headerHeight = useHeaderHeight();
  const [keyboardUp, setKeyboardUp] = useState(false);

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
  const rows = useMemo(() => (messages ? messages.slice().reverse() : []), [messages]);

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
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <BotAvatar bot={bot} size={26} />
                <View>
                  <Text style={[type.headline, { color: theme.text }]} numberOfLines={1}>{bot.name}</Text>
                  {status_ && status_.tone !== "idle" ? (
                    <Text style={[type.caption, { color: status_.tone === "needs" ? theme.needs : theme.muted }]}>{status_.label}</Text>
                  ) : null}
                </View>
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
          inverted
          data={rows}
          keyExtractor={(message: WireMessage) => message.id}
          contentContainerStyle={{ paddingVertical: 10 }}
          onEndReached={() => void olderPage()}
          onEndReachedThreshold={0.4}
          ListFooterComponent={loadingOlder ? <ActivityIndicator style={{ margin: 12 }} /> : undefined}
          ListEmptyComponent={<Text style={[type.body, styles.empty, { color: theme.muted }]}>Say hello to {bot.name}.</Text>}
          renderItem={({ item }) => (
            <MessageBubble
              message={item}
              onAnswer={item.card && threadId ? (choice) => answer(bot.id, threadId, item.id, item.card!, choice) : undefined}
            />
          )}
        />
      )}
      <View style={[styles.composer, { borderTopColor: theme.border, backgroundColor: theme.surface, paddingBottom: keyboardUp ? 8 : Math.max(insets.bottom, 8) }]}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={bot ? `Message ${bot.name}` : "Message"}
          placeholderTextColor={theme.muted}
          multiline
          editable={!!bot}
          accessibilityLabel="Message"
          style={[type.body, styles.input, { color: theme.text, backgroundColor: theme.surfaceRaised }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          disabled={!draft.trim() || sending || !open}
          onPress={() => void submit()}
          style={[styles.send, { backgroundColor: draft.trim() && open ? theme.accent : theme.surfaceRaised }]}
        >
          {sending ? <ActivityIndicator color={theme.accentText} /> : <Text style={{ color: draft.trim() && open ? theme.accentText : theme.muted, fontSize: 18, fontWeight: "700" }}>↑</Text>}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center" },
  empty: { textAlign: "center", padding: 32, transform: [{ scaleY: -1 }] },
  error: { paddingHorizontal: 16, paddingVertical: 6 },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 10, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, minHeight: 40, maxHeight: 140, borderRadius: 20, paddingHorizontal: 14, paddingTop: 9, paddingBottom: 9 },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
});
