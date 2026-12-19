import { t } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "../query/query";
import type { FtbotClient } from "./client";
import { currentComputer } from "./computer";

const GIVE_UP_MS = 15_000;

/** Asks the paired computer, giving up when it stays out of reach: a request waits for the connection otherwise. */
export async function askComputer<T>(
  read: (client: FtbotClient, signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const client = currentComputer();
  if (!client) throw new Error(t`Not connected to the computer.`);
  const stop = new AbortController();
  const abort = () => stop.abort();
  signal?.addEventListener("abort", abort);
  const timer = setTimeout(abort, GIVE_UP_MS);
  try {
    return await read(client, stop.signal);
  } catch (error) {
    if (stop.signal.aborted && !signal?.aborted)
      throw new Error(t`Could not reach the computer. Check that it is awake and FTbot is open.`);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

/** Reads one of the paired computer's settings; the computer holds them, so nothing is kept on the phone. */
export function useComputerQuery<T>(
  key: readonly unknown[],
  read: (client: FtbotClient, signal: AbortSignal) => Promise<T>,
) {
  return useQuery(
    {
      queryKey: ["ftbot-settings", ...key],
      queryFn: ({ signal }) => askComputer(read, signal),
      retry: false,
    },
    queryClient,
  );
}
