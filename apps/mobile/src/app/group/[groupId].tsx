import { MenuView, type MenuAction } from "@expo/ui/community/menu";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { SymbolView } from "expo-symbols";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Keyboard, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useDraft } from "../../lib/draft-store.ts";
import { chatRows, currentStep, firstUnread, groupMembers, groupWorking, quietRow, visibleMessages, type ChatRow, type WireMessage } from "../../lib/model.ts";
import { outboxOwner } from "../../lib/outbox-store.ts";
import { useFtbot } from "../../state/ftbot.tsx";
import { BotAvatar, ConnectionBanner, MessageBubble, OutgoingBubble, TimeLine, UnreadLine, WorkingRow } from "../../ui/components.tsx";
import { GlassPill } from "../../ui/glass.tsx";
import { type, useTheme } from "../../ui/theme.ts";

function speakerAt(rows: ChatRow[], index: number): WireMessage["from"] | undefined {
  const row = rows[index];
  if (row?.kind !== "message" || row.message.role !== "bot" || !row.message.from) return undefined;
  const older = rows.slice(index + 1).find((item) => item.kind === "message" || item.kind === "outgoing");
  const before = older?.kind === "message" && older.message.role === "bot" ? older.message.from?.botId : undefined;
  return before === row.message.from.botId ? undefined : row.message.from;
}

export default function GroupScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const { pairing, model, status, outbox, api, loadThread, sendToGroup, retrySend, discardSend, react, answer, markGroupRead, stopGroup, retry } = useFtbot();
  const group = model.groups.find((item) => item.id === groupId);
  const threadId = group?.threadId;
  const messages = threadId ? visibleMessages(model, threadId) : undefined;
  const members = group ? groupMembers(model, group) : [];
  const open = status?.kind === "open";
  const [draft, setDraft] = useDraft(pairing ? outboxOwner(pairing) : null, groupId ? `group:${groupId}` : null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [keyboardUp, setKeyboardUp] = useState(false);
  const [barHeight, setBarHeight] = useState(0);
  const loadedFor = useRef<string | null>(null);
  const headerHeight = useHeaderHeight();

  useEffect(() => {
    const show = Keyboard.addListener("keyboardWillShow", () => setKeyboardUp(true));
    const hide = Keyboard.addListener("keyboardWillHide", () => setKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    if (!threadId || !open || loadedFor.current === threadId) return;
    loadedFor.current = threadId;
    loadThread(threadId).then(() => setLoadError(null), (error: unknown) => {
      loadedFor.current = null;
      setLoadError(error instanceof Error ? error.message : String(error));
    });
  }, [threadId, open, loadThread]);

  useEffect(() => {
    if (group) markGroupRead(group);
  }, [group?.id, group?.unread, messages?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (messages ? messages.filter((message) => !quietRow(message)) : []), [messages]);
  const unreadAt = useRef<{ threadId: string; id: string | null } | null>(null);
  if (threadId && messages && unreadAt.current?.threadId !== threadId) {
    unreadAt.current = { threadId, id: group?.unread ? firstUnread(shown) : null };
  }
  const outgoing = useMemo(() => (threadId ? outbox.filter((item) => item.threadId === threadId) : []), [outbox, threadId]);
  const rows = useMemo(() => chatRows(shown, unreadAt.current?.id, outgoing).reverse(), [shown, outgoing]);
  const working = !!group && groupWorking(group);
  const speaker = members.find((bot) => bot.id === group?.busyBotId);
  const failed = (error: unknown) => Alert.alert("Not done", error instanceof Error ? error.message : String(error));

  const submit = () => {
    const text = draft.trim();
    if (!group || !text || !open) return;
    setDraft("");
    void sendToGroup(group, text);
  };
  const olderPage = async () => {
    if (!threadId || loadingOlder || !model.more[threadId]) return;
    setLoadingOlder(true);
    try {
      await loadThread(threadId, true);
    } catch {}
    setLoadingOlder(false);
  };
  const rename = () => {
    if (!group) return;
    Alert.prompt("Rename channel", undefined, [
      { text: "Cancel", style: "cancel" },
      { text: "Save", onPress: (name?: string) => {
        const next = name?.trim();
        if (next && next !== group.name) api("PATCH", `/api/groups/${encodeURIComponent(group.id)}`, { name: next }).catch(failed);
      } },
    ], "plain-text", group.name);
  };
  const remove = () => {
    if (!group) return;
    Alert.alert(`Delete “${group.name}”?`, "The channel and its messages are deleted on the computer. The bots stay.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => {
        api("DELETE", `/api/groups/${encodeURIComponent(group.id)}`).then(() => router.back(), failed);
      } },
    ]);
  };
  const showMembers = () => {
    if (!group) return;
    Alert.alert(group.name, members.map((bot) => bot.name).join("\n") || "No bots");
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.background }} behavior="padding" keyboardVerticalOffset={headerHeight}>
      <Stack.Screen
        options={{
          title: group?.name ?? "Channel",
          headerRight: group && open ? () => (
            <MenuView
              title={group.name}
              colorScheme={theme.dark ? "dark" : "light"}
              actions={[
                { id: "members", title: `Bots (${members.length})`, image: "person.2" },
                { id: "rename", title: "Rename", image: "pencil" },
                ...(working ? [{ id: "stop", title: "Stop", image: "stop.circle" } satisfies MenuAction] : []),
                { id: "delete", title: "Delete channel", image: "trash", attributes: { destructive: true } },
              ] satisfies MenuAction[]}
              onPressAction={({ nativeEvent }) => {
                if (nativeEvent.event === "members") showMembers();
                else if (nativeEvent.event === "rename") rename();
                else if (nativeEvent.event === "stop") stopGroup(group).catch(failed);
                else if (nativeEvent.event === "delete") remove();
              }}
            >
              <View accessibilityRole="button" accessibilityLabel="Channel options" style={styles.headerIcon}>
                <SymbolView name="ellipsis.circle" size={22} tintColor={theme.text} />
              </View>
            </MenuView>
          ) : undefined,
        }}
      />
      <ConnectionBanner status={status} onRetry={retry} />
      {loadError ? <Text style={[type.footnote, styles.error, { color: theme.danger }]}>{loadError}</Text> : null}
      {!group ? (
        <Text style={[type.body, styles.center, { color: theme.muted }]}>This channel is not on the computer any more.</Text>
      ) : !messages ? (
        <View style={styles.center}>{open ? <ActivityIndicator /> : null}</View>
      ) : (
        <FlatList
          inverted
          keyboardShouldPersistTaps="handled"
          data={rows}
          keyExtractor={(row: ChatRow) => row.key}
          contentContainerStyle={{ paddingTop: 10 + barHeight, paddingBottom: 10, flexGrow: 1 }}
          scrollIndicatorInsets={{ top: barHeight }}
          onEndReached={() => void olderPage()}
          onEndReachedThreshold={0.4}
          ListHeaderComponent={working && (speaker ?? members[0]) ? <WorkingRow bot={(speaker ?? members[0])!} step={threadId ? currentStep(model, threadId) : null} /> : undefined}
          ListFooterComponent={loadingOlder ? <ActivityIndicator style={{ margin: 12 }} /> : undefined}
          ListEmptyComponent={
            <View style={styles.hello}>
              <View style={styles.faces}>
                {members.slice(0, 4).map((bot) => <BotAvatar key={bot.id} bot={bot} size={52} />)}
              </View>
              <Text style={[styles.helloName, { color: theme.text }]}>{group.name}</Text>
              <Text style={[styles.helloText, { color: theme.muted }]} numberOfLines={2}>{members.map((bot) => bot.name).join(", ")}</Text>
              <Text style={[styles.helloText, { color: theme.faint }]}>Write to everyone, or @name a bot.</Text>
            </View>
          }
          renderItem={({ item: row, index }) => {
            if (row.kind === "time") return <TimeLine at={row.at} day={row.day} />;
            if (row.kind === "unread") return <UnreadLine />;
            if (row.kind === "outgoing") return <OutgoingBubble outgoing={row.outgoing} onRetry={() => void retrySend(row.outgoing.sendId)} onDiscard={() => discardSend(row.outgoing.sendId)} />;
            const item = row.message;
            const from = speakerAt(rows, index);
            const bot = from ? members.find((member) => member.id === from.botId) : undefined;
            const card = item.card;
            return (
              <View>
                {from ? (
                  <View style={styles.speaker}>
                    {bot ? <BotAvatar bot={bot} size={20} /> : null}
                    <Text style={[type.footnote, { color: theme.muted, fontWeight: "600" }]}>{from.name}</Text>
                  </View>
                ) : null}
                <MessageBubble
                  message={item}
                  threadId={threadId}
                  actions={threadId ? (open ? { react: (emoji: string, on: boolean) => void react(threadId, item.id, emoji, on).catch(failed) } : {}) : undefined}
                  onAnswer={card && threadId ? (choice) => card.requestId
                    ? answer(item.from?.botId ?? members[0]?.id ?? "", threadId, item.id, card, choice)
                    : Promise.reject(new Error("Answer this on the computer.")) : undefined}
                />
              </View>
            );
          }}
        />
      )}
      <View style={[styles.composer, { paddingBottom: keyboardUp ? 8 : Math.max(insets.bottom, 8) }]} onLayout={(event) => setBarHeight(event.nativeEvent.layout.height)}>
        <GlassPill style={styles.field}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={group ? `Message ${group.name}` : "Message"}
            placeholderTextColor={theme.muted}
            multiline
            editable={!!group}
            accessibilityLabel="Message"
            style={[type.body, styles.input, { color: theme.text }]}
          />
          {working && group ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Stop" onPress={() => stopGroup(group).catch(failed)} style={[styles.send, { backgroundColor: theme.text }]}>
              <SymbolView name="stop.fill" size={13} tintColor={theme.background} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            disabled={!draft.trim() || !open}
            onPress={submit}
            style={[styles.send, { backgroundColor: draft.trim() && open ? theme.unread : theme.border }]}
          >
            <SymbolView name="arrow.up" size={16} weight="bold" tintColor="#FFFFFF" />
          </Pressable>
        </GlassPill>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  headerIcon: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  hello: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 32, paddingVertical: 48, transform: [{ scaleY: -1 }] },
  faces: { flexDirection: "row", gap: 6 },
  helloName: { fontSize: 22, lineHeight: 26, fontWeight: "600", marginTop: 8 },
  helloText: { fontSize: 15, lineHeight: 19, textAlign: "center" },
  speaker: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingTop: 8 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center" },
  error: { paddingHorizontal: 16, paddingVertical: 6 },
  composer: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 10, paddingTop: 6 },
  field: { flexDirection: "row", alignItems: "flex-end", gap: 6, borderRadius: 22, paddingLeft: 12, paddingRight: 5, paddingVertical: 5 },
  input: { flex: 1, minHeight: 34, maxHeight: 140, paddingTop: 6, paddingBottom: 6 },
  send: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
});
