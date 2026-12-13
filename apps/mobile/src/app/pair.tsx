// Pairing: scan the QR code FTbot shows on the computer (or open its link, or paste it). The scan pins the computer's
// key; the one-time pairing token is traded for this iPhone's own token over the encrypted connection.
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Device from "expo-device";
import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { pairWithLink } from "../lib/client.ts";
import { useFtbot } from "../state/ftbot.tsx";
import { type, useTheme } from "../ui/theme.ts";
import { nativeSocketFactory } from "../../modules/ftbot-socket/index.ts";
import { t } from "../ui/i18n.ts";

const isPairingLink = (text: string) => /^ftbot(-dev|-next)?:\/\/pair\?/i.test(text.trim());

// expo-linking's useLinkingURL keeps returning the last opened link, so a remount (after the computer removed this
// iPhone, say) would pair again with a one-time token already spent.
const openedLinks = new Set<string>();

export default function PairScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { paired, pairing } = useFtbot();
  const [permission, requestPermission] = useCameraPermissions();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pasted, setPasted] = useState("");
  const scanned = useRef(false);
  const launchUrl = Linking.useLinkingURL();

  const pair = useCallback(async (link: string) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const outcome = await pairWithLink(link, Device.deviceName ?? "iPhone", nativeSocketFactory);
    if (outcome.outcome === "ok") {
      try {
        await paired(outcome.pairing);
        console.log("paired: saved, going home");
        router.replace("/");
        return;
      } catch (error) {
        console.error(error);
        setMessage(t("Paired, but this iPhone could not keep the pairing: {reason}", { reason: error instanceof Error ? error.message : String(error) }));
        setBusy(false);
        scanned.current = false;
        return;
      }
    }
    setMessage(t(outcome.message));
    setBusy(false);
    scanned.current = false;
  }, [busy, paired, router]);

  // Opened from the Camera app or a link: ftbot://pair?…
  useEffect(() => {
    if (launchUrl && isPairingLink(launchUrl) && !scanned.current && !openedLinks.has(launchUrl)) {
      openedLinks.add(launchUrl);
      scanned.current = true;
      void pair(launchUrl);
    }
  }, [launchUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
      <Text style={[type.body, { color: theme.muted }]}>
        {t("On the computer, open FTbot and choose Pair a phone. Point this camera at the QR code it shows.")}
      </Text>

      <View style={[styles.camera, { backgroundColor: theme.surfaceRaised }]}>
        {permission?.granted ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={busy ? undefined : ({ data }) => {
              if (scanned.current || !isPairingLink(data)) return;
              scanned.current = true;
              void pair(data);
            }}
          />
        ) : (
          <View style={styles.cameraOff}>
            <Text style={[type.body, { color: theme.muted, textAlign: "center" }]}>
              {permission && !permission.canAskAgain ? t("Camera access is off. Turn it on in Settings, or paste the link below.") : t("FTbot needs the camera to read the QR code.")}
            </Text>
            {permission?.canAskAgain !== false ? (
              <Pressable onPress={() => void requestPermission()} style={[styles.button, { backgroundColor: theme.accent }]} accessibilityRole="button">
                <Text style={[type.headline, { color: theme.accentText }]}>{t("Allow camera")}</Text>
              </Pressable>
            ) : null}
          </View>
        )}
        {busy ? (
          <View style={[StyleSheet.absoluteFill, styles.busy]}>
            <ActivityIndicator color="#fff" size="large" />
            <Text style={[type.headline, { color: "#fff" }]}>{t("Pairing…")}</Text>
          </View>
        ) : null}
      </View>

      {message ? <Text style={[type.body, { color: theme.danger }]}>{message}</Text> : null}

      <Text style={[type.footnote, { color: theme.muted }]}>{t("Or paste the pairing link (it starts with ftbot://pair):")}</Text>
      <TextInput
        value={pasted}
        onChangeText={setPasted}
        placeholder="ftbot://pair?…"
        placeholderTextColor={theme.muted}
        autoCapitalize="none"
        autoCorrect={false}
        style={[type.body, styles.field, { color: theme.text, backgroundColor: theme.surface, borderColor: theme.border }]}
      />
      <Pressable
        disabled={busy || !isPairingLink(pasted)}
        onPress={() => void pair(pasted)}
        style={[styles.button, { backgroundColor: isPairingLink(pasted) && !busy ? theme.accent : theme.surfaceRaised }]}
        accessibilityRole="button"
      >
        <Text style={[type.headline, { color: isPairingLink(pasted) && !busy ? theme.accentText : theme.muted }]}>{t("Pair")}</Text>
      </Pressable>

      {pairing ? (
        <Pressable onPress={() => router.back()} style={styles.button} accessibilityRole="button">
          <Text style={[type.body, { color: theme.working }]}>{t("Keep the current pairing")}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  camera: { aspectRatio: 1, borderRadius: 24, overflow: "hidden" },
  cameraOff: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, padding: 24 },
  busy: { backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center", gap: 10 },
  field: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 22, minHeight: 44, paddingHorizontal: 16, paddingVertical: 10 },
  button: { minHeight: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
});
