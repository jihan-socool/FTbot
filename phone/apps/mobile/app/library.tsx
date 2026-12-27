import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Thumbnail } from "../components/home/content-library";
import { EDGE, PillButton } from "../components/home/kit";
import { Sky } from "../components/home/sky";
import { NativeSymbol } from "../components/native/native-symbol";
import { useHandOver, usePermittedMedia } from "../lib/home/hand-over";
import { useHomePalette } from "../lib/home/palette";
import { useContentBottomInset } from "../lib/layout/content-bottom-inset";
import { useTopBarInset } from "../lib/layout/floating-header";

const COLUMNS = 3;
const GAP = 5;

export default function Library() {
  const { t } = useLingui();
  const palette = useHomePalette();
  const top = useTopBarInset();
  const bottom = useContentBottomInset();
  const files = usePermittedMedia();
  const handOver = useHandOver();
  const [picked, setPicked] = useState<readonly string[]>([]);
  const size = (Math.min(useWindowDimensions().width, 560) - EDGE * 2 - GAP * (COLUMNS - 1)) / COLUMNS;
  const chosen = picked.flatMap((key) => files.find(({ item }) => item.key === key) ?? []);
  const count = files.length;
  const toggle = (key: string) =>
    setPicked((now) => (now.includes(key) ? now.filter((one) => one !== key) : [...now, key]));

  return (
    <View style={[styles.fill, { backgroundColor: palette.tokens.background }]}>
      <Sky />
      <FlatList
        data={files}
        extraData={picked}
        numColumns={COLUMNS}
        keyExtractor={({ item }) => item.key}
        initialNumToRender={15}
        windowSize={3}
        showsVerticalScrollIndicator={false}
        columnWrapperStyle={{ gap: GAP, marginBottom: GAP }}
        contentContainerStyle={{ paddingTop: top + 14, paddingBottom: bottom + 110, width: size * COLUMNS + GAP * (COLUMNS - 1), alignSelf: "center" }}
        ListHeaderComponent={
          <View style={styles.head}>
            <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>{t`From conversations`}</Text>
            <Text style={[styles.count, { color: palette.muted }]}>{t`Files: ${count}`}</Text>
          </View>
        }
        ListEmptyComponent={<Text style={[styles.empty, { color: palette.muted }]}>{t`No pictures or videos in the conversations loaded so far. Open a conversation to load more of it.`}</Text>}
        renderItem={({ item: { item, source } }) => {
          const place = picked.indexOf(item.key) + 1;
          return (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={`${item.name}, ${source}`}
              accessibilityState={{ checked: place > 0 }}
              onPress={() => toggle(item.key)}
              style={[styles.cell, { width: size, height: size * 1.05, backgroundColor: palette.accentTint }]}
            >
              {item.kind === "image" ? (
                <Thumbnail item={item} />
              ) : (
                <>
                  <NativeSymbol ios="play.fill" android="play" size={20} color={palette.accent} />
                  <Text numberOfLines={2} style={[styles.name, { color: palette.text }]}>{item.name}</Text>
                </>
              )}
              {place ? <View style={styles.shade} /> : null}
              <View style={[styles.pick, place > 0 && { backgroundColor: palette.accent, borderColor: "#FFFFFF" }]}>
                {place ? <Text allowFontScaling={false} style={styles.place}>{place}</Text> : null}
              </View>
            </Pressable>
          );
        }}
      />
      {chosen.length ? (
        <View style={[styles.bar, { bottom: Math.max(bottom, 14), backgroundColor: palette.raised, borderColor: palette.line }]}>
          <Text style={[styles.chosen, { color: palette.text }]}>{t`Selected: ${chosen.length}`}</Text>
          <PillButton ink label={t`Hand to FTbot`} trailing={{ ios: "arrow.right", android: "arrow-forward" }} onPress={() => handOver(chosen)} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 },
  title: { fontSize: 21, lineHeight: 27, fontWeight: "700" },
  count: { fontSize: 14, lineHeight: 19 },
  cell: { borderRadius: 10, borderCurve: "continuous", overflow: "hidden", alignItems: "center", justifyContent: "center" },
  name: { fontSize: 11, lineHeight: 14, textAlign: "center", paddingHorizontal: 8, marginTop: 6 },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0, 0, 0, 0.18)" },
  pick: { position: "absolute", top: 7, end: 7, width: 23, height: 23, borderRadius: 12, borderWidth: 1.5, borderColor: "#FFFFFF", backgroundColor: "rgba(0, 0, 0, 0.18)", alignItems: "center", justifyContent: "center" },
  place: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  bar: { position: "absolute", left: 17, right: 17, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, borderRadius: 30, borderWidth: StyleSheet.hairlineWidth, paddingStart: 20, paddingEnd: 8, paddingVertical: 8, shadowColor: "#1C3A60", shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } },
  chosen: { flexShrink: 1, fontSize: 16, lineHeight: 21, fontWeight: "600" },
  empty: { fontSize: 15, lineHeight: 22, textAlign: "center", paddingVertical: 48, paddingHorizontal: 16 },
});
