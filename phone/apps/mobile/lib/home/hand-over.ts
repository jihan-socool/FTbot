import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Alert } from "react-native";
import { mainBot } from "../ftbot/roster";
import type { SharedMedia } from "../ftbot/shared-media";
import { useSharedMedia } from "../ftbot/shared-media";
import { useDateLocale } from "../i18n/i18n";
import { formatThreadTime } from "../inbox/inbox";
import { queryClient, rpcQuery } from "../query/query";
import { mainBotHas, mediaSource } from "./media-source";
import { usePairedBots } from "./roster-query";
import { useMainChat } from "./use-main-chat";

export function useAskMain() {
  const { t } = useLingui();
  const router = useRouter();
  const { bots = [] } = usePairedBots();
  const main = mainBot(bots);
  const chat = useMainChat(main, () =>
    Alert.alert(t`Couldn’t confirm which bot is your FTbot`, t`Nothing was added to a draft.`, [
      { text: t`Cancel`, style: "cancel" },
      { text: t`Pick a conversation`, onPress: () => router.push("/chats") },
    ]),
  );
  return { bots, main, ask: (text: string) => chat.draft(text, { leaving: true }) };
}

export type PermittedMedia = { item: SharedMedia; source: string };

export function usePermittedMedia(): PermittedMedia[] {
  const media = useSharedMedia();
  const { bots = [] } = usePairedBots();
  const { data: groups = [] } = useQuery(rpcQuery("groups/list"), queryClient);
  return media.flatMap((item) => {
    const source = mediaSource(item, bots, groups);
    return source === null ? [] : [{ item, source }];
  });
}

/** Adds a line for each file to the main chat's draft. A file from another conversation goes as a description only, and
 * only once the person agrees. */
export function useHandOver() {
  const { t } = useLingui();
  const locale = useDateLocale();
  const { main, ask } = useAskMain();
  const line = ({ item, source }: PermittedMedia) => {
    const { name } = item;
    const time = formatThreadTime(new Date(item.at).toISOString(), new Date(), locale);
    const kind = item.kind === "video" ? t`Video` : t`Picture`;
    return mainBotHas(item, main)
      ? t`About the file “${name}” shared in this conversation (${time}): `
      : t`About “${name}” (${kind}, in the conversation with ${source}, ${time}): `;
  };
  return (files: readonly PermittedMedia[]) => {
    const text = files.map(line).join("\n");
    const elsewhere = files.filter(({ item }) => !mainBotHas(item, main));
    if (!main || !elsewhere.length) return ask(text);
    const source = [...new Set(elsewhere.map((file) => file.source))].join(", ");
    Alert.alert(
      t`Pass on a description only?`,
      files.length > 1
        ? t`Some of these files are in ${source}, which FTbot may not be able to open. Only their names and where they are go into the draft.`
        : t`This file is in ${source}, which FTbot may not be able to open. Only its name and where it is go into the draft.`,
      [
        { text: t`Cancel`, style: "cancel" },
        { text: t`Add to draft`, onPress: () => ask(text) },
      ],
    );
  };
}
