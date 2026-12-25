import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { askComputer } from "../ftbot/use-computer-query";
import { type WaitingAsk, waitingAsks } from "../ftbot/waiting-asks";
import { queryClient } from "../query/query";

const NONE: readonly WaitingAsk[] = [];

/** What the waiting conversations ask, read again when `changed` says the roster moved. */
export function useWaitingAsks(computer: string, changed: string, active: boolean): readonly WaitingAsk[] {
  const { data } = useQuery(
    {
      queryKey: ["ftbot-waiting-asks", computer, changed],
      queryFn: ({ signal }) => askComputer(waitingAsks, signal),
      placeholderData: keepPreviousData,
      enabled: active,
      gcTime: 60_000,
    },
    queryClient,
  );
  return data ?? NONE;
}
