import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFavorites } from "../../lib/ftbot/favorites";
import type { MediaFilter, SharedMedia } from "../../lib/ftbot/shared-media";
import { filterMedia, useSharedMedia } from "../../lib/ftbot/shared-media";
import { mediaSource } from "../../lib/home/media-source";
import { useHomePalette } from "../../lib/home/palette";
import { useDateLocale } from "../../lib/i18n/i18n";
import { formatThreadTime } from "../../lib/inbox/inbox";
import { useImagePreview } from "../media/use-image-preview";
import { NativeSymbol } from "../native/native-symbol";
import { ListSearchInput } from "../ui/list-search-input";
import { LoadFailure } from "../ui/load-failure";
import { LoadingIndicator } from "../ui/loading-indicator";
import type { HomeRoster } from "./paired-home";

const EDGE = 19;
const GAP = 12;

export function ContentLibrary({
  computer,
  roster,
  bottomSpace,
}: {
  computer: string;
  roster: HomeRoster;
  bottomSpace: number;
}) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const { tokens } = palette;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const media = useSharedMedia();
  const favorites = useFavorites(computer);
  const [filter, setFilter] = useState<MediaFilter>("all");
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const { bots, groups } = roster;
  const permitted = useMemo(
    () =>
      media.flatMap((item) => {
        const source = mediaSource(item, bots, groups);
        return source === null ? [] : [{ item, source }];
      }),
    [media, bots, groups],
  );
  const shown = useMemo(() => {
    const kept = new Set(filterMedia(permitted.map(({ item }) => item), { filter, query, favorites }).map((item) => item.key));
    return permitted.filter(({ item }) => kept.has(item.key));
  }, [permitted, filter, query, favorites]);
  const filters: Array<{ value: MediaFilter; label: string }> = [
    { value: "all", label: t`All` },
    { value: "video", label: t`Videos` },
    { value: "image", label: t`Pictures` },
    { value: "favorite", label: t`Favorites` },
  ];
  const toggleSearch = () => {
    setSearching((now) => !now);
    setQuery("");
  };

  return (
    <FlatList
      data={shown}
      numColumns={2}
      keyExtractor={({ item }) => item.key}
      initialNumToRender={6}
      windowSize={3}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      columnWrapperStyle={styles.columns}
      contentContainerStyle={{ paddingTop: insets.top + 10, paddingBottom: bottomSpace + 28 }}
      refreshControl={
        <RefreshControl refreshing={roster.refreshing} onRefresh={() => void roster.refresh()} tintColor={tokens.mutedForeground} />
      }
      ListHeaderComponent={
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
              {t`Content`}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={searching ? t`Close search` : t`Search files`}
              onPress={toggleSearch}
              style={[styles.search, { backgroundColor: palette.soft }]}
            >
              <NativeSymbol ios={searching ? "xmark" : "magnifyingglass"} android={searching ? "close" : "search"} size={17} color={tokens.foreground} />
            </Pressable>
          </View>
          <Text style={[styles.scope, { color: tokens.mutedForeground }]}>
            {t`Files from conversations this iPhone has loaded, not everything on the computer.`}
          </Text>
          {searching ? <ListSearchInput query={query} setQuery={setQuery} placeholder={t`File name`} style={styles.searchInput} /> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
            {filters.map(({ value, label }) => {
              const selected = value === filter;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  hitSlop={{ top: 5, bottom: 5 }}
                  onPress={() => setFilter(value)}
                  style={[styles.filter, { backgroundColor: selected ? tokens.primary : palette.soft }]}
                >
                  <Text style={[styles.filterLabel, { color: selected ? tokens.primaryForeground : tokens.foreground }]}>{label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      }
      ListEmptyComponent={
        roster.failure && !permitted.length ? (
          <LoadFailure centered message={roster.failure} onRetry={() => void roster.refresh()} style={styles.empty} />
        ) : roster.readAt === null ? (
          <LoadingIndicator />
        ) : (
          <Text style={[styles.empty, { color: tokens.mutedForeground }]}>
            {filter === "favorite" && !query
              ? t`No favorites among the files loaded so far.`
              : permitted.length
                ? t`No files match.`
                : t`No pictures or videos in the conversations loaded so far. Open a conversation to load more of it.`}
          </Text>
        )
      }
      renderItem={({ item: { item, source } }) => (
        <MediaTile
          item={item}
          source={source}
          favorite={favorites.has(item.key)}
          onOpen={() => router.push({ pathname: "/material", params: { key: item.key } })}
        />
      )}
    />
  );
}

function MediaTile({
  item,
  source,
  favorite,
  onOpen,
}: {
  item: SharedMedia;
  source: string;
  favorite: boolean;
  onOpen: () => void;
}) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const { tokens } = palette;
  const locale = useDateLocale();
  const width = (useWindowDimensions().width - EDGE * 2 - GAP) / 2;
  const time = formatThreadTime(new Date(item.at).toISOString(), new Date(), locale);
  const kind = item.kind === "video" ? t`Video` : t`Picture`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[kind, item.name, source, time, favorite ? t`Favorite` : null].filter(Boolean).join(", ")}
      onPress={onOpen}
      style={({ pressed }) => [styles.tile, { width }, pressed && { opacity: 0.7 }]}
    >
      <View style={[styles.photo, { backgroundColor: palette.soft }]}>
        {item.kind === "image" ? <Thumbnail item={item} /> : null}
        {item.kind === "video" ? (
          <View style={[styles.play, { backgroundColor: palette.raised }]}>
            <NativeSymbol ios="play.fill" android="play" size={18} color={tokens.foreground} />
          </View>
        ) : null}
        {favorite ? (
          <View style={styles.heart}>
            <NativeSymbol ios="heart.fill" android="heart" size={13} color="#FFFFFF" />
          </View>
        ) : null}
      </View>
      <Text numberOfLines={1} style={[styles.name, { color: tokens.foreground }]}>
        {item.name}
      </Text>
      <Text numberOfLines={1} style={[styles.about, { color: tokens.mutedForeground }]}>
        {`${time} · ${source}`}
      </Text>
    </Pressable>
  );
}

/** Pictures are read as their tile comes near the screen. Videos never are: the computer has no small version to send. */
function Thumbnail({ item }: { item: SharedMedia }) {
  const { tokens } = useHomePalette();
  const target = item.chat.kind === "bot" ? { botId: item.chat.id } : { groupId: item.chat.id };
  const { preview } = useImagePreview(target, item.artifactId, item.mimeType);
  if (preview.status === "ready")
    return <Image accessible={false} source={{ uri: preview.uri }} resizeMode="cover" style={StyleSheet.absoluteFill} />;
  return (
    <NativeSymbol
      ios={preview.status === "error" ? "exclamationmark.triangle" : "photo"}
      android={preview.status === "error" ? "alert-circle-outline" : "image-outline"}
      size={22}
      color={tokens.mutedForeground}
    />
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: EDGE },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 30, lineHeight: 37, fontWeight: "700", letterSpacing: -0.5 },
  search: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  searchInput: { marginTop: 12, marginBottom: 0 },
  scope: { fontSize: 13, lineHeight: 18, marginTop: 6 },
  filters: { gap: 8, paddingVertical: 14 },
  filter: { minHeight: 36, justifyContent: "center", borderRadius: 18, paddingHorizontal: 15 },
  filterLabel: { fontSize: 14, fontWeight: "600" },
  columns: { gap: GAP, paddingHorizontal: EDGE },
  tile: { marginBottom: 16 },
  photo: { aspectRatio: 0.93, borderRadius: 17, borderCurve: "continuous", overflow: "hidden", alignItems: "center", justifyContent: "center" },
  play: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  heart: { position: "absolute", top: 9, end: 9, width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(20, 24, 31, 0.72)" },
  name: { fontSize: 15, lineHeight: 20, fontWeight: "600", marginTop: 8 },
  about: { fontSize: 12, lineHeight: 17, marginTop: 1 },
  empty: { fontSize: 15, lineHeight: 22, textAlign: "center", paddingHorizontal: 32, paddingVertical: 48 },
});
