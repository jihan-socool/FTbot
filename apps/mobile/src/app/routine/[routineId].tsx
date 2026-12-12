import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useState } from "react";
import { ActionSheetIOS, ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";

import {
  EVERY_DAY, INTERVALS, everyLine, passedOnce, routineChanges, routineDraft, routineRuns, runLine, scheduleInput, scheduleLine, startedBy,
  type Routine, type RoutineDraft, type RoutineRun, type ScheduleDraft,
} from "../../lib/routines.ts";
import { useFtbot } from "../../state/ftbot.tsx";
import { BotAvatar } from "../../ui/components.tsx";
import { type, useTheme } from "../../ui/theme.ts";
import { rowTime } from "../../ui/time.ts";
import { DateField } from "../../ui/widget-form.tsx";

const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const HISTORY_ROWS = 30;
const ACTIVE = new Set(["queued", "running", "waiting"]);

export default function RoutineScreen() {
  const theme = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ routineId: string; botId?: string }>();
  const creating = params.routineId === "new";
  const { model, status, routines, saveRoutine, deleteRoutine, runRoutine, cancelRoutineRun } = useFtbot();
  const open = status?.kind === "open";
  const [routine, setRoutine] = useState<Routine | undefined>();
  const [runs, setRuns] = useState<RoutineRun[]>([]);
  const [initial, setInitial] = useState<RoutineDraft | null>(creating ? routineDraft(undefined, params.botId ?? model.bots[0]?.id ?? "") : null);
  const [draft, setDraft] = useState<RoutineDraft | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (creating) return;
    try {
      const list = await routines();
      const found = list.routines.find((item) => item.id === params.routineId);
      if (!found) throw new Error("This routine is not on the computer any more.");
      setRoutine(found);
      setRuns(routineRuns(list.runs, found.id).slice(0, HISTORY_ROWS));
      setInitial((current) => current ?? routineDraft(found, found.botId));
      setDraft((current) => current ?? routineDraft(found, found.botId));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [creating, params.routineId, routines]);
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const failed = (title: string) => (cause: unknown) => Alert.alert(title, cause instanceof Error ? cause.message : String(cause));
  const set = (patch: Partial<RoutineDraft>) => setDraft((current) => current && { ...current, ...patch });
  const setSchedule = (schedule: ScheduleDraft) => set({ schedule });
  const bot = model.bots.find((item) => item.id === draft?.botId);
  const changes = draft && initial && !creating ? routineChanges(initial, draft) : {};
  const passed = draft ? passedOnce(draft) : false;
  const ready = Boolean(draft && draft.name.trim() && draft.prompt.trim() && draft.botId && (draft.schedule ? draft.schedule.kind !== "daily" || draft.schedule.weekdays.length : !creating) && !passed);
  const dirty = creating || Object.keys(changes).length > 0;

  const save = async () => {
    if (!draft || !ready) return;
    setSaving(true);
    try {
      if (creating && draft.schedule) {
        await saveRoutine(undefined, { name: draft.name.trim(), prompt: draft.prompt.trim(), botId: draft.botId, enabled: draft.enabled, schedule: scheduleInput(draft.schedule) });
        router.back();
      } else if (routine) {
        const saved = await saveRoutine(routine.id, changes);
        setRoutine(saved);
        setInitial(routineDraft(saved, saved.botId));
        setDraft(routineDraft(saved, saved.botId));
      }
    } catch (cause) {
      failed("Not saved")(cause);
    } finally {
      setSaving(false);
    }
  };
  const remove = () => {
    if (!routine) return;
    Alert.alert(`Delete ${routine.name}?`, "Its schedule stops. Past results stay in the chat.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void deleteRoutine(routine.id).then(() => router.back(), failed("Not deleted")) },
    ]);
  };
  const pickBot = () => {
    const bots = model.bots;
    ActionSheetIOS.showActionSheetWithOptions(
      { title: "Bot", options: [...bots.map((item) => item.name), "Cancel"], cancelButtonIndex: bots.length },
      (index) => { if (index < bots.length) set({ botId: bots[index]!.id }); },
    );
  };
  const pickRepeat = () => {
    const kinds: ScheduleDraft[] = [
      { kind: "daily", time: "09:00", weekdays: EVERY_DAY },
      { kind: "interval", everyMinutes: 60 },
      { kind: "once", date: "", time: "09:00" },
    ];
    const tomorrow = new Date(Date.now() + 86_400_000);
    const date = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
    ActionSheetIOS.showActionSheetWithOptions(
      { title: "Repeats", options: ["On days at a time", "Every few hours", "Once", "Cancel"], cancelButtonIndex: 3 },
      (index) => {
        const next = kinds[index];
        if (!next || next.kind === draft?.schedule?.kind) return;
        setSchedule(next.kind === "once" ? { ...next, date } : next);
      },
    );
  };
  const pickInterval = () => {
    ActionSheetIOS.showActionSheetWithOptions(
      { title: "How often", options: [...INTERVALS.map(everyLine), "Cancel"], cancelButtonIndex: INTERVALS.length },
      (index) => { if (index < INTERVALS.length) setSchedule({ kind: "interval", everyMinutes: INTERVALS[index]! }); },
    );
  };

  const schedule = draft?.schedule;
  const repeatLabel = !schedule ? routine ? scheduleLine(routine) : "" : schedule.kind === "daily" ? "On days at a time" : schedule.kind === "interval" ? "Every few hours" : "Once";

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <Stack.Screen
        options={{
          title: creating ? "New routine" : routine?.name ?? "",
          headerRight: () =>
            saving ? <ActivityIndicator /> : (
              <Pressable accessibilityRole="button" accessibilityLabel={creating ? "Add" : "Save"} disabled={!open || !ready || !dirty} onPress={() => void save()} hitSlop={8}>
                <Text style={[type.headline, { color: theme.working, opacity: !open || !ready || !dirty ? 0.35 : 1 }]}>{creating ? "Add" : "Save"}</Text>
              </Pressable>
            ),
        }}
      />
      {!draft ? (
        <View style={styles.center}>
          {error ? <Text style={[type.body, { color: theme.danger, textAlign: "center" }]}>{error}</Text> : <ActivityIndicator />}
        </View>
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
          <View style={[styles.group, { backgroundColor: theme.surface }]}>
            <TextInput
              value={draft.name}
              onChangeText={(name) => set({ name })}
              placeholder="Name"
              placeholderTextColor={theme.faint}
              maxLength={80}
              style={[type.body, styles.line, { color: theme.text }]}
            />
            <Pressable accessibilityRole="button" disabled={!creating} onPress={pickBot} style={[styles.row, { borderTopColor: theme.border }]}>
              <Text style={[type.body, { color: theme.text, flex: 1 }]}>Bot</Text>
              {bot ? <BotAvatar bot={bot} size={22} /> : null}
              <Text style={[type.body, { color: theme.muted }]}>{bot?.name ?? "Choose"}</Text>
              {creating ? <SymbolView name="chevron.up.chevron.down" size={13} tintColor={theme.faint} /> : null}
            </Pressable>
          </View>

          <Text style={[type.footnote, styles.label, { color: theme.muted }]}>WHAT TO DO</Text>
          <TextInput
            value={draft.prompt}
            onChangeText={(prompt) => set({ prompt })}
            placeholder="Check new comments on my latest videos and reply to questions"
            placeholderTextColor={theme.faint}
            multiline
            style={[type.body, styles.prompt, { color: theme.text, backgroundColor: theme.surface }]}
          />

          <Text style={[type.footnote, styles.label, { color: theme.muted }]}>WHEN</Text>
          <View style={[styles.group, { backgroundColor: theme.surface }]}>
            <Pressable accessibilityRole="button" disabled={!schedule} onPress={pickRepeat} style={styles.row}>
              <Text style={[type.body, { color: theme.text, flex: 1 }]}>Repeats</Text>
              <Text style={[type.body, { color: theme.muted }]}>{repeatLabel}</Text>
              {schedule ? <SymbolView name="chevron.up.chevron.down" size={13} tintColor={theme.faint} /> : null}
            </Pressable>
            {!schedule ? (
              <Text style={[type.footnote, styles.inset, { color: theme.muted }]}>This schedule is changed on the computer.</Text>
            ) : schedule.kind === "daily" ? (
              <>
                <View style={[styles.inset, { borderTopColor: theme.border }]}>
                  <DateField kind="time" label="Time" value={schedule.time} step={1} clearable={false} disabled={false} onValue={(time) => setSchedule({ ...schedule, time })} />
                </View>
                <View style={[styles.days, styles.inset]}>
                  {DAY_LETTERS.map((letter, day) => {
                    const on = schedule.weekdays.includes(day);
                    return (
                      <Pressable
                        key={day}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                        accessibilityLabel={["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][day]}
                        onPress={() => setSchedule({ ...schedule, weekdays: on ? schedule.weekdays.filter((item) => item !== day) : [...schedule.weekdays, day] })}
                        style={[styles.day, { borderColor: on ? theme.accent : theme.border, backgroundColor: on ? theme.accent : undefined }]}
                      >
                        <Text style={[type.footnote, { color: on ? theme.background : theme.text, fontWeight: "600" }]}>{letter}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            ) : schedule.kind === "interval" ? (
              <Pressable accessibilityRole="button" onPress={pickInterval} style={[styles.row, { borderTopColor: theme.border }]}>
                <Text style={[type.body, { color: theme.text, flex: 1 }]}>How often</Text>
                <Text style={[type.body, { color: theme.muted }]}>{everyLine(schedule.everyMinutes)}</Text>
                <SymbolView name="chevron.up.chevron.down" size={13} tintColor={theme.faint} />
              </Pressable>
            ) : (
              <View style={[styles.inset, { borderTopColor: theme.border }]}>
                <DateField kind="date" label="Day" value={schedule.date} clearable={false} disabled={false} onValue={(date) => setSchedule({ ...schedule, date })} />
                <DateField kind="time" label="Time" value={schedule.time} step={1} clearable={false} disabled={false} onValue={(time) => setSchedule({ ...schedule, time })} />
              </View>
            )}
            <View style={[styles.row, { borderTopColor: theme.border }]}>
              <Text style={[type.body, { color: theme.text, flex: 1 }]}>On</Text>
              <Switch value={draft.enabled} onValueChange={(enabled) => set({ enabled })} />
            </View>
          </View>
          {passed ? <Text style={[type.footnote, styles.label, { color: theme.danger }]}>This time has passed. Choose a later time, or turn the routine off.</Text> : null}
          {routine?.enabled && routine.nextRunAt ? <Text style={[type.footnote, styles.label, { color: theme.muted }]}>Next run {rowTime(routine.nextRunAt)}</Text> : null}

          {routine ? (
            <>
              <View style={[styles.group, { backgroundColor: theme.surface }]}>
                <Pressable accessibilityRole="button" disabled={!open} onPress={() => void runRoutine(routine.id).then(load, failed("Not started"))} style={styles.row}>
                  <Text style={[type.body, { color: theme.accent }]}>Run now</Text>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={!open} onPress={remove} style={[styles.row, { borderTopColor: theme.border }]}>
                  <Text style={[type.body, { color: theme.danger }]}>Delete routine</Text>
                </Pressable>
              </View>

              <Text style={[type.footnote, styles.label, { color: theme.muted }]}>HISTORY</Text>
              <View style={[styles.group, { backgroundColor: theme.surface }]}>
                {runs.length === 0 ? <Text style={[type.body, styles.inset, { color: theme.muted }]}>Not run yet.</Text> : null}
                {runs.map((run, index) => {
                  const line = runLine(run);
                  const tone = line.tone === "bad" ? theme.danger : line.tone === "ok" ? theme.ok : line.tone === "busy" ? theme.working : theme.muted;
                  return (
                    <View
                      key={run.id}
                      style={[styles.run, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={[type.body, { color: tone }]}>{line.text.replace("Last run ", "").replace(/^./, (first) => first.toUpperCase())}</Text>
                        <Text style={[type.footnote, { color: theme.muted }]}>{startedBy(run)} · {rowTime(run.finishedAt ?? run.startedAt ?? run.scheduledFor)}</Text>
                        {run.error || run.attention ? <Text style={[type.footnote, { color: theme.muted }]} numberOfLines={3}>{run.error ?? run.attention}</Text> : null}
                      </View>
                      {ACTIVE.has(run.status) ? (
                        <Pressable accessibilityRole="button" accessibilityLabel="Stop this run" disabled={!open} hitSlop={8} onPress={() => void cancelRoutineRun(run.id).then(load, failed("Not stopped"))}>
                          <SymbolView name="stop.circle.fill" size={24} tintColor={theme.danger} />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            </>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  content: { padding: 16, gap: 8, paddingBottom: 48 },
  group: { borderRadius: 14, overflow: "hidden" },
  line: { paddingHorizontal: 14, paddingVertical: 12, minHeight: 44 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "transparent" },
  inset: { paddingHorizontal: 14, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "transparent" },
  label: { paddingHorizontal: 14, paddingTop: 12 },
  prompt: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, minHeight: 120, textAlignVertical: "top" },
  days: { flexDirection: "row", justifyContent: "space-between", gap: 6 },
  day: { width: 36, height: 36, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  run: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
});
