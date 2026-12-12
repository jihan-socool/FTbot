// This iPhone's pairing: which computer, how it is reached, Face ID, and unpairing.
import * as LocalAuthentication from "expo-local-authentication";
import { useRouter } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";

import { loadLockEnabled, saveLockEnabled } from "../lib/pairing-store.ts";
import { useFtbot } from "../state/ftbot.tsx";
import { type, useTheme } from "../ui/theme.ts";

function routeLabel(route: string): string {
  if (route.endsWith("/v1/phone")) return `Relay · ${route.replace(/^wss?:\/\//, "").replace(/\/v1\/phone$/, "")}`;
  return `Direct · ${route.replace(/^wss?:\/\//, "").replace(/\/v1\/e2e$/, "")}`;
}

const CANCELLED = new Set(["user_cancel", "system_cancel", "app_cancel"]);

export default function SettingsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { pairing, status, unpair } = useFtbot();
  const [lock, setLock] = useState(false);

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

  const connected = status?.kind === "open" ? routeLabel(status.route) : status?.kind === "waiting" && status.offline ? "Computer is off" : "Not connected";

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ paddingTop: 8, paddingBottom: 40, gap: 22 }}>

      <Section title="Computer">
        <Row label="Name" value={pairing?.name ?? "—"} />
        <Row label="Connection" value={connected} />
        <Row label="Paired" value={pairing ? new Date(pairing.pairedAt).toLocaleDateString() : "—"} last />
      </Section>

      <Section title="Routes" footer="The relay carries bytes it cannot read: the connection is end to end encrypted either way.">
        {(pairing?.routes ?? []).map((route, index, all) => <Row key={route} label={routeLabel(route)} last={index === all.length - 1} />)}
      </Section>

      <Section title="Privacy" footer="Ask for Face ID when FTbot opens and when you come back to it.">
        <View style={[styles.row, { borderBottomWidth: 0 }]}>
          <Text style={[type.body, { color: theme.text, flex: 1 }]}>Lock with Face ID</Text>
          <Switch value={lock} accessibilityLabel="Lock with Face ID" onValueChange={(next) => void toggleLock(next)} />
        </View>
      </Section>

      <Section title="Pairing">
        <Pressable style={styles.row} onPress={() => router.push("/pair")} accessibilityRole="button">
          <Text style={[type.body, { color: theme.working }]}>Pair with another computer</Text>
        </Pressable>
        <Pressable style={[styles.row, { borderBottomWidth: 0 }]} onPress={confirmUnpair} accessibilityRole="button">
          <Text style={[type.body, { color: theme.danger }]}>Unpair this iPhone</Text>
        </Pressable>
      </Section>
    </ScrollView>
  );
}

function Section({ title, footer, children }: { title: string; footer?: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={[styles.sectionTitle, styles.secondary, { color: theme.muted }]}>{title}</Text>
      <View style={[styles.group, { backgroundColor: theme.surface }]}>{children}</View>
      {footer ? <Text style={[type.footnote, styles.sectionTitle, { color: theme.faint }]}>{footer}</Text> : null}
    </View>
  );
}

function Row({ label, value, last }: { label: string; value?: string; last?: boolean }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { borderBottomColor: theme.border, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth }]}>
      <Text style={[type.body, { color: theme.text, flex: 1 }]} numberOfLines={1}>{label}</Text>
      {value ? <Text style={[type.body, { color: theme.muted, flexShrink: 1 }]} numberOfLines={1}>{value}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sectionTitle: { paddingHorizontal: 32 },
  secondary: { fontSize: 15, lineHeight: 19 },
  group: { marginHorizontal: 16, borderRadius: 14, overflow: "hidden" },
  row: { minHeight: 44, paddingHorizontal: 16, paddingVertical: 11, flexDirection: "row", alignItems: "center", gap: 12 },
});
