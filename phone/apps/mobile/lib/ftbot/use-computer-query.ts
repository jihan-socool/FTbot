import { t } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "../query/query";
import type { FtbotClient } from "./client";
import { currentComputer } from "./computer";

/** Reads one of the paired computer's settings; the computer holds them, so nothing is kept on the phone. */
export function useComputerQuery<T>(
  key: readonly unknown[],
  read: (client: FtbotClient, signal: AbortSignal) => Promise<T>,
) {
  return useQuery(
    {
      queryKey: ["ftbot-settings", ...key],
      queryFn: ({ signal }) => {
        const client = currentComputer();
        if (!client) throw new Error(t`Not connected to the computer.`);
        return read(client, signal);
      },
    },
    queryClient,
  );
}
