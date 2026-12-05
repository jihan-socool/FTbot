import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { botStatus, botWorking, homeSections, lastLine, type Model, type WireBot } from "../../lib/model.ts";
import { useFtbot } from "../../state/ftbot.tsx";
import { BotAvatar, ConnectionBanner } from "../../ui/components.tsx";
import { type, useTheme, type Theme } from "../../ui/theme.ts";
import { rowTime } from "../../ui/time.ts";

export const ROW_AVATAR_SIZE = 56;
const MAIN_AVATAR_SIZE = 72;

function preview(model: Model, bot: WireBot): string {
  const line = lastLine(model, bot);
  if (line) return line.mine ? `You: ${line.text}` : line.text;
  return bot.title || bot.description || "";
}

function StatusLine({ bot, theme }: { bot: WireBot; theme: Theme }) {
  const status = botStatus(bot);
  if (status.tone === "idle") return null;
  const color = status.tone === "needs" ? theme.needs : status.tone === "working" ? theme.working : theme.muted;
  return (
    <View style={styles.status}>
      <View style={[styles.statusDot, { backgroundColor: color }]} />
      <Text style={[type.caption, { color, fontWeight: "600" }]}>{status.label}</Text>
    </View>
  );
}

function UnreadBadge({ theme }: { theme: Theme }) {
  return <View accessibilityLabel="Unread" style={[styles.unread, { backgroundColor: theme.accent }]} />;
}

function MainBotCard({ bot, model, onPress }: { bot: WireBot; model: Model; onPress(): void }) {
  const theme = useTheme();
  const line = lastLine(model, bot);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${bot.name}, main bot${bot.unread ? ", unread" : ""}`}
      onPress={onPress}
      style={({ pressed }) => [styles.main, { backgroundColor: pressed ? theme.surfaceRaised : theme.surface }]}
    >
      <BotAvatar bot={bot} size={MAIN_AVATAR_SIZE} working={botWorking(bot)} />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={styles.heading}>
          <Text numberOfLines={1} style={[type.headline, { color: theme.text, flexShrink: 1, fontSize: 19 }]}>{bot.name}</Text>
          {bot.unread ? <UnreadBadge theme={theme} /> : null}
        </View>
        <Text style={[type.caption, { color: theme.muted, fontWeight: "600" }]}>MAIN BOT · COORDINATES YOUR TEAM</Text>
        <StatusLine bot={bot} theme={theme} />
        <Text numberOfLines={2} style={[type.subhead, { color: theme.muted }]}>{line ? (line.mine ? `You: ${line.text}` : line.text) : "Ask me anything, or hand me a job for the team."}</Text>
      </View>
      <SymbolView name="chevron.right" size={14} tintColor={theme.muted} />
    </Pressable>
  );
}

function BotRow({ bot, model, onPress }: { bot: WireBot; model: Model; onPress(): void }) {
  const theme = useTheme();
  const line = lastLine(model, bot);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${bot.name}${bot.unread ? ", unread" : ""}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? theme.surfaceRaised : theme.background }]}
    >
      <BotAvatar bot={bot} size={ROW_AVATAR_SIZE} working={botWorking(bot)} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={styles.heading}>
          <Text numberOfLines={1} style={[type.headline, { color: theme.text, flexShrink: 1, fontWeight: bot.unread ? "700" : "600" }]}>{bot.name}</Text>
          {bot.title ? <Text numberOfLines={1} style={[type.subhead, { color: theme.muted, flexShrink: 1 }]}>{bot.title}</Text> : null}
          <View style={{ flex: 1 }} />
          <Text style={[type.caption, { color: theme.muted }]}>{rowTime(line?.at)}</Text>
        </View>
        <StatusLine bot={bot} theme={theme} />
        <View style={styles.heading}>
          <Text numberOfLines={2} style={[type.subhead, { color: bot.unread ? theme.text : theme.muted, flex: 1 }]}>{preview(model, bot)}</Text>
          {bot.unread ? <UnreadBadge theme={theme} /> : null}
        </View>
      </View>
    </Pressable>
  );
}

export default function BotsScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { pairing, status, model, error, refresh, retry } = useFtbot();
  const [refreshing, setRefreshing] = useState(false);
  const { main, team } = homeSections(model);
  const open = (bot: WireBot) => router.push({ pathname: "/chat/[botId]", params: { botId: bot.id } });
  const working = model.bots.filter(botWorking).length;
  const connected = status?.kind === "open";

  return (
    <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: insets.top }}>
      <View style={styles.header}>
        <View style={styles.computer}>
          <View style={[styles.statusDot, { backgroundColor: connected ? theme.ok : theme.muted }]} />
          <Text style={[type.caption, { color: theme.muted }]} numberOfLines={1}>
            {pairing?.name ?? ""}{connected && working ? ` · ${working} working` : ""}
          </Text>
        </View>
        <Text style={[styles.title, { color: theme.text }]}>Bots</Text>
      </View>
      <ConnectionBanner status={status} onRetry={retry} />
      {error && connected ? <Text style={[type.footnote, styles.error, { color: theme.danger }]}>{error}</Text> : null}
      <FlatList
        data={team}
        keyExtractor={(bot) => bot.id}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} />}
        ListHeaderComponent={
          <View>
            {main ? <MainBotCard bot={main} model={model} onPress={() => open(main)} /> : null}
            {team.length ? <Text style={[type.footnote, styles.section, { color: theme.muted }]}>TEAM</Text> : null}
          </View>
        }
        ItemSeparatorComponent={() => <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.border, marginLeft: 16 + ROW_AVATAR_SIZE + 12 }} />}
        ListEmptyComponent={
          connected && !main ? <Text style={[type.body, styles.empty, { color: theme.muted }]}>No bots yet. Make one in FTbot on the computer.</Text> : undefined
        }
        renderItem={({ item: bot }) => <BotRow bot={bot} model={model} onPress={() => open(bot)} />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4 },
  computer: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { fontSize: 34, lineHeight: 41, fontWeight: "700" },
  main: { flexDirection: "row", alignItems: "center", gap: 14, marginHorizontal: 12, marginTop: 8, padding: 14, borderRadius: 20 },
  section: { paddingHorizontal: 16, paddingTop: 22, paddingBottom: 4, fontWeight: "600" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10, minHeight: 76 },
  heading: { flexDirection: "row", alignItems: "center", gap: 6 },
  status: { flexDirection: "row", alignItems: "center", gap: 5 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  unread: { width: 10, height: 10, borderRadius: 5 },
  empty: { textAlign: "center", padding: 32 },
  error: { paddingHorizontal: 16, paddingVertical: 6 },
});
