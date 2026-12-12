import Constants from "expo-constants";
import * as LocalAuthentication from "expo-local-authentication";
import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";

import { homeSections } from "../lib/model.ts";
import { loadLockEnabled, saveLockEnabled } from "../lib/pairing-store.ts";
import { useFtbot } from "../state/ftbot.tsx";
import { BotAvatar } from "../ui/components.tsx";
import { connectionSummary } from "../ui/connection-line.ts";
import { listStyles, Row, Section } from "../ui/list.tsx";
import { type, useTheme } from "../ui/theme.ts";

const CANCELLED = new Set(["user_cancel", "system_cancel", "app_cancel"]);

export default function SettingsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { pairing, status, unpair, model } = useFtbot();
  const [lock, setLock] = useState(false);
  const connected = status?.kind === "open";
  const { main, team } = homeSections(model);
  const bots = main ? [main, ...team] : team;

  useEffect(() => {
    loadLockEnabled().then(setLock, () => {});
  }, []);

  const toggleLock = async (next: boolean) => {
    if (next) {
      const enrolled = await LocalAuthentication.isEnrolledAsync();
      if (!enrolled) return Alert.alert("Face ID is not set up", "Set up Face ID or a passcode in Settings first.");
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: "Turn on the FTbot lock" });
      if (!result.success) {
        if (!CANCELLED.has(result.error)) Alert.alert("Face ID didn't turn on", result.warning ?? result.error);
        return;
      }
    }
    await saveLockEnabled(next);
    setLock(next);
  };

  const confirmUnpair = () =>
    Alert.alert("Unpair this iPhone?", "You will need a new QR code from the computer to pair again.", [
      { text: "Cancel", style: "cancel" },
      { text: "Unpair", style: "destructive", onPress: () => void unpair() },
    ]);

  const version = Constants.nativeAppVersion ?? Constants.expoConfig?.version;
  const build = Constants.nativeBuildVersion ?? Constants.expoConfig?.ios?.buildNumber;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={listStyles.screen}>
      <Section>
        <Pressable style={[listStyles.row, styles.computer]} onPress={() => router.push("/connection")} accessibilityRole="button" accessibilityLabel={`${pairing?.name ?? "Computer"}, ${connectionSummary(status)}`}>
          <View style={[styles.icon, { backgroundColor: theme.background }]}>
            <SymbolView name="desktopcomputer" size={22} tintColor={theme.text} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[type.headline, { color: theme.text }]} numberOfLines={1}>{pairing?.name ?? "Computer"}</Text>
            <View style={styles.status}>
              <View style={[styles.dot, { backgroundColor: connected ? theme.ok : theme.faint }]} />
              <Text style={[type.footnote, { color: theme.muted }]} numberOfLines={1}>{connectionSummary(status)}</Text>
            </View>
          </View>
          <Chevron />
        </Pressable>
      </Section>

      {bots.length > 0 ? (
        <Section title="Bots">
          {bots.map((bot, index) => (
            <Pressable key={bot.id} style={[listStyles.row, rowBorder(theme.border, index === bots.length - 1)]} onPress={() => router.push({ pathname: "/bot/[botId]", params: { botId: bot.id } })} accessibilityRole="button">
              <BotAvatar bot={bot} size={30} />
              <Text style={[type.body, { color: theme.text, flex: 1 }]} numberOfLines={1}>{bot.name}</Text>
              <Chevron />
            </Pressable>
          ))}
        </Section>
      ) : null}

      <Section title="Work">
        <Row label="Routines" onPress={() => router.push("/routines")} />
        <Row label="Needs you" onPress={() => router.push("/inbox")} last />
      </Section>

      <Section title="Privacy" footer="Ask for Face ID when FTbot opens and when you come back to it.">
        <View style={listStyles.row}>
          <SymbolView name="faceid" size={20} tintColor={theme.text} />
          <Text style={[type.body, { color: theme.text, flex: 1 }]}>Lock with Face ID</Text>
          <Switch value={lock} accessibilityLabel="Lock with Face ID" onValueChange={(next) => void toggleLock(next)} />
        </View>
      </Section>

      <Section title="Pairing">
        <Row label="Pair with another computer" tint={theme.working} onPress={() => router.push("/pair")} />
        <Row label="Unpair this iPhone" tint={theme.danger} onPress={confirmUnpair} last />
      </Section>

      {version ? <Text style={[type.footnote, styles.sectionTitle, { color: theme.faint, textAlign: "center" }]}>FTbot {version}{build ? ` (${build})` : ""}</Text> : null}
    </ScrollView>
  );
}

function Chevron() {
  const theme = useTheme();
  return <SymbolView name="chevron.right" size={13} tintColor={theme.faint} />;
}

const rowBorder = (color: string, last?: boolean) => ({ borderBottomColor: color, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth });

const styles = StyleSheet.create({
  sectionTitle: { paddingHorizontal: 32 },
  computer: { paddingVertical: 14 },
  icon: { width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
