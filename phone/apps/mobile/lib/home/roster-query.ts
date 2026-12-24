import { useQuery } from "@tanstack/react-query";
import { useRosterSignals } from "../api/roster-signals";
import type { PairedBot } from "../ftbot/roster";
import { queryClient, rpcQuery } from "../query/query";

export function usePairedBots(live = false) {
  const query = useQuery(rpcQuery("bots/list"), queryClient);
  useRosterSignals(() => query.refetch({ cancelRefetch: false }), live);
  return { ...query, bots: query.data as PairedBot[] | undefined };
}
