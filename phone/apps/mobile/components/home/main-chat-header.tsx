import { t } from "@lingui/core/macro";
import type { NativeStackNavigationOptions } from "expo-router";
import { Pressable } from "react-native";
import { setAssistantsOpen } from "../../lib/home/home-tabs";
import { iosAtLeast } from "../../lib/native/native-controls";
import type { BotProfileAction } from "../bots/bot-actions-menu";
import { BotProfileMenu, botActionsMenuItem } from "../bots/bot-actions-menu";
import { NativeSymbol } from "../native/native-symbol";

export function mainChatHeader(menu: readonly BotProfileAction[], color: string): NativeStackNavigationOptions {
  const label = t`My assistants`;
  const menuLabel = t`Chat actions`;
  const open = () => setAssistantsOpen(true);
  return {
    animation: "none",
    gestureEnabled: false,
    headerBackVisible: false,
    ...(iosAtLeast(26)
      ? {
          unstable_headerLeftItems: () => [botActionsMenuItem(menu, menuLabel)],
          unstable_headerRightItems: () => [
            {
              type: "button" as const,
              label,
              accessibilityLabel: label,
              icon: { type: "sfSymbol" as const, name: "sidebar.right" as const },
              onPress: open,
            },
          ],
        }
      : {}),
    headerLeft: () => <BotProfileMenu actions={menu} label={menuLabel} color={color} />,
    headerRight: () => (
      <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={12} onPress={open}>
        <NativeSymbol ios="sidebar.right" android="albums-outline" size={21} color={color} />
      </Pressable>
    ),
  };
}
