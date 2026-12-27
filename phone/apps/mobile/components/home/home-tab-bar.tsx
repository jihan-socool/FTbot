import { useLingui } from "@lingui/react/macro";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { HOME_BAR_HEIGHT, useHomeBarLayout } from "../../lib/home/home-bar-layout";
import type { HomeTab } from "../../lib/home/home-tabs";
import { useHomePalette } from "../../lib/home/palette";
import { hapticSelection } from "../../lib/native/haptics";
import { GlassSurface } from "../native/glass-surface";
import { NativeSymbol } from "../native/native-symbol";
import { ThreadEdgeFade } from "../thread/thread-edge-fade";
import { PlanetMark } from "./planet-mark";

export function HomeTabBar({ active, onSelect }: { active: HomeTab; onSelect: (tab: HomeTab) => void }) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const { offset, space } = useHomeBarLayout();
  const { tokens } = palette;
  const tint = (tab: HomeTab) => (tab === active ? palette.accent : tokens.foreground);
  const symbol = (tab: HomeTab, ios: string, android: ComponentProps<typeof NativeSymbol>["android"]) => (
    <NativeSymbol ios={ios} android={android} size={21} color={tint(tab)} />
  );
  const tabs: Array<{ tab: HomeTab; label: string; icon: ReactNode }> = [
    { tab: "home", label: t`Home page`, icon: symbol("home", "house", "home-outline") },
    { tab: "content", label: t`Content`, icon: symbol("content", "movieclapper", "film-outline") },
    { tab: "customers", label: t`Customers`, icon: symbol("customers", "person.2", "people-outline") },
    { tab: "business", label: t`Business`, icon: symbol("business", "chart.line.uptrend.xyaxis", "stats-chart-outline") },
    { tab: "ai", label: t`AI`, icon: <PlanetMark size={27} color={active === "ai" ? "#1268E5" : palette.planetDisc} /> },
  ];
  return (
    <View pointerEvents="box-none" style={[styles.dock, { paddingBottom: offset }]}>
      <ThreadEdgeFade edge="bottom" style={{ height: space + 14 }} />
      <GlassSurface
        style={styles.bar}
        fallbackStyle={{ backgroundColor: tokens.glassFill, borderWidth: StyleSheet.hairlineWidth, borderColor: tokens.glassStroke }}
      >
        <View accessibilityRole="tablist" style={styles.tabs}>
          {tabs.map(({ tab, label, icon }) => {
            const selected = tab === active;
            return (
              <Pressable
                key={tab}
                testID={`home-tab-${tab}`}
                accessibilityRole="tab"
                accessibilityLabel={label}
                accessibilityState={{ selected }}
                onPress={() => {
                  if (selected) return;
                  hapticSelection();
                  onSelect(tab);
                }}
                style={({ pressed }) => [
                  styles.tab,
                  selected && { backgroundColor: palette.accentTint },
                  pressed && !selected && { opacity: 0.6 },
                ]}
              >
                <View style={styles.icon}>{icon}</View>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                  style={[styles.label, { color: tint(tab) }, selected && styles.selectedLabel]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </GlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 17, alignItems: "center" },
  bar: { width: "100%", maxWidth: 480, height: HOME_BAR_HEIGHT, borderRadius: HOME_BAR_HEIGHT / 2 },
  tabs: { flex: 1, flexDirection: "row", padding: 4 },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2, borderRadius: (HOME_BAR_HEIGHT - 8) / 2 },
  icon: { height: 27, justifyContent: "center" },
  label: { fontSize: 12, lineHeight: 15 },
  selectedLabel: { fontWeight: "600" },
});
