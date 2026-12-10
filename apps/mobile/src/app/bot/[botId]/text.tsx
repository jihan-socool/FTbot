// Edits one text of a bot: its name, role, description, instructions or memory.
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { FIELD_TITLE, readMemory, saveMemory, saveProfile, textProblem, type TextField } from "../../../lib/bot-settings.ts";
import { ApiError } from "../../../lib/client.ts";
import { useFtbot } from "../../../state/ftbot.tsx";
import { type, useTheme } from "../../../ui/theme.ts";

const FIELDS: readonly TextField[] = ["name", "title", "description", "soul", "memory"];
const SINGLE_LINE = new Set<TextField>(["name", "title"]);
const PLACEHOLDER: Record<TextField, string> = {
  name: "Name",
  title: "What it does, in a few words",
  description: "Who it is for and what it helps with",
  soul: "How it works, what to do and what not to do",
  memory: "What it remembers between chats",
};

export default function BotTextScreen() {
  const theme = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ botId: string; field: string }>();
  const field = FIELDS.find((item) => item === params.field) ?? "name";
  const { model, api } = useFtbot();
  const bot = model.bots.find((item) => item.id === params.botId);
  const initial = !bot || field === "memory" ? null : field === "soul" ? bot.soul ?? "" : bot[field] ?? "";
  const [text, setText] = useState<string | null>(initial);
  const [hash, setHash] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadMemory = () => {
    if (!bot) return;
    readMemory(api, bot.id).then(
      (doc) => { setText(doc.text); setHash(doc.hash); setLoadError(null); },
      (cause: unknown) => setLoadError(cause instanceof Error ? cause.message : String(cause)),
    );
  };
  useEffect(() => {
    if (field === "memory") loadMemory();
  }, [field, bot?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const problem = text === null ? null : textProblem(field, text);
  const changed = text !== null && (field === "memory" || text !== initial);

  const save = async () => {
    if (!bot || text === null || problem || saving) return;
    setSaving(true);
    try {
      if (field === "memory") await saveMemory(api, bot.id, text, hash);
      else await saveProfile(api, bot.id, { [field]: field === "name" ? text.trim() : text });
      router.back();
    } catch (cause) {
      if (field === "memory" && cause instanceof ApiError && cause.status === 409) {
        Alert.alert("Memory changed", `${bot.name} wrote to its memory while you were editing.`, [
          { text: "Keep editing", style: "cancel" },
          { text: "Load newest", onPress: loadMemory },
        ]);
      } else {
        Alert.alert("Not saved", cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      setSaving(false);
    }
  };

  const single = SINGLE_LINE.has(field);
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <Stack.Screen
        options={{
          title: FIELD_TITLE[field],
          headerRight: () =>
            saving ? <ActivityIndicator /> : (
              <Pressable accessibilityRole="button" accessibilityLabel="Save" disabled={!changed || Boolean(problem)} onPress={() => void save()} hitSlop={8}>
                <Text style={[type.headline, { color: theme.working, opacity: !changed || problem ? 0.35 : 1 }]}>Save</Text>
              </Pressable>
            ),
        }}
      />
      {!bot ? (
        <Text style={[type.body, styles.note, { color: theme.muted }]}>This bot is not on the computer any more.</Text>
      ) : text === null ? (
        <View style={styles.center}>
          {loadError ? <Text style={[type.body, { color: theme.danger, textAlign: "center" }]}>{loadError}</Text> : <ActivityIndicator />}
        </View>
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={PLACEHOLDER[field]}
            placeholderTextColor={theme.faint}
            multiline={!single}
            autoFocus
            autoCapitalize={single ? "words" : "sentences"}
            returnKeyType={single ? "done" : "default"}
            onSubmitEditing={single ? () => void save() : undefined}
            accessibilityLabel={FIELD_TITLE[field]}
            style={[type.body, styles.input, single ? null : styles.multi, { color: theme.text, backgroundColor: theme.surface }]}
          />
          {problem ? <Text style={[type.footnote, styles.note, { color: theme.danger }]}>{problem}</Text> : null}
          {field === "memory" ? <Text style={[type.footnote, styles.note, { color: theme.faint }]}>The bot reads and updates this file itself.</Text> : null}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  content: { padding: 16, gap: 8 },
  input: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  multi: { minHeight: 240, textAlignVertical: "top" },
  note: { paddingHorizontal: 16 },
});
