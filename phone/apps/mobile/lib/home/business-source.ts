import type { BusinessReport, CustomerSummary, ReportSection } from "./business-report";

export type BusinessSections = {
  customers: ReportSection<CustomerSummary[]>;
  reports: ReportSection<BusinessReport[]>;
  fixture: boolean;
};

const UNSUPPORTED: BusinessSections = {
  customers: { state: "unsupported" },
  reports: { state: "unsupported" },
  fixture: false,
};

let fixture: BusinessSections | undefined;

/** Stand-ins for what the computer gives: those come from `useCustomers` and `useBusiness`. A development build can look at every state with EXPO_PUBLIC_FTBOT_HOME_FIXTURE=populated, partial or stale. */
export function businessSections(): BusinessSections {
  if (__DEV__ && process.env.EXPO_PUBLIC_FTBOT_HOME_FIXTURE) {
    fixture ??= {
      ...(require("./business-fixtures") as typeof import("./business-fixtures")).businessFixture(
        process.env.EXPO_PUBLIC_FTBOT_HOME_FIXTURE,
      ),
      fixture: true,
    };
    return fixture;
  }
  return UNSUPPORTED;
}
