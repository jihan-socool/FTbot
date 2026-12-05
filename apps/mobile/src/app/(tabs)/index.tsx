// The bots on the paired computer: who is working, who needs you, who has something unread.
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { WireBot } from "../../lib/model.ts";
import { useFtbot } from "../../state/ftbot.tsx";
import { BotAvatar, ConnectionBanner, StatusPill } from "../../ui/components.tsx";
import { type, useTheme } from "../../ui/theme.ts";

function subtitle(bot: WireBot): string {
  const task = bot.tasks?.find((item) => item.threadId === bot.threadId) ?? bot.tasks?.[0];
  return task?.title || bot.title || bot.description || "";
}

export default function BotsScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { pairing, status, model, error, refresh, retry } = useFtbot();
  const [refreshing, setRefreshing] = useState(false);
  const bots = model.bots;

  return (
    <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: insets.top }}>
      <View style={styles.header}>
        <Text style={[type.caption, { color: theme.muted }]}>{pairing?.name ?? ""}</Text>
        <Text style={[type.title, { color: theme.text, fontSize: 32, lineHeight: 38 }]}>Bots</Text>
      </View>
      <ConnectionBanner status={status} onRetry={retry} />
      {error && status?.kind === "open" ? <Text style={[type.footnote, styles.error, { color: theme.danger }]}>{error}</Text> : null}
      <FlatList
        data={bots}
        keyExtractor={(bot) => bot.id}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} />}
        ItemSeparatorComponent={() => <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.border, marginLeft: 70 }} />}
        ListEmptyComponent={
          status?.kind === "open" ? (
            <Text style={[type.body, styles.empty, { color: theme.muted }]}>No bots yet. Make one in FTbot on the computer.</Text>
          ) : undefined
        }
        renderItem={({ item: bot }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${bot.name}${bot.unread ? ", unread" : ""}`}
            onPress={() => router.push({ pathname: "/chat/[botId]", params: { botId: bot.id } })}
            style={({ pressed }) => [styles.row, { backgroundColor: pressed ? theme.surfaceRaised : theme.background }]}
          >
            <BotAvatar bot={bot} size={44} />
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text numberOfLines={1} style={[type.headline, { color: theme.text, flexShrink: 1, fontWeight: bot.unread ? "700" : "600" }]}>{bot.name}</Text>
                <StatusPill bot={bot} />
              </View>
              <Text numberOfLines={2} style={[type.subhead, { color: theme.muted }]}>{subtitle(bot)}</Text>
            </View>
            {bot.unread ? <View style={[styles.dot, { backgroundColor: theme.accent }]} /> : null}
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  empty: { textAlign: "center", padding: 32 },
  error: { paddingHorizontal: 16, paddingVertical: 6 },
});
