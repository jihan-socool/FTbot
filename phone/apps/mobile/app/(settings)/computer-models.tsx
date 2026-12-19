import { useLingui } from "@lingui/react/macro";
import { ActivityIndicator, View } from "react-native";
import { SettingsFooter, SettingsGroup, SettingsLabel, SettingsRow } from "../../components/settings/settings-group";
import { SettingsScreen } from "../../components/settings/settings-screen";
import { LoadFailure } from "../../components/ui/load-failure";
import { errorText } from "../../lib/api/user-error";
import { computerEngines, type ComputerEngine, engineState } from "../../lib/ftbot/computer-settings";
import { useComputerQuery } from "../../lib/ftbot/use-computer-query";
import { useThemedStyles } from "../../lib/native/native";
import { createSettingsPageStyles } from "../../lib/settings/settings-page-styles";

/** The AI engines on the paired computer and their models. Engines are set up on the computer, so this only shows them. */
export default function ComputerModels() {
  const { t } = useLingui();
  const styles = useThemedStyles(createSettingsPageStyles);
  const { data: engines, error, refetch } = useComputerQuery(["engines"], computerEngines);

  const stateText = (engine: ComputerEngine) => {
    switch (engineState(engine)) {
      case "ready":
        return t`Ready`;
      case "signed-out":
        return t`Not signed in`;
      case "unavailable":
        return engine.snapshot.reason ?? t`Unavailable`;
    }
  };

  return (
    <SettingsScreen>
      {error ? (
        <LoadFailure message={errorText(error, t`Could not load models`)} onRetry={() => void refetch()} />
      ) : !engines ? (
        <ActivityIndicator />
      ) : (
        engines.map((engine) => (
          <View key={engine.instanceId} style={styles.section}>
            <SettingsLabel>{engine.displayName || engine.driverKind}</SettingsLabel>
            <SettingsGroup>
              <SettingsRow title={t`Status`} value={stateText(engine)} />
              {engineState(engine) === "ready"
                ? engine.models.options.map((model) => (
                    <SettingsRow
                      key={model.id}
                      title={model.label || model.id}
                      value={model.id === engine.models.default ? t`Default` : undefined}
                    />
                  ))
                : null}
            </SettingsGroup>
          </View>
        ))
      )}
      {engines ? (
        <SettingsFooter>
          {engines.length
            ? t`Engines and models are set up in FTbot on the computer. Each bot's model is chosen in its settings.`
            : t`No AI engine is set up in FTbot on the computer yet.`}
        </SettingsFooter>
      ) : null}
    </SettingsScreen>
  );
}
