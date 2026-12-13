import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { SearchBarCommands } from "react-native-screens";

import type { SearchHit } from "../lib/model.ts";
import { useFtbot } from "../state/ftbot.tsx";
import { t } from "../ui/i18n.ts";
import { type, useTheme } from "../ui/theme.ts";
import { rowTime } from "../ui/time.ts";

const SEARCH_DELAY_MS = 300;

export default function SearchScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { q, threadId } = useLocalSearchParams<{ q?: string; threadId?: string }>();
  const { model, status, search, switchChat, api } = useFtbot();
  const [query, setQuery] = useState(q ?? "");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bar = useRef<SearchBarCommands>(null);
  const open = status?.kind === "open";

  useEffect(() => {
    if (q) bar.current?.setText(q);
  }, [q]);

  useEffect(() => {
    const needle = query.trim();
    if (!needle || !open) {
      setHits(null);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      search(needle, threadId).then(
        (found) => { if (current) { setHits(found); setError(null); } },
        (cause: unknown) => { if (current) setError(cause instanceof Error ? cause.message : String(cause)); },
      );
    }, SEARCH_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, threadId, open, search]);

  const show = async (hit: SearchHit) => {
    try {
      if (hit.botId) {
        const bot = model.bots.find((item) => item.id === hit.botId);
        if (!bot) return;
        if (bot.threadId !== hit.threadId) await switchChat(bot, hit.threadId);
        router.dismissTo({ pathname: "/chat/[botId]", params: { botId: bot.id } });
      } else if (hit.groupId) {
        const group = model.groups.find((item) => item.id === hit.groupId);
        if (!group) return;
        if (group.threadId !== hit.threadId) await api("POST", `/api/groups/${encodeURIComponent(group.id)}/tasks/${encodeURIComponent(hit.threadId)}`, {});
        router.dismissTo({ pathname: "/group/[groupId]", params: { groupId: group.id } });
      }
    } catch (cause) {
      Alert.alert(t("Not opened"), cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <Stack.Screen
        options={{
          title: threadId ? t("Search this chat") : t("Search messages"),
          headerSearchBarOptions: {
            ref: bar,
            placeholder: t("Search messages"),
            autoFocus: !q,
            hideWhenScrolling: false,
            autoCapitalize: "none",
            onChangeText: (event) => setQuery(event.nativeEvent.text),
          },
        }}
      />
      <FlatList
        data={hits ?? []}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyExtractor={(hit) => `${hit.threadId}:${hit.messageId}`}
        ListHeaderComponent={error ? <Text style={[type.footnote, styles.note, { color: theme.danger }]}>{error}</Text> : undefined}
        ListEmptyComponent={
          query.trim() && hits === null && open ? <ActivityIndicator style={styles.note} /> : (
            <Text style={[type.body, styles.note, { color: theme.muted }]}>
              {!open ? t("Connect to the computer to search.") : query.trim() ? t("No messages match “{q}”.", { q: query.trim() }) : t("Type a word from a message.")}
            </Text>
          )
        }
        renderItem={({ item: hit }) => (
          <Pressable accessibilityRole="button" onPress={() => void show(hit)} style={({ pressed }) => [styles.row, { borderBottomColor: theme.border, backgroundColor: pressed ? theme.surface : undefined }]}>
            <View style={styles.top}>
              <Text style={[type.headline, { color: theme.text, flexShrink: 1 }]} numberOfLines={1}>
                {hit.name}{hit.task ? <Text style={{ color: theme.muted, fontWeight: "400" }}>{` · ${hit.task}`}</Text> : null}
              </Text>
              <Text style={[type.footnote, { color: theme.faint }]}>{rowTime(hit.at)}</Text>
            </View>
            <Text style={[type.body, { color: theme.muted }]} numberOfLines={3}>
              {hit.role === "user" ? t("You: ") : hit.from ? t("{name}: ", { name: hit.from }) : ""}
              {hit.snippet.slice(0, hit.matchStart)}
              <Text style={{ color: theme.text, fontWeight: "600" }}>{hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength)}</Text>
              {hit.snippet.slice(hit.matchStart + hit.matchLength)}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  note: { textAlign: "center", padding: 32 },
  row: { paddingHorizontal: 16, paddingVertical: 12, gap: 3, borderBottomWidth: StyleSheet.hairlineWidth },
  top: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8 },
});
