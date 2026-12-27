import type { UseQueryResult } from "@tanstack/react-query";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import type { FtbotClient } from "../ftbot/client";
import { CrmClosed, readBusiness, readCustomer, readCustomers, readInquiries } from "../ftbot/crm";
import { onCrmChanged } from "../ftbot/live";
import { askComputer } from "../ftbot/use-computer-query";
import { useAppForeground } from "../platform/app-foreground";
import { queryClient } from "../query/query";
import { useComputerLink } from "./computer-link";

const ROOT = "ftbot-crm";

export type CrmRead<T> =
  | { state: "loading" }
  | { state: "closed"; reason: CrmClosed["reason"] }
  | { state: "failed"; message: string; retry: () => void }
  | { state: "ready"; data: T; stale: boolean };

function toRead<T>(query: Pick<UseQueryResult<T, Error>, "data" | "error" | "refetch">, online: boolean): CrmRead<T> {
  if (query.error instanceof CrmClosed) return { state: "closed", reason: query.error.reason };
  if (query.data !== undefined) return { state: "ready", data: query.data, stale: !online || query.error !== null };
  if (query.error) return { state: "failed", message: query.error.message, retry: () => void query.refetch() };
  return { state: "loading" };
}

/** For the one screen in front: reads its figures again when it opens and on each change on the computer. */
export function useCrmFreshness(active: boolean) {
  const foreground = useAppForeground();
  useEffect(() => {
    if (!active || !foreground) return;
    const refresh = () => void queryClient.invalidateQueries({ queryKey: [ROOT], refetchType: "active" });
    refresh();
    return onCrmChanged(refresh);
  }, [active, foreground]);
}

function useCrmRead<T>(key: readonly unknown[], active: boolean, read: (client: FtbotClient, signal: AbortSignal) => Promise<T>) {
  const { key: computer, online } = useComputerLink();
  const query = useQuery(
    { queryKey: [ROOT, computer, ...key], queryFn: ({ signal }) => askComputer(read, signal), enabled: active && computer !== null },
    queryClient,
  );
  return toRead(query, online);
}

export const useBusiness = (active: boolean) => useCrmRead(["business"], active, readBusiness);

export const useCustomer = (id: string) => useCrmRead(["customer", id], Boolean(id), (client, signal) => readCustomer(client, id, signal));

export const useInquiries = (from: number | null) =>
  useCrmRead(["inquiries", from], from !== null, (client, signal) => readInquiries(client, from ?? 0, signal));

export function useCustomers(active: boolean) {
  const { key: computer, online } = useComputerLink();
  const query = useInfiniteQuery(
    {
      queryKey: [ROOT, computer, "customers"],
      queryFn: ({ pageParam, signal }) => askComputer((client, stop) => readCustomers(client, pageParam, stop), signal),
      initialPageParam: null as string | null,
      getNextPageParam: (page) => page.nextCursor,
      enabled: active && computer !== null,
    },
    queryClient,
  );
  const read = toRead({ data: query.data?.pages.flatMap((page) => page.customers), error: query.error, refetch: query.refetch as never }, online);
  return {
    read,
    more: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
  };
}

export const refreshCrm = () => queryClient.invalidateQueries({ queryKey: [ROOT] });
