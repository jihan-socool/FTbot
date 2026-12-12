import { SymbolView } from "expo-symbols";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { type, useTheme } from "./theme.ts";

export function Section({ title, footer, children }: { title?: string; footer?: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={{ gap: 6 }}>
      {title ? <Text style={[styles.sectionTitle, styles.secondary, { color: theme.muted }]}>{title}</Text> : null}
      <View style={[styles.group, { backgroundColor: theme.surface }]}>{children}</View>
      {footer ? <Text style={[type.footnote, styles.sectionTitle, { color: theme.faint }]}>{footer}</Text> : null}
    </View>
  );
}

export function Row({ label, value, last, onPress, tint, accessory, disabled, lines = 1 }: {
  label: string;
  value?: string;
  last?: boolean;
  onPress?: () => void;
  tint?: string;
  accessory?: ReactNode;
  disabled?: boolean;
  lines?: number;
}) {
  const theme = useTheme();
  const body = (
    <>
      <Text style={[type.body, { color: tint ?? theme.text, flex: 1 }]} numberOfLines={1}>{label}</Text>
      {value ? <Text style={[type.body, { color: theme.muted, flexShrink: 1, textAlign: "right" }]} numberOfLines={lines}>{value}</Text> : null}
      {accessory}
      {onPress && !tint ? <SymbolView name="chevron.right" size={13} weight="semibold" tintColor={theme.faint} /> : null}
    </>
  );
  const style = [styles.row, { borderBottomColor: theme.border, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth }];
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}, ${value}` : label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [style, { opacity: disabled ? 0.4 : 1, backgroundColor: pressed ? theme.border : "transparent" }]}
    >
      {body}
    </Pressable>
  );
}

export const listStyles = StyleSheet.create({
  screen: { paddingTop: 8, paddingBottom: 40, gap: 22 },
  row: { minHeight: 44, paddingHorizontal: 16, paddingVertical: 11, flexDirection: "row", alignItems: "center", gap: 12 },
});

const styles = StyleSheet.create({
  sectionTitle: { paddingHorizontal: 32 },
  secondary: { fontSize: 15, lineHeight: 19 },
  group: { marginHorizontal: 16, borderRadius: 14, overflow: "hidden" },
  row: listStyles.row,
});
