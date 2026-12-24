import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { businessReports, readBusiness } from "../ftbot/business";
import { customerRefusal } from "../ftbot/customers";
import { askComputer } from "../ftbot/use-computer-query";
import { useAppForeground } from "../platform/app-foreground";
import { queryClient } from "../query/query";
import type { BusinessReport, ReportSection } from "./business-report";
import { customersKey, refreshCustomers } from "./use-customers";

/** The figures of the computer's Business board. `useCustomers` on the same screen reads them again after a change. */
export function useBusiness(computer: string, online: boolean, active: boolean): ReportSection<BusinessReport[]> {
  const { t } = useLingui();
  const foreground = useAppForeground();
  const query = useQuery(
    {
      queryKey: [...customersKey(computer), "business"],
      queryFn: ({ signal }) => askComputer(readBusiness, signal),
      enabled: active && foreground,
      staleTime: 0,
    },
    queryClient,
  );
  const retry = () => void refreshCustomers(computer);
  const refusal = customerRefusal(query.error);
  if (refusal === "unsupported") return { state: "unsupported" };
  if (refusal === "denied") return { state: "denied", message: query.error!.message, retry };
  if (!query.data) return query.error ? { state: "failed", message: query.error.message, retry } : { state: "loading" };
  const about = { source: t`Submitted by your bots`, updatedAt: new Date(query.dataUpdatedAt).toISOString() };
  if (query.data.updatedAt === null) return { state: "empty", ...about };
  return { state: "ready", data: businessReports(query.data), ...about, stale: !online || query.isError, partial: false };
}
