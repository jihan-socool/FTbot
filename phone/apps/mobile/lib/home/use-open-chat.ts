import { useRouter } from "expo-router";
import type { TodoRow } from "./dashboard";
import { mainChatRoute } from "./home-tabs";

export function useOpenChat(mainId: string | undefined) {
  const router = useRouter();
  return ({ chat }: TodoRow) => {
    if (chat.kind === "group") router.push({ pathname: "/group-thread", params: { groupId: chat.id, name: chat.name } });
    else if (chat.id === mainId) router.push(mainChatRoute(chat));
    else router.push({ pathname: "/thread", params: { botId: chat.id, name: chat.name } });
  };
}
