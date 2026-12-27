import { useLingui } from "@lingui/react/macro";
import type { CustomerStage } from "../../lib/ftbot/crm";
import type { TagTone } from "./kit";

export function useStageLabels(): Record<CustomerStage, { label: string; tone: TagTone }> {
  const { t } = useLingui();
  return {
    "to-reply": { label: t`To reply`, tone: "blue" },
    "to-quote": { label: t`To quote`, tone: "warm" },
    "to-sample": { label: t`To sample`, tone: "green" },
    "followed-up": { label: t`Followed up`, tone: "quiet" },
  };
}
