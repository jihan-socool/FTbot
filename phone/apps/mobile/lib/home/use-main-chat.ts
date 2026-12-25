import { useRouter } from "expo-router";
import { OWNER_ID } from "../ftbot/messages";
import type { PairedBot } from "../ftbot/roster";
import { botDraftIncludes, offerBotDraft } from "../composer/offer-draft";
import { mainChatRoute } from "./home-tabs";

export function useMainChat(main: PairedBot | null, onMissing: () => void) {
  const router = useRouter();
  return {
    open() {
      if (main) router.push(mainChatRoute(main));
      else onMissing();
    },
    draft(text: string, { leaving = false }: { leaving?: boolean } = {}) {
      if (!main) return onMissing();
      if (!botDraftIncludes(main, OWNER_ID, text)) offerBotDraft(main, OWNER_ID, text);
      if (leaving) router.replace(mainChatRoute(main));
      else router.push(mainChatRoute(main));
    },
  };
}
