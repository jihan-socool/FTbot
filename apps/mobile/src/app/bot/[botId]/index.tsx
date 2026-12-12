// One bot's settings: who it is, what it knows, and how it reaches you. What it may do stays on the computer.
import { MenuView } from "@expo/ui/community/menu";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { Alert, ScrollView, StyleSheet, Switch, Text, View } from "react-native";

import { approvalLabel, colorLabel, COLORS, deleteBot, saveProfile, setColor, worksOnLabel, type TextField } from "../../../lib/bot-settings.ts";
import { useFtbot } from "../../../state/ftbot.tsx";
import { BotAvatar } from "../../../ui/components.tsx";
import { listStyles, Row, Section } from "../../../ui/list.tsx";
import { botColor, type, useTheme } from "../../../ui/theme.ts";

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export default function BotSettingsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { botId } = useLocalSearchParams<{ botId: string }>();
  const { model, status, api } = useFtbot();
  const bot = model.bots.find((item) => item.id === botId);
  const open = status?.kind === "open";
  const [notifications, setNotifications] = useState<boolean | null>(null);

  if (!bot) {
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]}>
        <Text style={[type.body, { color: theme.muted }]}>This bot is not on the computer any more.</Text>
      </View>
    );
  }

  const edit = (field: TextField) => router.push({ pathname: "/bot/[botId]/text", params: { botId: bot.id, field } });
  const notify = notifications ?? bot.notifications !== false;
  const toggleNotifications = (next: boolean) => {
    setNotifications(next);
    saveProfile(api, bot.id, { notifications: next }).then(
      () => setNotifications(null),
      (cause: unknown) => {
        setNotifications(null);
        Alert.alert("Not changed", message(cause));
      },
    );
  };
  const pickColor = (color: string) => {
    if (color === bot.color) return;
    setColor(api, bot.id, color as (typeof COLORS)[number]).catch((cause: unknown) => Alert.alert("Color not changed", message(cause)));
  };
  const confirmDelete = () =>
    Alert.alert(`Delete ${bot.name}?`, "Its chats, memory and routines are deleted from the computer too.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          deleteBot(api, bot.id).then(
            () => router.dismissTo("/"),
            (cause: unknown) => Alert.alert("Not deleted", message(cause)),
          );
        },
      },
    ]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={listStyles.screen}>
      <View style={styles.hero}>
        <BotAvatar bot={bot} size={72} />
        <Text style={[type.title, { color: theme.text }]} numberOfLines={1}>{bot.name}</Text>
        {bot.title ? <Text style={[type.body, { color: theme.muted }]} numberOfLines={2}>{bot.title}</Text> : null}
      </View>

      <Section title="Profile">
        <Row label="Name" value={bot.name} onPress={() => edit("name")} disabled={!open} />
        <Row label="Role" value={bot.title || "None"} onPress={() => edit("title")} disabled={!open} />
        <Row label="Description" value={bot.description || "None"} onPress={() => edit("description")} disabled={!open} />
        <MenuView
          colorScheme={theme.dark ? "dark" : "light"}
          title="Color"
          actions={COLORS.map((color) => ({ id: color, title: colorLabel(color), state: color === bot.color ? "on" : "off" }))}
          onPressAction={(event) => pickColor(event.nativeEvent.event)}
        >
          <View accessibilityRole="button" accessibilityLabel={`Color, ${colorLabel(bot.color)}`} style={[listStyles.row, { opacity: open ? 1 : 0.4 }]}>
            <Text style={[type.body, { color: theme.text, flex: 1 }]}>Color</Text>
            <View style={[styles.swatch, { backgroundColor: botColor(bot.color) }]} />
            <Text style={[type.body, { color: theme.muted }]}>{colorLabel(bot.color)}</Text>
            <SymbolView name="chevron.up.chevron.down" size={13} weight="semibold" tintColor={theme.faint} />
          </View>
        </MenuView>
      </Section>

      <Section title="What it knows">
        <Row label="Instructions" value={bot.soul?.trim() ? "Set" : "None"} onPress={() => edit("soul")} disabled={!open} />
        <Row label="Memory" value={bot.memoryEnabled === false ? "Off" : undefined} onPress={() => edit("memory")} disabled={!open || bot.memoryEnabled === false} />
        <Row label="Skills" onPress={() => router.push({ pathname: "/bot/[botId]/skills", params: { botId: bot.id } })} disabled={!open} last />
      </Section>

      <Section footer="Tell me when the bot needs you or finishes, on the computer and this iPhone.">
        <View style={listStyles.row}>
          <Text style={[type.body, { color: theme.text, flex: 1 }]}>Notifications</Text>
          <Switch value={notify} disabled={!open} accessibilityLabel="Notifications" onValueChange={toggleNotifications} />
        </View>
      </Section>

      {bot.browser !== false ? (
        <Section title="Browser" footer="Watch the bot's browser, or take over to sign in to a site for it.">
          <Row label="Open browser" onPress={() => router.push({ pathname: "/browser/[botId]", params: { botId: bot.id } })} disabled={!open} />
          <Row label="Signed-in sites" onPress={() => router.push({ pathname: "/bot/[botId]/sites", params: { botId: bot.id } })} disabled={!open} last />
        </Section>
      ) : null}

      <Section title="Permissions" footer="Change what the bot may do on the computer.">
        <Row label="Approvals" value={approvalLabel(bot.approvalMode, bot.autoApprove)} />
        <Row label="Works on" value={worksOnLabel(bot.computer)} />
        <Row label="Always allowed" value={String(bot.alwaysAllow?.length ?? 0)} last />
      </Section>

      {bot.defaultBot ? null : (
        <Section>
          <Row label="Delete bot" tint={theme.danger} onPress={confirmDelete} disabled={!open} last />
        </Section>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  hero: { alignItems: "center", gap: 6, paddingHorizontal: 24, paddingTop: 8 },
  swatch: { width: 14, height: 14, borderRadius: 7 },
});
