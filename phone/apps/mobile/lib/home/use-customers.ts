import { useLingui } from "@lingui/react/macro";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import type { CustomerStage, FtbotCustomer } from "../ftbot/customers";
import { customerPage, customerRecord, customerRefusal } from "../ftbot/customers";
import { subscribeCustomers } from "../ftbot/live";
import { askComputer } from "../ftbot/use-computer-query";
import { useAppForeground } from "../platform/app-foreground";
import { queryClient } from "../query/query";
import type { CustomerSummary, ReportSection } from "./business-report";

export const customersKey = (computer: string) => ["ftbot-customers", computer] as const;

/** The customers, their records and the Business board's figures: one switch on the computer shows or hides them all. */
export const refreshCustomers = (computer: string) => queryClient.invalidateQueries({ queryKey: customersKey(computer) });

export type Customers = {
  section: ReportSection<CustomerSummary[]>;
  /** Null when every customer is loaded. */
  loadMore: (() => void) | null;
  loadingMore: boolean;
};

export function useCustomers(computer: string, online: boolean, active: boolean): Customers {
  const { t } = useLingui();
  const foreground = useAppForeground();
  const live = active && foreground;
  const query = useInfiniteQuery(
    {
      queryKey: [...customersKey(computer), "list"],
      queryFn: ({ pageParam, signal }) => askComputer((client, stop) => customerPage(client, pageParam, stop), signal),
      initialPageParam: null as string | null,
      getNextPageParam: (page) => page.nextCursor,
      enabled: live,
      staleTime: 0,
    },
    queryClient,
  );
  useEffect(() => {
    if (!live) return;
    return subscribeCustomers(() => void refreshCustomers(computer));
  }, [live, computer]);

  const stage: Record<CustomerStage, string> = {
    "to-reply": t`To reply`,
    "to-quote": t`To quote`,
    "to-sample": t`To send samples`,
    "followed-up": t`Followed up`,
  };
  const status: Record<FtbotCustomer["status"], string> = { lead: t`Lead`, customer: t`Customer`, former: t`Former customer` };
  const summary = (customer: FtbotCustomer): CustomerSummary => ({
    id: customer.id,
    name: customer.name,
    source: customer.channel,
    lastContactAt: customer.lastContactAt === null ? null : new Date(customer.lastContactAt).toISOString(),
    status: customer.stage ? (stage[customer.stage] ?? customer.stage) : (status[customer.status] ?? customer.status),
    note: customer.latestNote?.text || customer.notes || customer.country,
    contact: [customer.country, customer.phone, customer.email, ...customer.tags.map((tag) => `#${tag}`)].filter(Boolean),
  });

  const section = (): Customers["section"] => {
    const refusal = customerRefusal(query.error);
    if (refusal === "unsupported") return { state: "unsupported" };
    if (refusal === "denied") return { state: "denied", message: query.error!.message, retry: () => void refreshCustomers(computer) };
    if (!query.data)
      return query.error
        ? { state: "failed", message: query.error.message, retry: () => void refreshCustomers(computer) }
        : { state: "loading" };
    const seen = new Map(query.data.pages.flatMap((page) => page.customers).map((customer) => [customer.id, customer]));
    const about = { source: t`Customer list`, updatedAt: new Date(query.dataUpdatedAt).toISOString() };
    if (!seen.size) return { state: "empty", ...about };
    return { state: "ready", data: [...seen.values()].map(summary), ...about, stale: !online || query.isError, partial: false };
  };
  return {
    section: section(),
    loadMore: query.hasNextPage ? () => void query.fetchNextPage() : null,
    loadingMore: query.isFetchingNextPage,
  };
}

export function useCustomerRecord(computer: string, id: string) {
  return useQuery(
    {
      queryKey: [...customersKey(computer), "one", id],
      queryFn: ({ signal }) => askComputer((client, stop) => customerRecord(client, id, stop), signal),
    },
    queryClient,
  );
}
