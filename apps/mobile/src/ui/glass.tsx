import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "./theme.ts";

const liquidGlass = isLiquidGlassAvailable();

/** A floating bar's background: the system's Liquid Glass where iOS has it, a solid pill before. */
export function GlassPill({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const theme = useTheme();
  return liquidGlass ? (
    <GlassView isInteractive colorScheme={theme.dark ? "dark" : "light"} style={style}>{children}</GlassView>
  ) : (
    <View style={[style, { backgroundColor: theme.surface, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth }]}>{children}</View>
  );
}
