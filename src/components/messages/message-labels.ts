import type {
  InboundAnalysisState, InboundConnection, InboundConversation, InboundHoldCode, InboundKind, InboundOwner, InboundSentiment, InboundState, InboundStep, InboundTopic, InboundVideo,
} from "../../../shared/inbound-events";
import { intlLocale, t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";

export const KIND_LABEL: Record<InboundKind, LocaleKey> = { direct_message: "messages.kind.dm", comment: "messages.kind.comment" };
export const STATE_LABEL: Record<InboundState, LocaleKey> = {
  open: "messages.state.open", following: "messages.state.following", resolved: "messages.state.resolved", archived: "messages.state.archived",
};
export const TOPIC_LABEL: Record<InboundTopic, LocaleKey> = {
  quote: "messages.topic.quote", sample: "messages.topic.sample", customization: "messages.topic.customization", shipping: "messages.topic.shipping", "after-sales": "messages.topic.afterSales",
  quality: "messages.topic.quality", praise: "messages.topic.praise", spam: "messages.topic.spam", other: "messages.topic.other",
};
export const SENTIMENT_LABEL: Record<InboundSentiment, LocaleKey> = { positive: "messages.sentiment.positive", neutral: "messages.sentiment.neutral", negative: "messages.sentiment.negative" };
export const UNSORTED_LABEL: Record<Exclude<InboundAnalysisState, "done">, LocaleKey> = { pending: "messages.analysis.pending", failed: "messages.analysis.failed", none: "messages.analysis.none" };
export const HOLD_LABEL: Record<InboundHoldCode, LocaleKey> = {
  "no-main-bot": "messages.hold.noMainBot", "bot-paused": "messages.hold.botPaused", engine: "messages.hold.engine", "usage-cap": "messages.hold.usageCap", busy: "messages.hold.busy", queue: "messages.hold.queue",
};
export const CONNECTION_LABEL: Record<InboundConnection["state"], LocaleKey> = {
  off: "messages.connection.off", connecting: "messages.connection.connecting", connected: "messages.connection.connected", login_required: "messages.connection.loginRequired", retrying: "messages.connection.retrying",
};
const STEP_LABEL: Record<InboundStep["kind"], LocaleKey> = {
  woken: "messages.step.woken", assigned: "messages.step.assigned", returned: "messages.step.returned", decided: "messages.step.decided", late: "messages.step.late", failed: "messages.step.failed",
  took: "messages.step.took", "gave-back": "messages.step.gaveBack", resolved: "messages.step.resolved", reopened: "messages.step.reopened", archived: "messages.step.archived",
  linked: "messages.step.linked", converted: "messages.step.converted", unlinked: "messages.step.unlinked",
};

export const when = (at: number) => new Date(at).toLocaleString(intlLocale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const videoName = (video: InboundVideo) => video.title || t("messages.video", { id: video.id });

export function stepText({ kind, by, detail = "" }: InboundStep): string {
  const name = by || t("crm.byYou");
  if (kind === "reopened" && detail === "message") return t("messages.step.wroteAgain", { name });
  if (kind === "returned" && detail === "failed") return t("messages.step.returnedNothing", { name });
  if (kind === "decided" && detail === "archive") return t("messages.step.setAside", { name });
  return t(STEP_LABEL[kind], { name, detail });
}

export function ownerName(owner: InboundOwner): string {
  if (owner.kind === "main") return t("messages.owner.main");
  return owner.name || t(owner.kind === "person" ? "crm.byYou" : "messages.owner.gone");
}

/** The one thing to know about where it stands. */
export function standing({ state, work, owner }: Pick<InboundConversation, "state" | "work" | "owner">): string {
  if (state !== "open") return t(STATE_LABEL[state]);
  switch (work) {
    case "waiting": return t("messages.work.waiting");
    case "working": return t("messages.work.working");
    case "teammate": return t("messages.work.teammate", { name: ownerName(owner) });
    case "draft": return t("messages.work.draft");
    case "failed": return t("messages.work.failed");
    default: return t(STATE_LABEL.open);
  }
}
