import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useMobileTokens } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";

export function StartupRecovery({
  reason,
  onRetry,
  onPairAgain,
}: {
  reason: string;
  onRetry: () => Promise<void>;
  onPairAgain: () => Promise<void>;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [busy, setBusy] = useState(false);
  const run = (work: () => Promise<void>) => {
    setBusy(true);
    void work().finally(() => setBusy(false));
  };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
          {t`FTbot could not start`}
        </Text>
        <Text style={[styles.body, { color: tokens.mutedForeground }]}>
          {t`This iPhone could not read its pairing with the computer. Unlock the iPhone and try again, or pair again.`}
        </Text>
        <Text selectable style={[styles.detail, { color: tokens.mutedForeground }]}>
          {reason}
        </Text>
        <NativeActionButton label={t`Try again`} busy={busy} onPress={() => run(onRetry)} />
        <NativeActionButton label={t`Pair again`} variant="text" disabled={busy} onPress={() => run(onPairAgain)} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 16 },
  title: { fontSize: 28, fontWeight: "700" },
  body: { fontSize: 15, lineHeight: 21 },
  detail: { fontSize: 13 },
});
