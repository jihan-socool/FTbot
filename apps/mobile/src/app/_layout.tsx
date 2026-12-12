import "../lib/polyfills.ts";

import * as LocalAuthentication from "expo-local-authentication";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { loadLockEnabled } from "../lib/pairing-store.ts";
import { logSocketFrames, nativeLog } from "../../modules/ftbot-socket/index.ts";
import { FtbotProvider, useFtbot } from "../state/ftbot.tsx";
import { Covered } from "../ui/lock.ts";
import { type, useTheme } from "../ui/theme.ts";
import { t } from "../ui/i18n.ts";

export const unstable_settings = { anchor: "index" };

// A Release build's console goes nowhere; send it, and anything uncaught, to the system log.
for (const level of ["log", "warn", "error"] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    original(...args);
    nativeLog(`${level}: ${args.map((arg) => (arg instanceof Error ? `${arg.name}: ${arg.message}\n${arg.stack ?? ""}` : typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")}`);
  };
}
const errorUtils = (globalThis as unknown as { ErrorUtils?: { getGlobalHandler(): (error: Error, fatal?: boolean) => void; setGlobalHandler(handler: (error: Error, fatal?: boolean) => void): void } }).ErrorUtils;
if (errorUtils) {
  const previous = errorUtils.getGlobalHandler();
  errorUtils.setGlobalHandler((error, fatal) => {
    nativeLog(`uncaught${fatal ? " (fatal)" : ""}: ${error?.name}: ${error?.message}\n${error?.stack ?? ""}`);
    previous(error, fatal);
  });
}
logSocketFrames(__DEV__ || process.env.EXPO_PUBLIC_FTBOT_DEBUG === "1");

/** Sends an unpaired phone to pairing, and a paired one away from it (unless it is pairing again on purpose). */
function PairingGate() {
  const { pairing } = useFtbot();
  const segments = useSegments();
  const router = useRouter();
  useEffect(() => {
    if (pairing === undefined) return;
    const onPair = segments[0] === "pair";
    if (!pairing && !onPair) router.replace("/pair");
  }, [pairing, segments, router]);
  return null;
}

/** Face ID before anything shows, when the person turned it on: at launch and after the app was in the background. */
function LockGate({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const [locked, setLocked] = useState<boolean | null>(null);
  const [shielded, setShielded] = useState(false);
  const background = useRef(false);
  const enabled = useRef(false);
  const authenticating = useRef(false);

  const unlock = useCallback(async () => {
    authenticating.current = true;
    try {
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: t("Unlock FTbot"), cancelLabel: t("Cancel") });
      if (result.success) setLocked(false);
    } finally {
      authenticating.current = false;
    }
  }, []);

  useEffect(() => {
    loadLockEnabled().then((on) => {
      enabled.current = on;
      setLocked(on);
      if (on) void unlock();
    }, () => setLocked(false));
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "inactive" && !authenticating.current && enabled.current) setShielded(true);
      if (state === "background") {
        background.current = true;
        if (enabled.current) setLocked(true);
      }
      if (state === "active") setShielded(false);
      if (state === "active" && background.current) {
        background.current = false;
        void loadLockEnabled().then((on) => {
          enabled.current = on;
          if (!on) return setLocked(false);
          setLocked(true);
          void unlock();
        });
      }
    });
    return () => sub.remove();
  }, [unlock]);

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }} accessibilityElementsHidden={locked !== false || shielded} importantForAccessibility={locked !== false || shielded ? "no-hide-descendants" : "auto"}>
        <Covered.Provider value={locked !== false || shielded}>{children}</Covered.Provider>
      </View>
      {locked !== false || shielded ? (
        <View style={{ position: "absolute", inset: 0, backgroundColor: theme.background, alignItems: "center", justifyContent: "center", gap: 16 }}>
          {locked ? (
            <>
              <Text style={[type.title, { color: theme.text }]}>{t("FTbot is locked")}</Text>
              <Pressable accessibilityRole="button" onPress={() => void unlock()} style={{ backgroundColor: theme.accent, borderRadius: 12, paddingHorizontal: 22, minHeight: 44, justifyContent: "center" }}>
                <Text style={[type.headline, { color: theme.accentText }]}>{t("Unlock with Face ID")}</Text>
              </Pressable>
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export default function RootLayout() {
  const theme = useTheme();
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider>
      <FtbotProvider>
        <StatusBar style={theme.dark ? "light" : "dark"} />
        <LockGate>
          <PairingGate />
          <Stack screenOptions={{ contentStyle: { backgroundColor: theme.background }, headerTintColor: theme.text, headerTitleStyle: { color: theme.text }, headerStyle: { backgroundColor: theme.background } }}>
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="inbox" options={{ title: t("Needs you"), headerBackTitle: t("Bots"), headerShadowVisible: false, headerStyle: { backgroundColor: theme.background } }} />
        <Stack.Screen name="routines" options={{ title: t("Routines"), headerBackTitle: t("Back"), headerShadowVisible: false, headerStyle: { backgroundColor: theme.background } }} />
            <Stack.Screen name="routine/[routineId]" options={{ title: "", headerBackTitle: t("Routines"), headerShadowVisible: false, headerStyle: { backgroundColor: theme.background } }} />
        <Stack.Screen name="settings" options={{ title: t("Settings"), headerBackTitle: t("Bots"), headerShadowVisible: false, headerStyle: { backgroundColor: theme.background } }} />
            <Stack.Screen name="connection" options={{ title: t("Connection"), headerBackTitle: t("Settings"), headerShadowVisible: false, headerStyle: { backgroundColor: theme.background } }} />
            <Stack.Screen name="chat/[botId]" options={{ title: "", headerBackTitle: t("Bots") }} />
            <Stack.Screen name="bot/[botId]/index" options={{ title: t("Bot settings"), headerBackTitle: t("Chat"), headerShadowVisible: false, headerStyle: { backgroundColor: theme.background } }} />
            <Stack.Screen name="bot/[botId]/text" options={{ title: "", headerBackTitle: t("Back"), headerShadowVisible: false, headerStyle: { backgroundColor: theme.background } }} />
            <Stack.Screen name="group/[groupId]" options={{ title: "", headerBackTitle: t("Chats"), headerShadowVisible: false, headerStyle: { backgroundColor: theme.background } }} />
            <Stack.Screen name="group/new" options={{ title: t("New channel"), presentation: "modal" }} />
            <Stack.Screen name="browser/[botId]" options={{ title: t("Browser"), headerBackTitle: t("Chat"), headerShadowVisible: false, headerStyle: { backgroundColor: theme.background } }} />
            <Stack.Screen name="search" options={{ title: t("Search messages"), headerBackTitle: t("Back"), headerShadowVisible: false, headerStyle: { backgroundColor: theme.background } }} />
            <Stack.Screen name="bot/[botId]/skills" options={{ title: t("Skills"), headerBackTitle: t("Back"), headerShadowVisible: false, headerStyle: { backgroundColor: theme.background } }} />
            <Stack.Screen name="bot/[botId]/sites" options={{ title: t("Signed-in sites"), headerBackTitle: t("Back"), headerShadowVisible: false, headerStyle: { backgroundColor: theme.background } }} />
            <Stack.Screen name="pair" options={{ title: t("Pair with your computer"), presentation: "modal" }} />
            <Stack.Screen name="model" options={{ title: t("Model"), presentation: "modal" }} />
          </Stack>
        </LockGate>
      </FtbotProvider>
    </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
