import { useLingui } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";
import type { ScrollViewInstance } from "react-native";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useHomePalette } from "../../lib/home/palette";
import { useAppActive } from "../../lib/platform/app-foreground";
import { NativeSymbol } from "../native/native-symbol";

const TURN_MS = 6_000;

export type Metric = { key: string; label: string; value: string; detail: string; onPress: () => void };

export function MetricCarousel({
  metrics,
  summary,
  active,
}: {
  metrics: readonly Metric[];
  summary: ReadonlyArray<{ label: string; value: string }>;
  active: boolean;
}) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const { tokens } = palette;
  const reduced = useReducedMotion();
  const appActive = useAppActive();
  const scroller = useRef<ScrollViewInstance>(null);
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(0);
  const [paused, setPaused] = useState(false);
  const turning = active && appActive && !reduced && !paused && width > 0;

  const show = (next: number) => {
    setPage(next);
    scroller.current?.scrollTo({ x: next * width, animated: !reduced });
  };
  useEffect(() => {
    if (!turning) return;
    const timer = setTimeout(() => show((page + 1) % metrics.length), TURN_MS);
    return () => clearTimeout(timer);
  }, [turning, page, metrics.length, width]);

  return (
    <View>
      <View style={[styles.card, { backgroundColor: palette.raised, borderColor: tokens.border }]}>
        <ScrollView
          ref={scroller}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          onScrollBeginDrag={() => setPaused(true)}
          onMomentumScrollEnd={(event) => {
            if (width) setPage(Math.round(event.nativeEvent.contentOffset.x / width));
          }}
        >
          {metrics.map((metric, index) => (
            <Pressable
              key={metric.key}
              accessibilityRole="button"
              accessibilityLabel={`${metric.label}, ${metric.value}, ${metric.detail}`}
              accessibilityElementsHidden={index !== page}
              onPress={() => {
                setPaused(true);
                metric.onPress();
              }}
              style={[styles.page, { width }]}
            >
              <View style={styles.pageHead}>
                <Text style={[styles.label, { color: tokens.mutedForeground }]}>{metric.label}</Text>
                <NativeSymbol ios="arrow.up.right" android="arrow-up-outline" size={14} color={tokens.mutedForeground} />
              </View>
              <Text style={[styles.value, { color: tokens.foreground }]}>{metric.value}</Text>
              <Text numberOfLines={1} style={[styles.detail, { color: tokens.mutedForeground }]}>
                {metric.detail}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
        <View style={[styles.summary, { borderColor: tokens.border }]}>
          {summary.map((item, index) => (
            <View
              key={item.label}
              accessible
              accessibilityLabel={`${item.label}, ${item.value}`}
              style={[styles.figure, index > 0 && [styles.divided, { borderColor: tokens.border }]]}
            >
              <Text numberOfLines={1} style={[styles.figureLabel, { color: tokens.mutedForeground }]}>
                {item.label}
              </Text>
              <Text style={[styles.figureValue, { color: tokens.foreground }]}>{item.value}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={styles.pager}>
        {metrics.map((metric, index) => (
          <Pressable
            key={metric.key}
            accessibilityRole="button"
            accessibilityLabel={metric.label}
            accessibilityState={{ selected: index === page }}
            hitSlop={{ top: 10, bottom: 10 }}
            onPress={() => {
              setPaused(true);
              show(index);
            }}
            style={styles.dotTarget}
          >
            <View
              style={[
                styles.dot,
                { backgroundColor: index === page ? palette.accent : tokens.faintForeground },
                index === page && styles.dotOn,
              ]}
            />
          </Pressable>
        ))}
        {reduced ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={paused ? t`Resume rotation` : t`Pause rotation`}
            hitSlop={8}
            onPress={() => setPaused((now) => !now)}
            style={styles.pause}
          >
            <NativeSymbol
              ios={paused ? "play.fill" : "pause.fill"}
              android={paused ? "play" : "pause"}
              size={12}
              color={tokens.mutedForeground}
            />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 24,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    shadowColor: "#2C4668",
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 5 },
  },
  page: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 14 },
  pageHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  label: { flexShrink: 1, fontSize: 14, lineHeight: 19, fontWeight: "600" },
  value: { fontSize: 38, lineHeight: 46, fontWeight: "700", letterSpacing: -1, marginTop: 4 },
  detail: { fontSize: 14, lineHeight: 19, marginTop: 2 },
  summary: { flexDirection: "row", marginHorizontal: 18, paddingVertical: 13, borderTopWidth: StyleSheet.hairlineWidth },
  figure: { flex: 1, gap: 4 },
  divided: { paddingStart: 14, borderStartWidth: StyleSheet.hairlineWidth },
  figureLabel: { fontSize: 12, lineHeight: 16 },
  figureValue: { fontSize: 20, lineHeight: 25, fontWeight: "600" },
  pager: { height: 30, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  dotTarget: { width: 26, height: 24, alignItems: "center", justifyContent: "center" },
  dot: { width: 5, height: 5, borderRadius: 3 },
  dotOn: { width: 14 },
  pause: { position: "absolute", end: 0, width: 36, height: 30, alignItems: "center", justifyContent: "center" },
});
