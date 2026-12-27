import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { CrmRead } from "../../lib/home/crm-queries";
import { useHomePalette } from "../../lib/home/palette";
import { LoadFailure } from "../ui/load-failure";
import { LoadingIndicator } from "../ui/loading-indicator";
import { Card, PillButton } from "./kit";

export function CrmState<T>({
  read,
  question,
  onAsk,
  children,
}: {
  read: CrmRead<T>;
  question: string;
  onAsk: (text: string) => void;
  children: (data: T, stale: boolean) => ReactNode;
}) {
  const { t } = useLingui();
  if (read.state === "loading") return <LoadingIndicator />;
  if (read.state === "failed") return <LoadFailure message={read.message} onRetry={read.retry} style={styles.failed} />;
  if (read.state === "closed") return <NothingYet
        message={
          read.reason === "hidden"
            ? t`Hidden from this iPhone. On the computer, open FTbot, go to Settings → Phone & devices, and turn on “Show customers and business” for it.`
            : t`This needs a newer FTbot on the computer. Update it there, then turn on “Show customers and business” for this iPhone in Settings → Phone & devices.`
        }
        question={question} onAsk={onAsk} />;
  return children(read.data, read.stale);
}

export function NothingYet({ message, question, onAsk }: { message: string; question: string; onAsk: (text: string) => void }) {
  const { t } = useLingui();
  const { muted } = useHomePalette();
  return (
    <Card style={styles.nothing}>
      <Text style={[styles.message, { color: muted }]}>{message}</Text>
      <View style={styles.ask}>
        <PillButton ink label={t`Ask FTbot`} onPress={() => onAsk(question)} />
      </View>
    </Card>
  );
}

export function StaleNotice() {
  const { t } = useLingui();
  const { waiting } = useHomePalette();
  return <Text style={[styles.stale, { color: waiting }]}>{t`These figures may be out of date.`}</Text>;
}

const styles = StyleSheet.create({
  failed: { paddingVertical: 16, alignItems: "flex-start" },
  nothing: { gap: 14, marginTop: 4 },
  message: { fontSize: 15, lineHeight: 22 },
  ask: { flexDirection: "row" },
  stale: { fontSize: 13, lineHeight: 18, marginBottom: 8 },
});
