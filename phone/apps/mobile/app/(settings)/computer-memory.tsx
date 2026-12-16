import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { ActivityIndicator, Alert, View } from "react-native";
import { SettingsFooter, SettingsGroup, SettingsLabel, SettingsRow } from "../../components/settings/settings-group";
import { SettingsScreen } from "../../components/settings/settings-screen";
import { LoadFailure } from "../../components/ui/load-failure";
import { errorText } from "../../lib/api/user-error";
import { currentComputer } from "../../lib/ftbot/computer";
import { forgetLearnedFact, type LearnedFact, learnedFacts } from "../../lib/ftbot/computer-settings";
import { useComputerQuery } from "../../lib/ftbot/use-computer-query";
import { useThemedStyles } from "../../lib/native/native";
import { queryClient } from "../../lib/query/query";
import { createSettingsPageStyles } from "../../lib/settings/settings-page-styles";

const KEY = ["learned"] as const;

/** What the bots on the paired computer learned about you. A bot's own memory is in that bot's settings. */
export default function ComputerMemory() {
  const { t } = useLingui();
  const styles = useThemedStyles(createSettingsPageStyles);
  const { data: facts, error, refetch } = useComputerQuery(KEY, learnedFacts);
  const [removing, setRemoving] = useState<string | null>(null);

  async function remove(fact: LearnedFact) {
    const client = currentComputer();
    if (!client) return;
    setRemoving(fact.id);
    try {
      queryClient.setQueryData(["ftbot-settings", ...KEY], await forgetLearnedFact(client, fact.id));
    } catch (cause) {
      Alert.alert(errorText(cause, t`Could not remove this`));
    } finally {
      setRemoving(null);
    }
  }

  const confirm = (fact: LearnedFact) =>
    Alert.alert(t`Remove this?`, fact.text, [
      { text: t`Cancel`, style: "cancel" },
      { text: t`Remove`, style: "destructive", onPress: () => void remove(fact) },
    ]);

  return (
    <SettingsScreen>
      {error ? (
        <LoadFailure message={errorText(error, t`Could not load memory`)} onRetry={() => void refetch()} />
      ) : !facts ? (
        <ActivityIndicator />
      ) : (
        <View style={styles.section}>
          <SettingsLabel>{t`Learned about you`}</SettingsLabel>
          {facts.length ? (
            <SettingsGroup>
              {facts.map((fact) => (
                <SettingsRow
                  key={fact.id}
                  accessibilityRole="button"
                  accessibilityHint={t`Removes it from what the bots know about you`}
                  disabled={removing !== null}
                  title={fact.text}
                  detail={t`From ${fact.botName}`}
                  onPress={() => confirm(fact)}
                />
              ))}
            </SettingsGroup>
          ) : null}
          <SettingsFooter>
            {facts.length
              ? t`Tap a line to remove it. Each bot's own memory is in that bot's settings.`
              : t`The bots have not learned anything about you yet. Each bot's own memory is in that bot's settings.`}
          </SettingsFooter>
        </View>
      )}
    </SettingsScreen>
  );
}
