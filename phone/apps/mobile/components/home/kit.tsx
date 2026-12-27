import type { ComponentProps, ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { initials } from "../../lib/home/business";
import { personColors, useHomePalette } from "../../lib/home/palette";
import { NativeSymbol } from "../native/native-symbol";
import { Orb } from "./sky";

export const EDGE = 21;

type Icon = { ios: string; android: ComponentProps<typeof NativeSymbol>["android"] };

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const palette = useHomePalette();
  return (
    <View style={[styles.card, { backgroundColor: palette.glass, borderColor: palette.glassEdge }, style]}>{children}</View>
  );
}

export function CircleButton({
  icon,
  label,
  onPress,
  dot = false,
  ink = false,
}: {
  icon: Icon;
  label: string;
  onPress: () => void;
  dot?: boolean;
  ink?: boolean;
}) {
  const palette = useHomePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.circle,
        { backgroundColor: ink ? palette.ink : palette.glass, borderColor: ink ? palette.ink : palette.glassEdge },
        pressed && styles.pressed,
      ]}
    >
      <NativeSymbol {...icon} size={19} color={ink ? palette.onInk : palette.text} />
      {dot ? <View style={[styles.dot, { backgroundColor: palette.tokens.unread, borderColor: palette.raised }]} /> : null}
    </Pressable>
  );
}

export function PillButton({
  icon,
  label,
  onPress,
  ink = false,
  trailing,
}: {
  icon?: Icon;
  label: string;
  onPress: () => void;
  ink?: boolean;
  trailing?: Icon;
}) {
  const palette = useHomePalette();
  const color = ink ? palette.onInk : palette.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={3}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pill,
        { backgroundColor: ink ? palette.ink : palette.glass, borderColor: ink ? palette.ink : palette.glassEdge },
        pressed && styles.pressed,
      ]}
    >
      {icon ? <NativeSymbol {...icon} size={16} color={color} /> : null}
      <Text numberOfLines={1} style={[styles.pillText, { color }]}>
        {label}
      </Text>
      {trailing ? <NativeSymbol {...trailing} size={11} color={color} /> : null}
    </Pressable>
  );
}

export function ActionButton({ label, onPress, ink = true, icon }: { label: string; onPress: () => void; ink?: boolean; icon?: Icon }) {
  const palette = useHomePalette();
  const color = ink ? palette.onInk : palette.text;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.action, { backgroundColor: ink ? palette.ink : palette.soft }, pressed && styles.pressed]}
    >
      {icon ? <NativeSymbol {...icon} size={17} color={color} /> : null}
      <Text style={[styles.actionText, { color }]}>{label}</Text>
    </Pressable>
  );
}

export type TagTone = "blue" | "warm" | "green" | "quiet";

export function Tag({ label, tone = "blue" }: { label: string; tone?: TagTone }) {
  const palette = useHomePalette();
  const [color, backgroundColor] = {
    blue: [palette.accent, palette.accentTint],
    warm: [palette.waiting, palette.waitingTint],
    green: [palette.positive, palette.positiveTint],
    quiet: [palette.muted, palette.soft],
  }[tone];
  return (
    <View style={[styles.tag, { backgroundColor }]}>
      <Text numberOfLines={1} style={[styles.tagText, { color }]}>
        {label}
      </Text>
    </View>
  );
}

export function PageTitle({ children, trailing }: { children: string; trailing?: ReactNode }) {
  const { text } = useHomePalette();
  return (
    <View style={styles.titleRow}>
      <Text accessibilityRole="header" style={[styles.title, { color: text }]}>
        {children}
      </Text>
      {trailing}
    </View>
  );
}

export function GroupHead({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const palette = useHomePalette();
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" style={[styles.groupTitle, { color: palette.text }]}>
        {title}
      </Text>
      {action && onAction ? <TextLink label={action} spoken={`${title}, ${action}`} onPress={onAction} /> : null}
    </View>
  );
}

export function TextLink({ label, spoken, onPress, accent = false }: { label: string; spoken?: string; onPress: () => void; accent?: boolean }) {
  const palette = useHomePalette();
  const color = accent ? palette.accent : palette.muted;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={spoken ?? label} hitSlop={12} onPress={onPress} style={styles.link}>
      <Text style={[styles.linkText, { color }]}>{label}</Text>
      <NativeSymbol ios="chevron.right" android="chevron-forward" size={11} color={color} />
    </Pressable>
  );
}

export function LineRow({
  icon,
  lead,
  title,
  detail,
  trailing,
  onPress,
  first = false,
}: {
  icon?: Icon;
  lead?: ReactNode;
  title: string;
  detail?: string | null;
  trailing?: ReactNode;
  onPress?: () => void;
  first?: boolean;
}) {
  const palette = useHomePalette();
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessible
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.line, !first && [styles.lineTop, { borderColor: palette.line }], pressed && styles.pressed]}
    >
      {lead ??
        (icon ? (
          <View style={[styles.symbol, { backgroundColor: palette.soft }]}>
            <NativeSymbol {...icon} size={18} color={palette.text} />
          </View>
        ) : null)}
      <View style={styles.fill}>
        <Text numberOfLines={2} style={[styles.lineTitle, { color: palette.text }]}>
          {title}
        </Text>
        {detail ? (
          <Text numberOfLines={2} style={[styles.lineDetail, { color: palette.muted }]}>
            {detail}
          </Text>
        ) : null}
      </View>
      {trailing}
      {onPress ? <NativeSymbol ios="chevron.right" android="chevron-forward" size={12} color={palette.muted} /> : null}
    </Pressable>
  );
}

export function Metrics({ figures, large = false }: { figures: ReadonlyArray<{ label: string; value: string }>; large?: boolean }) {
  const palette = useHomePalette();
  return (
    <View style={styles.metrics}>
      {figures.map((figure, index) => (
        <View
          key={figure.label}
          accessible
          accessibilityLabel={`${figure.label}, ${figure.value}`}
          style={[styles.metric, index > 0 && [styles.metricNext, { borderColor: palette.line }]]}
        >
          <Text numberOfLines={1} style={[styles.metricLabel, { color: palette.muted }]}>
            {figure.label}
          </Text>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[styles.metricValue, large && styles.metricLarge, { color: palette.text }]}>
            {figure.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function Segments<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  const palette = useHomePalette();
  return (
    <View accessibilityLabel={label} style={[styles.segments, { backgroundColor: palette.track }]}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => onChange(option.value)}
            style={[styles.segment, selected && [styles.segmentOn, { backgroundColor: palette.raised }]]}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[styles.segmentText, { color: selected ? palette.text : palette.muted }]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function AdviceNote({ title, detail, onPress }: { title: string; detail?: string; onPress: () => void }) {
  const palette = useHomePalette();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.note, { backgroundColor: palette.adviceFrom }, pressed && styles.pressed]}
    >
      <View style={styles.noteHead}>
        <Orb size={23} />
        <Text style={[styles.noteTitle, { color: palette.text }]}>{title}</Text>
        <NativeSymbol ios="chevron.right" android="chevron-forward" size={12} color={palette.text} />
      </View>
      {detail ? <Text style={[styles.noteDetail, { color: palette.muted }]}>{detail}</Text> : null}
    </Pressable>
  );
}

export function PersonMark({ id, name, size = 46 }: { id: string; name: string; size?: number }) {
  const colors = personColors(id);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.fill, alignItems: "center", justifyContent: "center" }}>
      <Text allowFontScaling={false} style={{ color: colors.ink, fontSize: size * 0.36, fontWeight: "600" }}>
        {initials(name)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.6 },
  card: {
    borderRadius: 24,
    borderCurve: "continuous",
    borderWidth: 1,
    padding: 18,
    shadowColor: "#1C3A60",
    shadowOpacity: 0.07,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  circle: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  dot: { position: "absolute", top: 9, end: 10, width: 9, height: 9, borderRadius: 5, borderWidth: 1.5 },
  pill: { minHeight: 40, flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 7, borderRadius: 20, borderWidth: 1, paddingHorizontal: 15 },
  pillText: { flexShrink: 1, fontSize: 14, lineHeight: 19, fontWeight: "600" },
  action: { flex: 1, minHeight: 50, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, borderRadius: 25, paddingHorizontal: 16 },
  actionText: { fontSize: 16, lineHeight: 21, fontWeight: "600" },
  tag: { borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4 },
  tagText: { fontSize: 12, lineHeight: 15, fontWeight: "600" },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 14, marginBottom: 14 },
  title: { flexShrink: 1, fontSize: 30, lineHeight: 38, fontWeight: "700", letterSpacing: -0.8 },
  group: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 22, marginBottom: 6 },
  groupTitle: { flexShrink: 1, fontSize: 21, lineHeight: 27, fontWeight: "700", letterSpacing: -0.4 },
  link: { flexDirection: "row", alignItems: "center", gap: 5 },
  linkText: { fontSize: 14, lineHeight: 19, fontWeight: "500" },
  line: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 9 },
  lineTop: { borderTopWidth: StyleSheet.hairlineWidth },
  lineTitle: { fontSize: 16, lineHeight: 21, fontWeight: "500" },
  lineDetail: { fontSize: 13, lineHeight: 18, marginTop: 3 },
  symbol: { width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  metrics: { flexDirection: "row" },
  metric: { flex: 1, minWidth: 0 },
  metricNext: { borderStartWidth: StyleSheet.hairlineWidth, paddingStart: 15 },
  metricLabel: { fontSize: 12, lineHeight: 17 },
  metricValue: { fontSize: 20, lineHeight: 26, fontWeight: "600", letterSpacing: -0.4, marginTop: 4 },
  metricLarge: { fontSize: 22, lineHeight: 28 },
  segments: { flexDirection: "row", borderRadius: 22, padding: 4, gap: 4 },
  segment: { flex: 1, minHeight: 36, alignItems: "center", justifyContent: "center", borderRadius: 18, paddingHorizontal: 4 },
  segmentOn: { shadowColor: "#1D3552", shadowOpacity: 0.08, shadowRadius: 5, shadowOffset: { width: 0, height: 2 } },
  segmentText: { fontSize: 14, lineHeight: 19, fontWeight: "600" },
  note: { borderRadius: 20, borderCurve: "continuous", paddingHorizontal: 16, paddingVertical: 14, marginTop: 14 },
  noteHead: { flexDirection: "row", alignItems: "center", gap: 9 },
  noteTitle: { flex: 1, fontSize: 16, lineHeight: 21, fontWeight: "600" },
  noteDetail: { fontSize: 14, lineHeight: 20, marginTop: 7 },
});
