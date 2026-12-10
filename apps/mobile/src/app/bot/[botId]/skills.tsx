// A bot's skills, each on or off. Adding a skill stays on the computer.
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, FlatList, RefreshControl, StyleSheet, Switch, Text, View } from "react-native";

import { readSkills, setSkillEnabled, type Skill } from "../../../lib/bot-settings.ts";
import { useFtbot } from "../../../state/ftbot.tsx";
import { type, useTheme } from "../../../ui/theme.ts";

export default function BotSkillsScreen() {
  const theme = useTheme();
  const { botId } = useLocalSearchParams<{ botId: string }>();
  const { status, api } = useFtbot();
  const open = status?.kind === "open";
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setSkills(await readSkills(api, botId));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [api, botId]);
  useEffect(() => {
    if (open) void load();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (skill: Skill, enabled: boolean) => {
    setSkills((list) => list && list.map((item) => (item.name === skill.name ? { ...item, enabled } : item)));
    setSkillEnabled(api, botId, skill.name, enabled).catch((cause: unknown) => {
      void load();
      Alert.alert(enabled ? "Not turned on" : "Not turned off", cause instanceof Error ? cause.message : String(cause));
    });
  };

  if (!skills) {
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]}>
        {error ? <Text style={[type.body, { color: theme.danger, textAlign: "center" }]}>{error}</Text> : <ActivityIndicator />}
      </View>
    );
  }
  return (
    <FlatList
      style={{ backgroundColor: theme.background }}
      contentInsetAdjustmentBehavior="automatic"
      data={skills}
      keyExtractor={(skill) => skill.name}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      ListHeaderComponent={error ? <Text style={[type.footnote, styles.note, { color: theme.danger }]}>{error}</Text> : undefined}
      ListEmptyComponent={<Text style={[type.body, styles.empty, { color: theme.muted }]}>No skills yet. Add skills to this bot on the computer.</Text>}
      renderItem={({ item: skill }) => (
        <View style={[styles.row, { backgroundColor: theme.surface }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text numberOfLines={1} style={[type.headline, { color: theme.text }]}>{skill.name}</Text>
            {skill.description ? <Text numberOfLines={2} style={[type.footnote, { color: theme.muted }]}>{skill.description}</Text> : null}
          </View>
          <Switch accessibilityLabel={`${skill.name} on`} value={skill.enabled} disabled={!open} onValueChange={(enabled) => toggle(skill, enabled)} />
        </View>
      )}
      contentContainerStyle={{ paddingTop: 8, paddingBottom: 32 }}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 16 },
  empty: { textAlign: "center", padding: 32 },
  note: { paddingHorizontal: 16, paddingVertical: 8 },
});
