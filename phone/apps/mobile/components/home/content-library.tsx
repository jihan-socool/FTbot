import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from "react-native";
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
import { CircleButton, EDGE, PageTitle, PillButton, Segments } from "./kit";
import type { HomeRoster } from "./paired-home";
import { Sky } from "./sky";
import { TopBar } from "./top-bar";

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
    <View style={styles.fill}>
      <Sky />
      <FlatList
        data={shown}
        numColumns={2}
        keyExtractor={({ item }) => item.key}
        initialNumToRender={6}
        windowSize={3}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        columnWrapperStyle={styles.columns}
        contentContainerStyle={{ paddingTop: insets.top + 6, paddingBottom: bottomSpace + 28 }}
        refreshControl={
          <RefreshControl refreshing={roster.refreshing} onRefresh={() => void roster.refresh()} tintColor={tokens.mutedForeground} />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            <TopBar>
              <CircleButton
                ink={!searching}
                icon={searching ? { ios: "xmark", android: "close" } : { ios: "magnifyingglass", android: "search" }}
                label={searching ? t`Close search` : t`Search files`}
                onPress={toggleSearch}
              />
            </TopBar>
            <PageTitle
              trailing={
                permitted.length ? (
                  <PillButton icon={{ ios: "photo.on.rectangle", android: "images-outline" }} label={t`File library`} onPress={() => router.push("/library")} />
                ) : undefined
              }
            >{t`Content`}</PageTitle>
            {searching ? <ListSearchInput query={query} setQuery={setQuery} placeholder={t`File name`} /> : null}
            <Segments label={t`File type`} options={filters} value={filter} onChange={setFilter} />
            <Text style={[styles.scope, { color: palette.muted }]}>
              {t`Files from conversations this iPhone has loaded, not everything on the computer.`}
            </Text>
          </View>
        }
        ListEmptyComponent={
          roster.failure && !permitted.length ? (
            <LoadFailure centered message={roster.failure} onRetry={() => void roster.refresh()} style={styles.empty} />
          ) : roster.readAt === null ? (
            <LoadingIndicator />
          ) : (
            <Text style={[styles.empty, { color: palette.muted }]}>
              {filter === "favorite" && !query
                ? t`No favorites among the files loaded so far.`
                : permitted.length
                  ? t`No files match.`
                  : t`No pictures or videos in the conversations loaded so far. Open a conversation to load more of it.`}
            </Text>
          )
        }
        renderItem={({ item: { item, source } }) => (
          <Poster
            item={item}
            source={source}
            favorite={favorites.has(item.key)}
            onOpen={() => router.push({ pathname: "/material", params: { key: item.key } })}
          />
        )}
      />
    </View>
  );
}

function Poster({ item, source, favorite, onOpen }: { item: SharedMedia; source: string; favorite: boolean; onOpen: () => void }) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const locale = useDateLocale();
  const width = (Math.min(useWindowDimensions().width, 560) - EDGE * 2 - GAP) / 2;
  const time = formatThreadTime(new Date(item.at).toISOString(), new Date(), locale);
  const video = item.kind === "video";
  const kind = video ? t`Video` : t`Picture`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[kind, item.name, source, time, favorite ? t`Favorite` : null].filter(Boolean).join(", ")}
      onPress={onOpen}
      style={({ pressed }) => [styles.tile, { width }, pressed && { opacity: 0.7 }]}
    >
      <View style={[styles.photo, { backgroundColor: palette.accentTint }]}>
        {video ? <NativeSymbol ios="film" android="film-outline" size={34} color={palette.accent} /> : <Thumbnail item={item} />}
        <View style={styles.kind}>
          <NativeSymbol ios={video ? "play" : "photo"} android={video ? "play-outline" : "image-outline"} size={12} color="#FFFFFF" />
          <Text style={styles.kindText}>{kind}</Text>
        </View>
        {favorite ? (
          <View style={styles.heart}>
            <NativeSymbol ios="heart.fill" android="heart" size={13} color="#FFFFFF" />
          </View>
        ) : null}
      </View>
      <Text numberOfLines={1} style={[styles.name, { color: palette.text }]}>
        {item.name}
      </Text>
      <Text numberOfLines={1} style={[styles.about, { color: palette.muted }]}>
        {`${time} · ${source}`}
      </Text>
    </Pressable>
  );
}

/** Pictures are read as their tile comes near the screen. Videos never are: the computer has no small version to send. */
export function Thumbnail({ item }: { item: SharedMedia }) {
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
  fill: { flex: 1 },
  header: { paddingHorizontal: EDGE, width: "100%", maxWidth: 560, alignSelf: "center" },
  scope: { fontSize: 13, lineHeight: 18, marginTop: 12, marginBottom: 14 },
  columns: { gap: GAP, paddingHorizontal: EDGE, width: "100%", maxWidth: 560, alignSelf: "center" },
  tile: { marginBottom: 18 },
  photo: { height: 199, borderRadius: 18, borderCurve: "continuous", overflow: "hidden", alignItems: "center", justifyContent: "center" },
  kind: { position: "absolute", bottom: 10, start: 10, flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4, backgroundColor: "rgba(20, 24, 31, 0.62)" },
  kindText: { color: "#FFFFFF", fontSize: 12, lineHeight: 15, fontWeight: "600" },
  heart: { position: "absolute", top: 10, end: 10, width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(20, 24, 31, 0.62)" },
  name: { fontSize: 15, lineHeight: 20, fontWeight: "600", marginTop: 9 },
  about: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  empty: { fontSize: 15, lineHeight: 22, textAlign: "center", paddingHorizontal: 32, paddingVertical: 48 },
});
