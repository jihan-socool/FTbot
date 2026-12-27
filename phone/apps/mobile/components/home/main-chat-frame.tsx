import { useIsFocused, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { currentComputer } from "../../lib/ftbot/computer";
import { computerKey } from "../../lib/ftbot/pairing-store";
import { useHomeBarLayout } from "../../lib/home/home-bar-layout";
import type { HomeTab } from "../../lib/home/home-tabs";
import { setAssistantsOpen, setHomeTab, useAssistantsOpen } from "../../lib/home/home-tabs";
import { BottomBarInsetContext } from "../../lib/layout/bottom-bar-inset";
import { AssistantsDrawer } from "./assistants-drawer";
import { HomeTabBar } from "./home-tab-bar";

export function MainChatFrame({ asTab, children }: { asTab: boolean; children: ReactNode }) {
  const { space } = useHomeBarLayout();
  return (
    <View style={styles.fill}>
      <BottomBarInsetContext.Provider value={asTab ? space : 0}>{children}</BottomBarInsetContext.Provider>
      {asTab ? <MainChatChrome /> : null}
    </View>
  );
}

function MainChatChrome() {
  const router = useRouter();
  const focused = useIsFocused();
  const open = useAssistantsOpen();
  useEffect(() => () => setAssistantsOpen(false), []);
  const { progress } = useReanimatedKeyboardAnimation();
  // The iOS 26 keyboard is translucent, so a bar left behind it shows through.
  const behindKeyboard = useAnimatedStyle(() => ({ opacity: 1 - progress.value }));
  const leave = (tab: HomeTab) => {
    const pairing = currentComputer()?.pairing;
    if (pairing) setHomeTab(computerKey(pairing), tab);
    router.dismissTo("/");
  };
  return (
    <>
      <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, behindKeyboard]}>
        <HomeTabBar active="ai" onSelect={leave} />
      </Animated.View>
      <AssistantsDrawer
        open={open && focused}
        onClose={() => setAssistantsOpen(false)}
        onShowChats={() => router.push("/chats")}
      />
    </>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
