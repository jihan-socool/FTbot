// Everything waiting on the person in one place: approvals and questions from every bot, answered right here; password
// and sign-in requests, which only the computer takes; and bots that say they need you, a tap away from their chat.
import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";

import { openAsks, type Ask, type Handoff, type Waiting, type WireBot } from "../lib/model.ts";
import { useFtbot } from "../state/ftbot.tsx";
import { BotAvatar, CardView, ConnectionBanner, HandoffCard } from "../ui/components.tsx";
import { useTheme } from "../ui/theme.ts";

const ago = (at: number | undefined) => {
  if (!at) return "";
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
};

/** The conversation's name, when the wait is in one other than the bot's current chat. */
const waitingTitle = ({ bot, threadId }: Waiting) => (threadId === bot.threadId ? undefined : bot.tasks?.find((task) => task.threadId === threadId)?.title);

type Row = { kind: "ask"; ask: Ask } | { kind: "handoff"; handoff: Handoff } | { kind: "bot"; waiting: Waiting };

const rowKey = (row: Row) => (row.kind === "ask" ? `ask:${row.ask.message.id}` : row.kind === "handoff" ? `handoff:${row.handoff.message.id}` : `bot:${row.waiting.bot.id}:${row.waiting.threadId}`);

export default function InboxScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { status, model, refresh, retry, answer, switchChat } = useFtbot();
  const [refreshing, setRefreshing] = useState(false);
  const { asks, handoffs, waiting } = openAsks(model);
  const rows: Row[] = [
    ...asks.map((ask) => ({ kind: "ask" as const, ask })),
    ...handoffs.map((handoff) => ({ kind: "handoff" as const, handoff })),
    ...waiting.map((item) => ({ kind: "bot" as const, waiting: item })),
  ];
  const openChat = (bot: WireBot) => router.push({ pathname: "/chat/[botId]", params: { botId: bot.id } });
  const openAsk = async ({ bot, threadId }: Waiting) => {
    if (threadId !== bot.threadId) {
      try {
        await switchChat(bot, threadId);
      } catch (cause) {
        Alert.alert("Couldn't open that chat", cause instanceof Error ? cause.message : String(cause));
        return;
      }
    }
    openChat(bot);
  };
  const synced = model.synced;

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <ConnectionBanner status={status} onRetry={retry} />
      <FlatList
        data={rows}
        keyExtractor={rowKey}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40, gap: 18 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} />}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <SymbolView name={synced ? "checkmark.circle" : "arrow.triangle.2.circlepath"} size={40} tintColor={theme.faint} />
            <Text style={[styles.emptyTitle, { color: theme.text }]}>{synced ? "All caught up" : "Not synced yet"}</Text>
            <Text style={[styles.secondary, { color: theme.muted, textAlign: "center" }]}>
              {synced
                ? status?.kind === "open" ? "Approvals, questions and sign-in requests from your bots show up here." : "Nothing was waiting the last time the computer was reached."
                : "What your bots wait on shows up here once the computer is reached."}
            </Text>
          </View>
        }
        renderItem={({ item: row }) => row.kind === "ask" ? (
          <View style={{ gap: 6 }}>
            <Pressable onPress={() => void openAsk(row.ask)} style={({ pressed }) => [styles.from, pressed && { opacity: 0.55 }]} accessibilityRole="link">
              <BotAvatar bot={row.ask.bot} size={28} />
              <Text style={[styles.name, { color: theme.text }]} numberOfLines={1}>{row.ask.bot.name}</Text>
              <Text style={[styles.time, { color: theme.faint }]}>{ago(row.ask.message.at)}</Text>
            </Pressable>
            <CardView
              card={row.ask.message.card}
              onAnswer={(choice) => answer(row.ask.bot.id, row.ask.threadId, row.ask.message.id, row.ask.message.card, choice)}
            />
          </View>
        ) : row.kind === "handoff" ? (
          <View style={{ gap: 6 }}>
            <Pressable onPress={() => void openAsk(row.handoff)} style={({ pressed }) => [styles.from, pressed && { opacity: 0.55 }]} accessibilityRole="link">
              <BotAvatar bot={row.handoff.bot} size={28} />
              <Text style={[styles.name, { color: theme.text }]} numberOfLines={1}>{row.handoff.bot.name}</Text>
              <Text style={[styles.time, { color: theme.faint }]}>{ago(row.handoff.message.at)}</Text>
            </Pressable>
            <HandoffCard message={row.handoff.message} />
          </View>
        ) : (
          <Pressable
            onPress={() => void openAsk(row.waiting)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.note, pressed && { opacity: 0.55 }]}
          >
            <BotAvatar bot={row.waiting.bot} size={48} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.name, { color: theme.text }]} numberOfLines={1}>
                {row.waiting.bot.name}{waitingTitle(row.waiting) ? <Text style={{ color: theme.muted }}>{` · ${waitingTitle(row.waiting)}`}</Text> : null}
              </Text>
              <Text style={[styles.secondary, { color: theme.needs, fontWeight: "600" }]}>Needs you · open the chat</Text>
            </View>
            <SymbolView name="chevron.right" size={13} tintColor={theme.faint} />
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  emptyBox: { alignItems: "center", gap: 8, paddingHorizontal: 32, paddingTop: 96 },
  emptyTitle: { fontSize: 19, lineHeight: 23, fontWeight: "600" },
  from: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { fontSize: 16, lineHeight: 21, fontWeight: "500", flexShrink: 1 },
  time: { fontSize: 14, lineHeight: 18 },
  secondary: { fontSize: 15, lineHeight: 19 },
  note: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 4 },
});
