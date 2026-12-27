import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ActionButton, Tag } from "../components/home/kit";
import { VideoPreview } from "../components/media/video-preview";
import { useImagePreview } from "../components/media/use-image-preview";
import { NativeSymbol } from "../components/native/native-symbol";
import { errorText } from "../lib/api/user-error";
import type { MobileArtifactTarget } from "../lib/artifacts/artifact-open";
import { playableArtifactUri } from "../lib/artifacts/artifact-open";
import { toggleFavorite, useFavorites } from "../lib/ftbot/favorites";
import type { SharedMedia } from "../lib/ftbot/shared-media";
import { useComputerLink } from "../lib/home/computer-link";
import { useHandOver, usePermittedMedia } from "../lib/home/hand-over";
import { useHomePalette } from "../lib/home/palette";
import { useDateLocale } from "../lib/i18n/i18n";
import { formatThreadTime } from "../lib/inbox/inbox";

const targetOf = ({ chat }: SharedMedia): MobileArtifactTarget =>
  chat.kind === "bot" ? { botId: chat.id } : { groupId: chat.id };

export default function Material() {
  const { t } = useLingui();
  const { key } = useLocalSearchParams<{ key?: string }>();
  const palette = useHomePalette();
  const insets = useSafeAreaInsets();
  const locale = useDateLocale();
  const { key: computer } = useComputerLink();
  const file = usePermittedMedia().find(({ item }) => item.key === key);
  const favorite = useFavorites(computer).has(key ?? "");
  const handOver = useHandOver();
  if (!file)
    return (
      <View style={[styles.gone, { backgroundColor: palette.tokens.background }]}>
        <Text style={[styles.body, { color: palette.muted }]}>{t`This file is no longer available on this iPhone.`}</Text>
      </View>
    );
  const { item, source } = file;
  const time = formatThreadTime(new Date(item.at).toISOString(), new Date(), locale);
  return (
    <View style={styles.screen}>
      <View style={styles.stage}>
        {item.kind === "video" ? <MaterialVideo key={item.key} item={item} /> : <MaterialPicture item={item} />}
      </View>
      <View style={[styles.sheet, { backgroundColor: palette.raised, paddingBottom: Math.max(insets.bottom, 16) + 6 }]}>
        <View style={[styles.handle, { backgroundColor: palette.track }]} />
        <View style={styles.titleRow}>
          <Text selectable numberOfLines={2} style={[styles.title, { color: palette.text }]}>
            {item.name}
          </Text>
          <Tag label={item.kind === "video" ? t`Video` : t`Picture`} />
        </View>
        <Text style={[styles.body, { color: palette.muted }]}>{t`From ${source} · ${time}`}</Text>
        <Text style={[styles.hint, { color: palette.muted }]}>
          {t`Adds a line to the draft. Nothing is sent until you send it. Favorites stay on this iPhone.`}
        </Text>
        <View style={styles.actions}>
          <ActionButton
            ink={false}
            icon={favorite ? { ios: "heart.fill", android: "heart" } : { ios: "heart", android: "heart-outline" }}
            label={favorite ? t`Remove from favorites` : t`Add to favorites`}
            onPress={() => {
              if (computer && !toggleFavorite(computer, item.key)) Alert.alert(t`Could not save the favorite`, t`Try again.`);
            }}
          />
          <ActionButton label={t`Hand to FTbot`} onPress={() => handOver([file])} />
        </View>
      </View>
    </View>
  );
}

function MaterialPicture({ item }: { item: SharedMedia }) {
  const { t } = useLingui();
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const { name } = item;
  return (
    <Picture
      key={attempt}
      item={item}
      onRetry={() => setAttempt((count) => count + 1)}
      onOpen={() =>
        router.push({
          pathname: "/image",
          params: {
            artifactId: item.artifactId,
            name: item.name,
            mimeType: item.mimeType,
            threadId: item.threadId,
            messageId: item.messageId,
            ...targetOf(item),
          },
        })
      }
      openLabel={t`Open image ${name}`}
    />
  );
}

function Picture({
  item,
  openLabel,
  onOpen,
  onRetry,
}: {
  item: SharedMedia;
  openLabel: string;
  onOpen: () => void;
  onRetry: () => void;
}) {
  const { t } = useLingui();
  const { preview } = useImagePreview(targetOf(item), item.artifactId, item.mimeType);
  if (preview.status === "error") return <Failed error={preview.error} onRetry={onRetry} />;
  if (preview.status === "loading") return <ActivityIndicator color="#FFFFFF" accessibilityLabel={t`Loading image…`} />;
  return (
    <Pressable accessibilityRole="imagebutton" accessibilityLabel={openLabel} onPress={onOpen} style={styles.media}>
      <Image source={{ uri: preview.uri }} resizeMode="cover" style={styles.media} />
    </Pressable>
  );
}

type VideoState = { status: "idle" | "loading" | "unplayable" } | { status: "ready"; uri: string } | { status: "error"; error: unknown };

function MaterialVideo({ item }: { item: SharedMedia }) {
  const { t } = useLingui();
  const [state, setState] = useState<VideoState>({ status: "idle" });
  const { name } = item;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const load = async () => {
    setState({ status: "loading" });
    try {
      const uri = await playableArtifactUri(targetOf(item), item.artifactId, item.mimeType);
      if (mounted.current) setState({ status: "ready", uri });
    } catch (error) {
      if (mounted.current) setState({ status: "error", error });
    }
  };
  if (state.status === "error") return <Failed error={state.error} onRetry={() => void load()} />;
  if (state.status === "unplayable")
    return <Text style={[styles.body, styles.onDark]}>{t`This iPhone can’t play this video’s format.`}</Text>;
  if (state.status === "ready")
    return (
      <View style={styles.media}>
        <VideoPreview uri={state.uri} name={item.name} autoPlay onError={() => setState({ status: "unplayable" })} />
      </View>
    );
  if (state.status === "loading")
    return (
      <View style={styles.waiting}>
        <ActivityIndicator color="#FFFFFF" />
        <Text style={[styles.body, styles.onDark]}>{t`Getting the video from the computer…`}</Text>
      </View>
    );
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t`Play ${name}`} onPress={() => void load()} style={styles.play}>
      <NativeSymbol ios="play.fill" android="play" size={26} color="#FFFFFF" />
    </Pressable>
  );
}

function Failed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useLingui();
  return (
    <View style={styles.waiting}>
      <Text accessibilityRole="alert" style={[styles.body, styles.onDark]}>
        {errorText(error, t`Could not get the file from the computer.`)}
      </Text>
      <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retry}>
        <Text style={[styles.body, styles.onDark]}>{t`Retry`}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#0D131D" },
  gone: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  stage: { flex: 1, alignItems: "center", justifyContent: "center", marginBottom: -24 },
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, borderCurve: "continuous", paddingHorizontal: 21, paddingTop: 10 },
  handle: { width: 38, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 14 },
  media: { width: "100%", height: "100%" },
  waiting: { alignItems: "center", gap: 14, paddingHorizontal: 24 },
  onDark: { color: "#FFFFFF", textAlign: "center" },
  play: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255, 255, 255, 0.28)", backgroundColor: "rgba(255, 255, 255, 0.16)" },
  retry: { minHeight: 44, justifyContent: "center", paddingHorizontal: 20, borderRadius: 22, backgroundColor: "rgba(255, 255, 255, 0.18)" },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 4 },
  title: { flexShrink: 1, fontSize: 20, lineHeight: 26, fontWeight: "700", letterSpacing: -0.3 },
  body: { fontSize: 15, lineHeight: 21 },
  hint: { fontSize: 13, lineHeight: 19, marginTop: 12 },
  actions: { flexDirection: "row", gap: 10, marginTop: 16 },
});
