// Everything waiting on the person in one place: approvals and questions from every bot, answered right here, and
// bots that say they need you, a tap away from their chat.
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { openAsks, type Ask, type WireBot } from "../../lib/model.ts";
import { useFtbot } from "../../state/ftbot.tsx";
import { BotAvatar, CardView, ConnectionBanner } from "../../ui/components.tsx";
import { type, useTheme } from "../../ui/theme.ts";

const ago = (at: number | undefined) => {
  if (!at) return "";
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
};

type Row = { kind: "ask"; ask: Ask } | { kind: "bot"; bot: WireBot };

export default function InboxScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { status, model, refresh, retry, answer } = useFtbot();
  const [refreshing, setRefreshing] = useState(false);
  const { asks, waiting } = openAsks(model);
  const rows: Row[] = [...asks.map((ask) => ({ kind: "ask" as const, ask })), ...waiting.map((bot) => ({ kind: "bot" as const, bot }))];
  const openChat = (bot: WireBot) => router.push({ pathname: "/chat/[botId]", params: { botId: bot.id } });

  return (
    <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: insets.top }}>
      <View style={styles.header}>
        <Text style={[type.title, { color: theme.text, fontSize: 32, lineHeight: 38 }]}>Needs you</Text>
      </View>
      <ConnectionBanner status={status} onRetry={retry} />
      <FlatList
        data={rows}
        keyExtractor={(row) => (row.kind === "ask" ? `ask:${row.ask.message.id}` : `bot:${row.bot.id}`)}
        contentContainerStyle={{ padding: 12, gap: 14 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} />}
        ListEmptyComponent={<Text style={[type.body, styles.empty, { color: theme.muted }]}>Nothing is waiting on you.</Text>}
        renderItem={({ item: row }) => row.kind === "ask" ? (
          <View style={{ gap: 6 }}>
            <Pressable onPress={() => openChat(row.ask.bot)} style={styles.from} accessibilityRole="link">
              <BotAvatar bot={row.ask.bot} size={20} />
              <Text style={[type.footnote, { color: theme.muted }]}>{row.ask.bot.name} · {ago(row.ask.message.at)}</Text>
            </Pressable>
            <CardView
              card={row.ask.message.card}
              onAnswer={(choice) => answer(row.ask.bot.id, row.ask.threadId, row.ask.message.id, row.ask.message.card, choice)}
            />
          </View>
        ) : (
          <Pressable
            onPress={() => openChat(row.bot)}
            accessibilityRole="button"
            style={[styles.note, { backgroundColor: theme.surface, borderColor: theme.needs }]}
          >
            <BotAvatar bot={row.bot} size={32} />
            <View style={{ flex: 1 }}>
              <Text style={[type.headline, { color: theme.text }]}>{row.bot.name} needs you</Text>
              <Text style={[type.footnote, { color: theme.muted }]}>Open the chat to see what it is waiting for.</Text>
            </View>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 },
  empty: { textAlign: "center", padding: 32 },
  from: { flexDirection: "row", alignItems: "center", gap: 6 },
  note: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1.5, borderRadius: 14, padding: 14 },
});
