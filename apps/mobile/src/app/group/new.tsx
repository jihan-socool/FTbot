// A new channel: a name and the bots in it. The computer's room setup decides who answers first.
import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";

import { homeSections } from "../../lib/model.ts";
import { useFtbot } from "../../state/ftbot.tsx";
import { BotAvatar } from "../../ui/components.tsx";
import { Section, listStyles } from "../../ui/list.tsx";
import { type, useTheme } from "../../ui/theme.ts";

const CHANNEL_NAME_MAX = 100;

export default function NewChannelScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { model, status, createGroup } = useFtbot();
  const { main, team } = homeSections(model);
  const bots = main ? [main, ...team] : team;
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const open = status?.kind === "open";
  const ready = open && picked.length > 0 && !saving;
  const toggle = (botId: string, on: boolean) => setPicked((ids) => (on ? [...ids, botId] : ids.filter((id) => id !== botId)));
  const create = async () => {
    if (!ready) return;
    setSaving(true);
    try {
      const groupId = await createGroup(name.trim(), picked);
      router.replace({ pathname: "/group/[groupId]", params: { groupId } });
    } catch (cause) {
      Alert.alert("Could not make the channel", cause instanceof Error ? cause.message : String(cause));
      setSaving(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: theme.background }} contentContainerStyle={listStyles.screen} keyboardShouldPersistTaps="handled">
      <Stack.Screen
        options={{
          headerLeft: () => (
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => router.back()}>
              <Text style={[type.body, { color: theme.unread }]}>Cancel</Text>
            </Pressable>
          ),
          headerRight: () => (
            <Pressable accessibilityRole="button" hitSlop={8} disabled={!ready} onPress={() => void create()}>
              <Text style={[type.headline, { color: ready ? theme.unread : theme.faint }]}>Create</Text>
            </Pressable>
          ),
        }}
      />
      <Section footer="Leave it empty to name it after the first bot.">
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Channel name"
          placeholderTextColor={theme.muted}
          maxLength={CHANNEL_NAME_MAX}
          autoFocus
          returnKeyType="done"
          accessibilityLabel="Channel name"
          style={[type.body, listStyles.row, { color: theme.text }]}
        />
      </Section>
      <Section title="Bots">
        {bots.map((bot, index) => (
          <View key={bot.id} style={[listStyles.row, index < bots.length - 1 && { borderBottomColor: theme.border, borderBottomWidth: StyleSheet.hairlineWidth }]}>
            <BotAvatar bot={bot} size={30} />
            <Text numberOfLines={1} style={[type.body, { color: theme.text, flex: 1 }]}>{bot.name}</Text>
            <Switch value={picked.includes(bot.id)} accessibilityLabel={bot.name} onValueChange={(on) => toggle(bot.id, on)} />
          </View>
        ))}
      </Section>
    </ScrollView>
  );
}
