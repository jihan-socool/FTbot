import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { VideoPreview } from "../components/media/video-preview";
import { useImagePreview } from "../components/media/use-image-preview";
import { NativeActionButton } from "../components/native/native-action-button";
import { NativeSymbol } from "../components/native/native-symbol";
import { errorText } from "../lib/api/user-error";
import type { MobileArtifactTarget } from "../lib/artifacts/artifact-open";
import { playableArtifactUri } from "../lib/artifacts/artifact-open";
import { toggleFavorite, useFavorites } from "../lib/ftbot/favorites";
import { mainBot } from "../lib/ftbot/roster";
import type { SharedMedia } from "../lib/ftbot/shared-media";
import { useSharedMedia } from "../lib/ftbot/shared-media";
import { useComputerLink } from "../lib/home/computer-link";
import { mainBotHas, mediaSource } from "../lib/home/media-source";
import { useHomePalette } from "../lib/home/palette";
import { usePairedBots } from "../lib/home/roster-query";
import { useMainChat } from "../lib/home/use-main-chat";
import { useDateLocale } from "../lib/i18n/i18n";
import { formatThreadTime } from "../lib/inbox/inbox";
import { useContentBottomInset } from "../lib/layout/content-bottom-inset";
import { useTopBarInset } from "../lib/layout/floating-header";
import { queryClient, rpcQuery } from "../lib/query/query";

const targetOf = ({ chat }: SharedMedia): MobileArtifactTarget =>
  chat.kind === "bot" ? { botId: chat.id } : { groupId: chat.id };

export default function Material() {
  const { t } = useLingui();
  const { key } = useLocalSearchParams<{ key?: string }>();
  const { tokens } = useHomePalette();
  const topInset = useTopBarInset();
  const bottomInset = useContentBottomInset();
  const locale = useDateLocale();
  const router = useRouter();
  const { key: computer } = useComputerLink();
  const item = useSharedMedia().find((candidate) => candidate.key === key);
  const { bots = [] } = usePairedBots();
  const { data: groups = [] } = useQuery(rpcQuery("groups/list"), queryClient);
  const favorite = useFavorites(computer).has(key ?? "");
  const main = mainBot(bots);
  const chat = useMainChat(main, () =>
    Alert.alert(t`Couldn’t confirm which bot is your FTbot`, t`Nothing was added to a draft.`, [
      { text: t`Cancel`, style: "cancel" },
      { text: t`Pick a conversation`, onPress: () => router.push("/chats") },
    ]),
  );
  const source = item ? mediaSource(item, bots, groups) : null;
  if (!item || source === null)
    return (
      <View style={[styles.gone, { backgroundColor: tokens.background }]}>
        <Text style={[styles.body, { color: tokens.mutedForeground }]}>{t`This file is no longer available on this iPhone.`}</Text>
      </View>
    );

  const time = formatThreadTime(new Date(item.at).toISOString(), new Date(), locale);
  const kind = item.kind === "video" ? t`Video` : t`Picture`;
  const { name } = item;
  const handOver = () => {
    if (!main || mainBotHas(item, main)) {
      chat.draft(t`About the file “${name}” shared in this conversation (${time}): `, { leaving: true });
      return;
    }
    Alert.alert(
      t`Pass on a description only?`,
      t`This file is in ${source}, which FTbot may not be able to open. Only its name and where it is go into the draft.`,
      [
        { text: t`Cancel`, style: "cancel" },
        {
          text: t`Add to draft`,
          onPress: () => chat.draft(t`About “${name}” (${kind}, in the conversation with ${source}, ${time}): `, { leaving: true }),
        },
      ],
    );
  };

  return (
    <ScrollView
      style={{ backgroundColor: tokens.background }}
      contentContainerStyle={{ paddingTop: topInset + 12, paddingBottom: bottomInset + 24, paddingHorizontal: 19, gap: 18 }}
    >
      <View style={styles.stage}>
        {item.kind === "video" ? <MaterialVideo key={item.key} item={item} /> : <MaterialPicture item={item} />}
      </View>
      <View style={styles.titleRow}>
        <View style={styles.fill}>
          <Text selectable style={[styles.title, { color: tokens.foreground }]}>{name}</Text>
          <Text style={[styles.body, { color: tokens.mutedForeground }]}>{t`From ${source} · ${time}`}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={favorite ? t`Remove from favorites` : t`Add to favorites`}
          accessibilityState={{ selected: favorite }}
          hitSlop={8}
          onPress={() => {
            if (computer && !toggleFavorite(computer, item.key)) Alert.alert(t`Could not save the favorite`, t`Try again.`);
          }}
          style={styles.heart}
        >
          <NativeSymbol ios={favorite ? "heart.fill" : "heart"} android={favorite ? "heart" : "heart-outline"} size={23} color={favorite ? tokens.destructive : tokens.foreground} />
        </Pressable>
      </View>
      <NativeActionButton label={t`Hand to FTbot`} onPress={handOver} />
      <Text style={[styles.hint, { color: tokens.mutedForeground }]}>
        {t`Adds a line to the draft. Nothing is sent until you send it. Favorites stay on this iPhone.`}
      </Text>
    </ScrollView>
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
      <Image source={{ uri: preview.uri }} resizeMode="contain" style={styles.media} />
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
  fill: { flex: 1, minWidth: 0 },
  gone: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  stage: { height: 380, borderRadius: 18, borderCurve: "continuous", overflow: "hidden", backgroundColor: "#101114", alignItems: "center", justifyContent: "center" },
  media: { width: "100%", height: "100%" },
  waiting: { alignItems: "center", gap: 14, paddingHorizontal: 24 },
  onDark: { color: "#FFFFFF", textAlign: "center" },
  play: { width: 72, height: 72, borderRadius: 36, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255, 255, 255, 0.18)" },
  retry: { minHeight: 44, justifyContent: "center", paddingHorizontal: 20, borderRadius: 22, backgroundColor: "rgba(255, 255, 255, 0.18)" },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  title: { fontSize: 18, lineHeight: 24, fontWeight: "600" },
  body: { fontSize: 15, lineHeight: 21 },
  hint: { fontSize: 13, lineHeight: 19 },
  heart: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
