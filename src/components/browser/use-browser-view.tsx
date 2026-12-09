import { useState } from "react";
import type { Bot } from "@/state/store";
import type { PanelPage } from "@/lib/page-open";
import { useCanWriteIn } from "@/lib/cloud-guest";
import { Composer } from "../Composer";

export function useBrowserView(threadBot: Bot, profileBot: Bot) {
  const canWrite = useCanWriteIn(threadBot.threadId, threadBot.yourAccess);
  const [fullView, setFullView] = useState(0);
  const [page, setPage] = useState<PanelPage>();
  return {
    page,
    fullView,
    composer: canWrite === false ? undefined : <Composer key={profileBot.threadId} bot={profileBot} floating />,
    open(request?: PanelPage) {
      setFullView((value) => value + 1);
      if (request) setPage(request);
    },
  };
}
