import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, RefreshControl, SectionList, StyleSheet, Switch, Text, View } from "react-native";

import { lastRuns, runLine, scheduleLine, type AppTrigger, type Routine, type RoutineRun, type WebhookTrigger } from "../lib/routines.ts";
import { useFtbot } from "../state/ftbot.tsx";
import { BotAvatar } from "../ui/components.tsx";
import { rowTime } from "../ui/time.ts";
import { type, useTheme } from "../ui/theme.ts";

export default function RoutinesScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { botId } = useLocalSearchParams<{ botId?: string }>();
  const { model, status, routines, setRoutineEnabled, runRoutine, triggers } = useFtbot();
  const [outside, setOutside] = useState<{ webhooks: WebhookTrigger[]; apps: AppTrigger[] }>({ webhooks: [], apps: [] });
  const [list, setList] = useState<{ routines: Routine[]; runs: RoutineRun[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const open = status?.kind === "open";

  const load = useCallback(async () => {
    try {
      const [list, found] = await Promise.all([routines(), triggers()]);
      setList(list);
      setOutside(found);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [routines, triggers]);
  useFocusEffect(useCallback(() => {
    if (open) void load();
  }, [open])); // eslint-disable-line react-hooks/exhaustive-deps

  const failed = (title: string) => (cause: unknown) => Alert.alert(title, cause instanceof Error ? cause.message : String(cause));
  const toggle = (routine: Routine, enabled: boolean) => {
    setList((current) => current && { ...current, routines: current.routines.map((item) => (item.id === routine.id ? { ...item, enabled } : item)) });
    setRoutineEnabled(routine.id, enabled).then(load, (cause: unknown) => {
      void load();
      failed(enabled ? "Not turned on" : "Not turned off")(cause);
    });
  };
  const runNow = (routine: Routine) => {
    setStarting(routine.id);
    runRoutine(routine.id).then(load, failed("Not started")).finally(() => setStarting(null));
  };

  const newest = lastRuns(list?.runs ?? []);
  const sections = model.bots
    .filter((bot) => !botId || bot.id === botId)
    .map((bot) => ({ bot, data: (list?.routines ?? []).filter((routine) => routine.botId === bot.id) }))
    .filter((section) => section.data.length);

  const mine = (item: { botId: string }) => !botId || item.botId === botId;
  const hooks = [
    ...outside.webhooks.filter(mine).map((hook) => ({ id: `webhook:${hook.id}`, botId: hook.botId, name: hook.name, line: hook.lastReceivedAt ? `Webhook · last call ${rowTime(hook.lastReceivedAt)}` : "Webhook", enabled: hook.enabled })),
    ...outside.apps.filter(mine).map((app) => ({ id: `app:${app.id}`, botId: app.botId, name: app.name, line: `${app.appName} · ${app.eventName}`, enabled: app.enabled })),
  ];
  const header = (
    <Stack.Screen
      options={{
        headerRight: open ? () => (
          <Pressable accessibilityRole="button" accessibilityLabel="New routine" hitSlop={8} onPress={() => router.push({ pathname: "/routine/[routineId]", params: { routineId: "new", ...(botId ? { botId } : {}) } })}>
            <SymbolView name="plus" size={20} tintColor={theme.text} />
          </Pressable>
        ) : undefined,
      }}
    />
  );

  if (!list) {
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]}>
        {header}
        {error ? <Text style={[type.body, { color: theme.danger, textAlign: "center" }]}>{error}</Text> : <ActivityIndicator />}
      </View>
    );
  }
  return (
    <SectionList
      style={{ backgroundColor: theme.background }}
      sections={sections}
      keyExtractor={(routine) => routine.id}
      stickySectionHeadersEnabled={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      ListHeaderComponent={<>{header}{error ? <Text style={[type.footnote, styles.error, { color: theme.danger }]}>{error}</Text> : null}</>}
      ListEmptyComponent={<Text style={[type.body, styles.empty, { color: theme.muted }]}>No routines yet. Tap + to add one, or ask a bot to do something on a schedule.</Text>}
      ListFooterComponent={hooks.length ? (
        <View>
          <Text style={[type.footnote, styles.triggers, { color: theme.muted, fontWeight: "600" }]}>STARTED BY OUTSIDE EVENTS</Text>
          {hooks.map((hook) => {
            const owner = model.bots.find((bot) => bot.id === hook.botId);
            return (
              <View key={hook.id} style={[styles.row, { backgroundColor: theme.surface }]}>
                {owner ? <BotAvatar bot={owner} size={24} /> : null}
                <View style={{ flex: 1, gap: 2 }}>
                  <Text numberOfLines={1} style={[type.headline, { color: theme.text }]}>{hook.name}</Text>
                  <Text numberOfLines={1} style={[type.footnote, { color: theme.muted }]}>{hook.line}{hook.enabled ? "" : " · off"}</Text>
                </View>
              </View>
            );
          })}
          <Text style={[type.footnote, styles.error, { color: theme.faint }]}>Webhooks and app events are set up on the computer.</Text>
        </View>
      ) : undefined}
      renderSectionHeader={({ section }) => (
        <View style={styles.section}>
          <BotAvatar bot={section.bot} size={24} />
          <Text style={[type.footnote, { color: theme.muted, fontWeight: "600" }]}>{section.bot.name.toUpperCase()}</Text>
        </View>
      )}
      renderItem={({ item: routine }) => {
        const last = runLine(newest.get(routine.id));
        const lastAt = newest.get(routine.id)?.finishedAt ?? newest.get(routine.id)?.startedAt;
        const tone = last.tone === "bad" ? theme.danger : last.tone === "ok" ? theme.ok : last.tone === "busy" ? theme.working : theme.faint;
        return (
          <View style={[styles.row, { backgroundColor: theme.surface }]}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${routine.name}`} onPress={() => router.push({ pathname: "/routine/[routineId]", params: { routineId: routine.id } })} style={{ flex: 1, gap: 2 }}>
              <Text numberOfLines={1} style={[type.headline, { color: theme.text }]}>{routine.name}</Text>
              <Text numberOfLines={1} style={[type.footnote, { color: theme.muted }]}>
                {scheduleLine(routine)}{routine.enabled && routine.nextRunAt ? ` · next ${rowTime(routine.nextRunAt)}` : ""}
              </Text>
              <Text numberOfLines={1} style={[type.footnote, { color: tone }]}>{last.text}{lastAt ? ` · ${rowTime(lastAt)}` : ""}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Run ${routine.name} now`}
              disabled={!open || starting === routine.id || last.tone === "busy"}
              onPress={() => runNow(routine)}
              hitSlop={6}
              style={({ pressed }) => [styles.run, { opacity: !open || last.tone === "busy" ? 0.35 : pressed ? 0.55 : 1 }]}
            >
              {starting === routine.id ? <ActivityIndicator /> : <SymbolView name="play.circle.fill" size={30} tintColor={theme.text} />}
            </Pressable>
            <Switch accessibilityLabel={`${routine.name} on`} value={routine.enabled} disabled={!open} onValueChange={(enabled) => toggle(routine, enabled)} />
          </View>
        );
      }}
      contentContainerStyle={{ paddingBottom: 32 }}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  section: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 20, paddingTop: 20, paddingBottom: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 16 },
  run: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  empty: { textAlign: "center", padding: 32 },
  error: { paddingHorizontal: 16, paddingVertical: 8 },
  triggers: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 8 },
});
