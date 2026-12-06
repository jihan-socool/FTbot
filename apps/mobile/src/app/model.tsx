// Which of the computer's models a conversation runs on. The chat still runs on the computer, with its sign-ins and keys.
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Pressable, SectionList, StyleSheet, Switch, Text, View } from "react-native";

import { SymbolView } from "expo-symbols";

import { choose, engineChoices, sameModel, threadModel, type WireModelOption } from "../lib/models.ts";
import { useFtbot } from "../state/ftbot.tsx";
import { type, useTheme } from "../ui/theme.ts";

const ACCESS: Record<string, string> = { subscription: "Your plan", api: "API key", custom: "Custom" };

export default function ModelScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { botId, threadId } = useLocalSearchParams<{ botId: string; threadId: string }>();
  const { model, engines, loadEngines, chooseModel } = useFtbot();
  const bot = model.bots.find((item) => item.id === botId);
  const [forBot, setForBot] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    loadEngines().then(() => setLoadError(null), (error: unknown) => setLoadError(error instanceof Error ? error.message : String(error)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sections = useMemo(
    () => engineChoices(engines ?? []).map((engine) => ({ engine, title: engine.name, data: engine.models })),
    [engines],
  );
  const current = bot ? threadModel(bot, threadId) : null;

  const pick = async (instanceId: string, option: WireModelOption) => {
    const instance = engines?.find((item) => item.instanceId === instanceId);
    if (!bot || !threadId || !current || !instance || saving) return;
    const selection = choose(instance, option, current);
    if (sameModel(selection, current) && !forBot) return router.back();
    setSaving(`${instanceId}/${option.id}`);
    try {
      await chooseModel(bot, threadId, selection, forBot);
      router.back();
    } catch (error) {
      Alert.alert("Could not change the model", error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(null);
    }
  };

  if (!bot) return <Text style={[type.body, styles.center, { color: theme.muted, backgroundColor: theme.background }]}>This bot is not on the computer any more.</Text>;
  if (engines === null) {
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]}>
        {loadError ? <Text style={[type.body, { color: theme.muted, textAlign: "center" }]}>{loadError}</Text> : <ActivityIndicator />}
      </View>
    );
  }

  return (
    <SectionList
      style={{ flex: 1, backgroundColor: theme.background }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: 40 }}
      sections={sections}
      keyExtractor={(option, index) => `${option.id}:${index}`}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        <View style={{ gap: 6, paddingTop: 8 }}>
          <View style={[styles.group, { backgroundColor: theme.surface }]}>
            <View style={styles.row}>
              <Text style={[type.body, { color: theme.text, flex: 1 }]}>Make it {bot.name}'s model</Text>
              <Switch value={forBot} onValueChange={setForBot} />
            </View>
          </View>
          <Text style={[type.footnote, styles.note, { color: theme.faint }]}>
            Off: only this chat changes. On: {bot.name}'s other chats that use its model change too.
          </Text>
        </View>
      }
      ListEmptyComponent={
        <Text style={[type.body, styles.note, { color: theme.muted, paddingTop: 24 }]}>
          No AI is ready on the computer. Sign in to one in FTbot's settings on the computer.
        </Text>
      }
      renderSectionHeader={({ section }) => (
        <Text style={[styles.sectionTitle, { color: theme.muted }]}>
          {section.title}{section.engine.access && ACCESS[section.engine.access] ? ` · ${ACCESS[section.engine.access]}` : ""}
        </Text>
      )}
      renderItem={({ item, section, index }) => {
        const key = `${section.engine.instanceId}/${item.id}`;
        const selected = current !== null && current.instanceId === section.engine.instanceId && current.model === item.id;
        const first = index === 0;
        const last = index === section.data.length - 1;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => void pick(section.engine.instanceId, item)}
            disabled={saving !== null}
            style={[styles.row, styles.item, {
              backgroundColor: theme.surface,
              borderTopLeftRadius: first ? 14 : 0, borderTopRightRadius: first ? 14 : 0,
              borderBottomLeftRadius: last ? 14 : 0, borderBottomRightRadius: last ? 14 : 0,
              borderBottomColor: theme.border, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth,
            }]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[type.body, { color: theme.text }]} numberOfLines={1}>{item.label}</Text>
              {item.provider ? <Text style={[type.footnote, { color: theme.faint }]} numberOfLines={1}>{item.provider}</Text> : null}
            </View>
            {saving === key ? <ActivityIndicator /> : selected ? <SymbolView name="checkmark" size={16} weight="semibold" tintColor={theme.working} /> : null}
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center" },
  group: { marginHorizontal: 16, borderRadius: 14, overflow: "hidden" },
  item: { marginHorizontal: 16 },
  row: { minHeight: 44, paddingHorizontal: 16, paddingVertical: 11, flexDirection: "row", alignItems: "center", gap: 12 },
  note: { paddingHorizontal: 32 },
  sectionTitle: { fontSize: 15, lineHeight: 19, paddingHorizontal: 32, paddingTop: 22, paddingBottom: 6 },
});
