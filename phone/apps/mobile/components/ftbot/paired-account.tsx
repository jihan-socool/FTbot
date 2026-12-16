import { useLingui } from "@lingui/react/macro";
import type { Href } from "expo-router";
import { useRouter } from "expo-router";
import type { ComponentProps } from "react";
import { useState, useSyncExternalStore } from "react";
import { StyleSheet, Text, View } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { ApiError } from "../../lib/ftbot/client";
import { computerStatus, currentComputer, subscribeComputer } from "../../lib/ftbot/computer";
import { computerUpdate, updatesItself } from "../../lib/ftbot/computer-settings";
import type { ConnectionStatus } from "../../lib/ftbot/core/connection";
import { isRelayRoute } from "../../lib/ftbot/core/dial-route";
import { askComputer, useComputerQuery } from "../../lib/ftbot/use-computer-query";
import { native, useMobileTokens, useThemedStyles } from "../../lib/native/native";
import { getAppVersionInfo } from "../../lib/platform/app-version";
import { queryClient } from "../../lib/query/query";
import { createSettingsPageStyles } from "../../lib/settings/settings-page-styles";
import { openFromSettingsSheet } from "../../lib/settings/settings-sheet";
import { NativeSymbol } from "../native/native-symbol";
import { SettingsFooter, SettingsGroup, SettingsLabel, SettingsRow } from "../settings/settings-group";
import { SettingsScreen } from "../settings/settings-screen";
import { AppMark } from "../ui/app-mark";

type Icon = Pick<ComponentProps<typeof NativeSymbol>, "ios" | "android">;

const UPDATE_KEY = ["update"] as const;

/** Account on a paired iPhone: the computer it reaches and the settings the computer lets a phone see. */
export function PairedAccount() {
  const { t } = useLingui();
  const router = useRouter();
  const tokens = useMobileTokens();
  const styles = useThemedStyles(createStyles);
  const status = useSyncExternalStore(subscribeComputer, computerStatus, computerStatus);
  const computer = currentComputer()?.pairing.name ?? t`Computer`;
  const update = useComputerQuery(UPDATE_KEY, (client, signal) => computerUpdate(client, false, signal));
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const version = getAppVersionInfo().nativeLabel;

  const icon = (glyph: Icon) => <NativeSymbol {...glyph} color={tokens.foreground} />;
  const link = (title: string, href: Href, glyph: Icon) => (
    <SettingsRow
      key={String(href)}
      accessibilityRole="button"
      chevron="right"
      leading={icon(glyph)}
      title={title}
      onPress={() => router.push(href)}
    />
  );

  const updateErrorText = (cause: unknown) =>
    cause instanceof ApiError
      ? cause.status === 502
        ? t`FTbot on the computer could not look up the newest version. Try again later.`
        : cause.message
      : errorText(cause, t`Could not check for updates`);

  async function check() {
    if (checking) return;
    setChecking(true);
    setCheckError(null);
    try {
      queryClient.setQueryData(
        ["ftbot-settings", ...UPDATE_KEY],
        await askComputer((client, signal) => computerUpdate(client, true, signal)),
      );
    } catch (cause) {
      setCheckError(updateErrorText(cause));
    } finally {
      setChecking(false);
    }
  }

  const found = update.data;
  const selfUpdating = found ? updatesItself(found) : false;
  const updateNote = checkError
    ? checkError
    : selfUpdating
      ? t`FTbot on the computer checks for its own updates. Update it there.`
      : found?.available && found.latest
        ? t`FTbot ${found.latest} is out. Update it in FTbot on the computer.`
        : found?.latest
          ? t`FTbot on the computer is up to date.`
          : update.error
          ? updateErrorText(update.error)
          : null;

  return (
    <SettingsScreen>
      <SettingsGroup>
        <SettingsRow
          accessibilityRole="button"
          chevron="right"
          leading={icon({ ios: "desktopcomputer", android: "desktop-outline" })}
          title={computer}
          detail={connectionText(status, t)}
          onPress={() => openFromSettingsSheet(router, "/pair")}
        />
      </SettingsGroup>

      <SettingsGroup>
        {link(t`General`, "/general", { ios: "gearshape", android: "settings-outline" })}
        {link(t`Models`, "/computer-models", { ios: "cpu", android: "hardware-chip-outline" })}
        {link(t`Usage`, "/computer-usage", { ios: "chart.bar", android: "bar-chart-outline" })}
        {link(t`Memory`, "/computer-memory", { ios: "brain", android: "bulb-outline" })}
      </SettingsGroup>

      <View style={styles.section}>
        <SettingsLabel>{t`FTbot on the computer`}</SettingsLabel>
        <SettingsGroup>
          <SettingsRow title={t`Version`} value={found?.current ?? "—"} />
          {selfUpdating ? null : (
            <SettingsRow
              accessibilityRole="button"
              disabled={checking}
              title={checking ? t`Checking…` : t`Check for updates`}
              tinted
              onPress={() => void check()}
            />
          )}
        </SettingsGroup>
        {updateNote ? <SettingsFooter>{updateNote}</SettingsFooter> : null}
      </View>

      <View style={styles.about}>
        <AppMark />
        {version ? <Text style={styles.versionLine}>{version}</Text> : null}
      </View>
    </SettingsScreen>
  );
}

function connectionText(status: ConnectionStatus | null, t: ReturnType<typeof useLingui>["t"]): string {
  switch (status?.kind) {
    case "open":
      return isRelayRoute(status.route) ? t`Connected through the relay` : t`Connected on this network`;
    case "stopped":
      return t`Not connected`;
    case "waiting":
      return status.offline ? t`This iPhone is offline` : t`Reconnecting…`;
    default:
      return t`Connecting…`;
  }
}

function createStyles() {
  return StyleSheet.create({
    ...createSettingsPageStyles(),
    about: { alignItems: "center", gap: 12, paddingTop: 8, paddingBottom: 22 },
    versionLine: { color: native.secondaryLabel, fontSize: 13, textAlign: "center" },
  });
}
