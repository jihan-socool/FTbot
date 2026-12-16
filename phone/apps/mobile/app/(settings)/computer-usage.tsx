import { useLingui } from "@lingui/react/macro";
import { formatCompactCount } from "@rakazo/core";
import { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { NativeSegmentedControl } from "../../components/native/native-segmented-control";
import { SettingsFooter, SettingsGroup, SettingsLabel, SettingsRow } from "../../components/settings/settings-group";
import { SettingsScreen } from "../../components/settings/settings-screen";
import { LoadFailure } from "../../components/ui/load-failure";
import { errorText } from "../../lib/api/user-error";
import { computerUsage, type UsageGroup, usageCost, usageTokens } from "../../lib/ftbot/computer-settings";
import { useComputerQuery } from "../../lib/ftbot/use-computer-query";
import { dateLocaleForUi, useUiLocale } from "../../lib/i18n/i18n";
import { useThemedStyles } from "../../lib/native/native";
import { createSettingsPageStyles } from "../../lib/settings/settings-page-styles";

type GroupBy = "bot" | "model";

/** This month's AI usage on the paired computer, as its usage ledger counts it. */
export default function ComputerUsage() {
  const { t } = useLingui();
  const locale = dateLocaleForUi(useUiLocale());
  const styles = useThemedStyles(createSettingsPageStyles);
  const [groupBy, setGroupBy] = useState<GroupBy>("bot");
  const { data: usage, error, refetch } = useComputerQuery(["usage", groupBy], (client, signal) =>
    computerUsage(client, groupBy, new Date(), signal),
  );

  const amount = (group: UsageGroup) => {
    const tokens = t`${formatCompactCount(usageTokens(group), locale)} tokens`;
    const cost = usageCost(group);
    return cost === null ? tokens : `${tokens} · $${cost.toFixed(2)}`;
  };

  return (
    <SettingsScreen>
      <View style={styles.section}>
        <NativeSegmentedControl
          accessibilityLabel={t`Group by`}
          onChange={setGroupBy}
          options={[
            { value: "bot", label: t`Bots` },
            { value: "model", label: t`Models` },
          ]}
          value={groupBy}
        />
      </View>
      {error ? (
        <LoadFailure message={errorText(error, t`Could not load usage`)} onRetry={() => void refetch()} />
      ) : !usage ? (
        <ActivityIndicator />
      ) : (
        <>
          <View style={styles.section}>
            <SettingsLabel>{t`This month`}</SettingsLabel>
            <SettingsGroup>
              <SettingsRow title={t`Replies`} value={String(usage.total.turns)} />
              <SettingsRow title={t`Total`} value={amount(usage.total)} />
            </SettingsGroup>
          </View>
          {usage.groups.length ? (
            <SettingsGroup>
              {usage.groups.map((group) => (
                <SettingsRow key={group.key} title={group.label} value={amount(group)} />
              ))}
            </SettingsGroup>
          ) : null}
          <SettingsFooter>{t`Costs are estimates where a provider gives no price.`}</SettingsFooter>
        </>
      )}
    </SettingsScreen>
  );
}
