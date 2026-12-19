import { useLingui } from "@lingui/react/macro";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Device from "expo-device";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { saveSessionToken } from "../../lib/api/session";
import { signOut } from "../../lib/auth/api-auth";
import { adoptPairing, currentComputer, loadComputer, pairComputer, takeRemovedNotice } from "../../lib/ftbot/computer";
import { FTBOT_SESSION_MARKER } from "../../lib/ftbot/paired-session";
import { useSideInsets } from "../../lib/layout/side-insets";
import { announceToScreenReader } from "../../lib/native/announce";
import { useMobileTokens } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";

const isPairingLink = (text: string) => /^ftbot(-dev|-next)?:\/\/pair\?/i.test(text.trim());

/** expo-router keeps handing back the link the app opened with; its one-time token is spent once used. */
const usedLinks = new Set<string>();

function linkFromParams(params: Record<string, string | string[] | undefined>): string | null {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") query.set(key, value);
  }
  return query.get("token") ? `ftbot://pair?${query.toString()}` : null;
}

export function PairComputerScreen({ sheet = false }: { sheet?: boolean }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const sideInsets = useSideInsets();
  const router = useRouter();
  const params = useLocalSearchParams();
  const [permission, requestPermission] = useCameraPermissions();
  const [paired, setPaired] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(takeRemovedNotice);
  const [pasted, setPasted] = useState("");
  const [pairAnother, setPairAnother] = useState(false);
  const scanned = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    void loadComputer().then(
      (computer) => setPaired(computer !== null),
      () => setPaired(false),
    );
  }, []);

  const pair = useCallback(
    async (link: string) => {
      if (busy) return;
      setBusy(true);
      setError(null);
      const outcome = await pairComputer(link, Device.deviceName ?? "iPhone");
      let message: string;
      if (!mounted.current) return;
      if (outcome.outcome === "ok") {
        try {
          await adoptPairing(outcome.pairing);
          await saveSessionToken(FTBOT_SESSION_MARKER);
          router.replace("/");
          return;
        } catch (cause) {
          const reason = cause instanceof Error ? cause.message : String(cause);
          message = t`Paired, but this iPhone could not keep the pairing: ${reason}`;
        }
      } else {
        message = outcome.message;
      }
      setError(message);
      announceToScreenReader(message);
      setBusy(false);
      scanned.current = false;
    },
    [busy, router, t],
  );

  const opened = linkFromParams(params);
  useEffect(() => {
    if (!opened || usedLinks.has(opened) || scanned.current) return;
    usedLinks.add(opened);
    scanned.current = true;
    const paired = currentComputer()?.pairing.name;
    if (!paired) {
      void pair(opened);
      return;
    }
    Alert.alert(
      t`Pair with another computer?`,
      t`This iPhone is paired with ${paired}. Pairing with the computer in this link replaces it.`,
      [
        {
          text: t`Cancel`,
          style: "cancel",
          onPress: () => {
            usedLinks.delete(opened);
            scanned.current = false;
            if (router.canGoBack()) router.back();
            else router.replace("/");
          },
        },
        { text: t`Pair`, onPress: () => void pair(opened) },
      ],
    );
  }, [opened, pair, router, t]);

  if (paired === null) return null;
  if (paired && !opened && !pairAnother) {
    const computer = currentComputer()?.pairing.name;
    if (!computer) return <Redirect href="/" />;
    const forget = () =>
      Alert.alert(t`Forget ${computer}?`, t`This iPhone stops reaching it until you scan its QR code again.`, [
        { text: t`Cancel`, style: "cancel" },
        {
          text: t`Forget`,
          style: "destructive",
          onPress: () =>
            void signOut()
              .then(() => router.replace("/"))
              .catch((error: unknown) => Alert.alert(error instanceof Error ? error.message : String(error))),
        },
      ]);
    return (
      <SafeAreaView edges={sheet ? ["bottom"] : undefined} style={{ flex: 1, backgroundColor: tokens.background }}>
        <ScrollView style={sideInsets} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
          {!sheet ? (
            <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
              {t`Paired computer`}
            </Text>
          ) : null}
          <Text style={[styles.body, { color: tokens.mutedForeground }]}>
            {t`This iPhone is paired with ${computer}.`}
          </Text>
          <NativeActionButton label={t`Pair with another computer`} onPress={() => setPairAnother(true)} />
          <NativeActionButton label={t`Forget this computer`} prominence="destructive" onPress={forget} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  const canPaste = isPairingLink(pasted) && !busy;

  return (
    <SafeAreaView
      edges={sheet ? ["bottom"] : undefined}
      style={{ flex: 1, backgroundColor: tokens.background }}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          style={sideInsets}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {!sheet ? (
            <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
              {t`Pair with computer`}
            </Text>
          ) : null}
          <Text style={[styles.body, { color: tokens.mutedForeground }]}>
            {t`On the computer, open FTbot, choose Settings → Phone & devices, and scan the QR code it shows.`}
          </Text>
          <View style={[styles.camera, { backgroundColor: tokens.muted }]}>
            {permission?.granted ? (
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                onBarcodeScanned={
                  busy
                    ? undefined
                    : ({ data }) => {
                        if (scanned.current || !isPairingLink(data)) return;
                        scanned.current = true;
                        void pair(data);
                      }
                }
              />
            ) : (
              <View style={styles.cameraOff}>
                <Text style={[styles.body, { color: tokens.mutedForeground, textAlign: "center" }]}>
                  {permission && !permission.canAskAgain
                    ? t`Camera access is off. Turn it on in Settings, or paste the pairing link below.`
                    : t`FTbot uses the camera to read the QR code.`}
                </Text>
                {permission?.canAskAgain !== false ? (
                  <NativeActionButton
                    label={t`Allow camera`}
                    onPress={() => void requestPermission()}
                  />
                ) : null}
              </View>
            )}
            {busy ? (
              <View style={[StyleSheet.absoluteFill, styles.busy]}>
                <ActivityIndicator color="#fff" size="large" />
                <Text style={styles.busyText}>{t`Pairing…`}</Text>
              </View>
            ) : null}
          </View>
          {error ? (
            <Text accessibilityRole="alert" style={[styles.body, { color: tokens.destructive }]}>
              {error}
            </Text>
          ) : null}
          <TextInput
            accessibilityLabel={t`Pairing link`}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect={false}
            editable={!busy}
            keyboardType="url"
            onChangeText={(value) => {
              setPasted(value);
              setError(null);
            }}
            onSubmitEditing={() => {
              if (canPaste) void pair(pasted);
            }}
            placeholder="ftbot://pair?…"
            placeholderTextColor={tokens.mutedForeground}
            returnKeyType="go"
            style={[styles.field, { backgroundColor: tokens.muted, color: tokens.foreground }]}
            value={pasted}
          />
          {pasted.trim() ? (
            <NativeActionButton
              disabled={!canPaste}
              label={t`Pair`}
              onPress={() => void pair(pasted)}
            />
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 24, paddingTop: 32, paddingBottom: 24, gap: 16 },
  title: { fontSize: 28, fontWeight: "700" },
  body: { fontSize: 15, lineHeight: 21 },
  camera: { aspectRatio: 1, borderRadius: 20, overflow: "hidden" },
  cameraOff: { flex: 1, alignItems: "center", justifyContent: "center", gap: 16, padding: 24 },
  busy: { backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center", gap: 10 },
  busyText: { color: "#fff", fontSize: 17, fontWeight: "600" },
  field: { borderRadius: 13, padding: 16, fontSize: 16 },
});
