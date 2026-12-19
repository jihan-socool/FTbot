import { useEffect, useState } from "react";
import { setNewBotFormOpener } from "@/lib/new-bot";
import type { Action } from "@/state/store";
import { NewBotDialog } from "./lazy-screens";

export function NewBotFormHost() {
  const [request, setRequest] = useState<Extract<Action, { type: "newBot" }> | null>(null);
  useEffect(() => {
    setNewBotFormOpener(setRequest);
    return () => setNewBotFormOpener(null);
  }, []);
  if (!request) return null;
  return <NewBotDialog section={request.section} onClose={() => setRequest(null)} />;
}
