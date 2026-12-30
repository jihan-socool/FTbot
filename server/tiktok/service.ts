// TikTok promotion from scan to report. A scan reads numbers, lets the AI judge them and may ask one private question
// for each video that earned it. Only the person's own answers move a question on, and only `confirm` reaches the
// launcher, with a plan the store has claimed.
import { randomUUID } from "node:crypto";

import type { TikTokBlocker, TikTokCard, TikTokMoney, TikTokReportView } from "../../shared/tiktok.ts";
import { decisionPrompt, judge, readDecisions, type ModelDecision } from "./decision.ts";
import { checkEligibility, isTemporary, type Eligibility } from "./eligibility.ts";
import { TikTokError, type TikTokReads } from "./gateway.ts";
import { coversSpend, type TikTokLauncher } from "./launcher.ts";
import { assess, inWindow, type Assessment, type PostHistory, type TikTokPost } from "./metrics.ts";
import { costPer, currencyPlaces, minimumTotal, minorUnits, overBalance, readAmount } from "./money.ts";
import { campaignName, objectiveFor, planTimes, planView, type TikTokPlan } from "./plan.ts";
import { readAdvertiser, readPaid, readPosts, type Advertiser } from "./provider.ts";
import type { TikTokSettingsStore } from "./settings.ts";
import { isPromotion, type Promotion, type Recommendation, type Scope, type TikTokStore } from "./store.ts";

const HOUR = 3_600_000;
/** An unanswered question closes after two days, and the video is not asked about again unless the person reopens it. */
export const QUESTION_MS = 48 * HOUR;
const TITLE_MAX = 80;

export interface Destination { botId: string; threadId: string }
export type Trouble = "social-sign-in" | "social-unreachable" | "no-main-bot" | "analysis-failed";
export type Refusal = "not-found" | "not-yours" | "closed" | "busy" | "plan-gone" | "unreachable";
export type Outcome = { ok: true; one: Recommendation } | { ok: false; code: Refusal };

export interface TikTokServiceDeps {
  workspace: string;
  store: TikTokStore;
  settings: TikTokSettingsStore;
  reads: TikTokReads;
  launcher: TikTokLauncher;
  signedIn(connection: "social" | "business"): "not-connected" | "needs-sign-in" | "connected";
  connectionName(connection: "social" | "business"): string;
  /** The main bot's own private chat, or null when there is none. Never a room, never another bot. */
  destination(): Destination | null;
  /** The bot whose AI reads the numbers; the main bot unless the person picked another. */
  analyst(): string | null;
  /** The language of the person who is asked. */
  language(): string | undefined;
  /** One text answer from that bot's AI, with no tools. */
  ask(botId: string, prompt: string): Promise<string>;
  /** Draws the card in the chat, or patches the one there, and returns its message. */
  draw(one: Recommendation, to: Destination): string;
  /** Another bot judged this one: it hands the main bot the recommendation's ID. */
  handOff(one: Recommendation): void;
  notify(one: Recommendation): void;
  now?: () => number;
}

type Known = PostHistory & { post: Pick<TikTokPost, "id" | "url" | "caption" | "createdAt" | "durationSec"> };
interface Look { posts: Known[]; assessments: Map<string, Assessment> }

const titleOf = (caption: string, id: string): string => {
  const line = caption.replace(/\s+/g, " ").trim();
  return !line ? id : line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1).trimEnd()}…` : line;
};
/** An open question still holds while its evidence is fresh, complete and no worse than usual. */
const stands = (one: Assessment | undefined): one is Assessment => Boolean(one && !one.weak && one.primary && one.thin.every((reason) => reason === "conflict"));

export function createTikTokService(deps: TikTokServiceDeps) {
  const { store, launcher } = deps;
  const now = deps.now ?? Date.now;
  const settings = () => deps.settings.get().settings;
  const scopeOf = (postId: string): Scope => ({ workspace: deps.workspace, creatorId: settings().creator!.id, postId });

  function draw(one: Recommendation): Recommendation {
    const to = one.threadId && one.mainBotId ? { botId: one.mainBotId, threadId: one.threadId } : null;
    if (to) deps.draw(one, to);
    return one;
  }
  const change = (id: string, edit: (one: Recommendation) => void): Recommendation => draw(store.update(id, edit)!);
  /** Ends a question without spending. A video whose ad exists is never closed this way. */
  const close = (one: Recommendation, phase: "withdrawn" | "skipped" | "snoozed" | "expired", edit?: (card: TikTokCard) => void): Recommendation => {
    store.cancelPlan(one.id);
    return change(one.id, ({ card }) => {
      card.phase = phase;
      for (const key of ["plan", "ask", "problem", "blocker"] as const) delete card[key];
      edit?.(card);
    });
  };

  async function look(): Promise<Look> {
    const { creator, goal } = settings();
    store.observe(creator!.id, await readPosts(deps.reads), now());
    const posts = store.histories(creator!.id);
    return { posts, assessments: new Map(posts.flatMap((post) => { const one = assess(post, posts, goal, now()); return one ? [[post.post.id, one]] : []; })) };
  }

  const eligibility = (postId: string): Promise<Eligibility> => {
    const { goal, markets, runDays, advertiser } = settings();
    return checkEligibility(deps.reads, { advertiserId: advertiser?.id, postId, goal, markets, endsAt: planTimes(now(), runDays).endsAt, signedIn: deps.signedIn("business") });
  };

  function money(card: TikTokCard, found: Eligibility): void {
    const { runDays } = settings();
    if (!found.ok) {
      card.phase = "finding";
      card.blocker = found.blocker;
      delete card.ask;
      return;
    }
    const { currency } = found.advertiser;
    card.phase = "asking";
    card.ask = { currency, minimum: minimumTotal(currency, runDays), precision: currencyPlaces(currency) };
    delete card.blocker;
  }

  function cardFor(known: Known, assessment: Assessment, rationale: string): Omit<TikTokCard, "recommendationId"> {
    const { creator, goal, runDays } = settings();
    const { objective, optimization, substitute } = objectiveFor(goal);
    return {
      phase: "finding", goal, account: creator!.name, runDays, rationale,
      post: { id: known.post.id, url: known.post.url, title: titleOf(known.post.caption, known.post.id), publishedAt: known.post.createdAt, durationSec: known.post.durationSec },
      observedAt: assessment.observedAt, counts: assessment.counts, evidence: assessment.evidence,
      objective: { objective, optimization, ...(substitute ? { substitute: true as const } : {}) },
    };
  }

  /** Puts a recommendation in the main bot's private chat, once. With nowhere to put it, it is held and nobody is asked. */
  function deliver(one: Recommendation, to: Destination | null): boolean {
    if (one.messageId) return true;
    if (!to) return false;
    if (one.analystBotId !== to.botId) deps.handOff(one);
    const messageId = deps.draw(one, to);
    deps.notify(store.update(one.id, (found) => { Object.assign(found, { mainBotId: to.botId, threadId: to.threadId, messageId }); })!);
    return true;
  }

  /** The questions already open, checked against fresh numbers. */
  async function review(found: Look, to: Destination | null): Promise<void> {
    for (const one of store.open()) {
      if (one.promotion) {
        if (one.card.phase === "review" && (one.card.plan?.expiresAt ?? 0) > now()) continue;
        store.cancelPlan(one.id);
        await launcher.refresh(one.id).catch(() => undefined);
        continue;
      }
      const assessment = found.assessments.get(one.scope.postId);
      const moved = one.messageId && (one.mainBotId !== to?.botId || one.threadId !== to?.threadId);
      if (one.scope.creatorId !== settings().creator?.id || moved || !stands(assessment)) close(one, "withdrawn");
      else if (one.expiresAt <= now()) {
        store.suppress(one.scope, one.card.post.title, null);
        close(one, "expired");
      } else {
        const can = await eligibility(one.scope.postId);
        if (one.card.phase === "finding") {
          if (!can.ok) change(one.id, ({ card }) => { card.blocker = can.blocker; });
          // A finding that money can now be asked for becomes a new question, at the end of the chat where it is seen.
          else if (one.messageId) close(one, "withdrawn");
          else change(one.id, ({ card }) => money(card, can));
        } else if (!can.ok && !isTemporary(can.blocker)) close(one, "withdrawn", (card) => { card.blocker = can.blocker; });
      }
    }
  }

  async function judgeAll(candidates: Array<{ known: Known; assessment: Assessment }>, analyst: string): Promise<Map<string, ModelDecision>> {
    if (!candidates.length) return new Map();
    const answer = await deps.ask(analyst, decisionPrompt(candidates.map(({ known, assessment }) => ({ assessment, caption: known.post.caption })), deps.language()));
    return readDecisions(answer, new Set(candidates.map(({ known }) => known.post.id)));
  }

  async function runScan(): Promise<{ outcome: "quiet" | "asked" | "failed"; trouble?: Trouble }> {
    const { creator, timeZone } = settings();
    if (!creator || deps.signedIn("social") !== "connected") return { outcome: "failed", trouble: "social-sign-in" };
    let found: Look;
    try {
      found = await look();
    } catch (error) {
      if (!(error instanceof TikTokError)) throw error;
      return { outcome: "failed", trouble: error.kind === "sign-in" ? "social-sign-in" : "social-unreachable" };
    }
    const to = deps.destination();
    await review(found, to);
    const analyst = deps.analyst();
    if (!analyst) return { outcome: "failed", trouble: "no-main-bot" };
    const candidates = found.posts.flatMap((known) => {
      const assessment = found.assessments.get(known.post.id);
      const scope = scopeOf(known.post.id);
      return assessment && !assessment.thin.length && !known.promoted && inWindow(known.post.createdAt, now(), timeZone)
        && !store.openFor(scope) && !store.suppressed(scope, now()) ? [{ known, assessment }] : [];
    }).sort((a, b) => (b.assessment.evidence[0]?.ratio ?? 0) - (a.assessment.evidence[0]?.ratio ?? 0));
    let answers: Map<string, ModelDecision>;
    try {
      answers = await judgeAll(candidates, analyst);
    } catch {
      return { outcome: "failed", trouble: "analysis-failed" };
    }
    let asked = 0;
    for (const { known, assessment } of candidates) {
      const judged = judge(assessment, answers.get(known.post.id));
      if (judged.decision !== "PROMOTE") continue;
      const card = cardFor(known, assessment, judged.rationale);
      money(card as TikTokCard, await eligibility(known.post.id));
      const operator = deps.settings.get().operator;
      if (!operator || !settings().on) return { outcome: "quiet" };
      if (store.create({ scope: scopeOf(known.post.id), operator, analystBotId: analyst, createdAt: now(), expiresAt: now() + QUESTION_MS, card })) asked += 1;
    }
    let held = false;
    for (const one of store.open()) if (!one.promotion && !deliver(one, to)) held = true;
    if (held) return { outcome: "failed", trouble: "no-main-bot" };
    return { outcome: asked ? "asked" : "quiet" };
  }

  let scanning: Promise<{ outcome: "quiet" | "asked" | "failed"; trouble?: Trouble }> | null = null;
  function scan(): Promise<{ outcome: "quiet" | "asked" | "failed"; trouble?: Trouble }> {
    scanning ??= runScan().then((result) => {
      deps.settings.update((config) => { config.scan = { at: now(), ...result }; });
      return result;
    }).finally(() => { scanning = null; });
    return scanning;
  }

  /** The question this person may answer, in the chat it was asked in. */
  function mine(id: string, operator: string): Outcome {
    const one = store.get(id);
    if (!one) return { ok: false, code: "not-found" };
    return one.operator === operator ? { ok: true, one } : { ok: false, code: "not-yours" };
  }
  const refuse = (code: Refusal): Outcome => ({ ok: false, code });
  const problem = (id: string, value: NonNullable<TikTokCard["problem"]>, phase?: TikTokCard["phase"]): Outcome => ({
    ok: true,
    one: change(id, ({ card }) => {
      card.problem = value;
      delete card.blocker;
      if (phase) { card.phase = phase; delete card.plan; }
    }),
  });

  /** Fresh numbers and a fresh look at the ad account. `gone` has withdrawn the question; `answered` leaves it alone,
   * because another press settled it while TikTok was being read. */
  async function recheck(one: Recommendation): Promise<{ can: Extract<Eligibility, { ok: true }> } | { gone: Recommendation } | { temporary: true } | { answered: true }> {
    const waiting = () => ["asking", "review"].includes(store.get(one.id)!.card.phase);
    let found: Look;
    try {
      found = await look();
    } catch (error) {
      if (error instanceof TikTokError) return { temporary: true };
      throw error;
    }
    if (!waiting()) return { answered: true };
    const assessment = found.assessments.get(one.scope.postId);
    if (one.scope.creatorId !== settings().creator?.id || !stands(assessment)) return { gone: close(one, "withdrawn") };
    const can = await eligibility(one.scope.postId);
    if (!waiting()) return { answered: true };
    if (can.ok) return { can };
    return isTemporary(can.blocker) ? { temporary: true } : { gone: close(one, "withdrawn", (card) => { card.blocker = can.blocker; }) };
  }

  const refusalParams = (code: string, currency: string): NonNullable<TikTokCard["problem"]>["params"] =>
    code === "below-minimum" ? { amount: `${currency} ${minimumTotal(currency, settings().runDays)}`, days: settings().runDays } : { currency };

  const sameChat = (one: Recommendation): boolean => {
    const to = deps.destination();
    return Boolean(to && one.mainBotId === to.botId && one.threadId === to.threadId);
  };

  const businessTerms = (advertiserId: string): string => `${deps.connectionName("business")}:${advertiserId}`;
  const basePlan = (one: Recommendation, times: ReturnType<typeof planTimes>) => ({
    proposalId: randomUUID(), recommendationId: one.id, ...times, workspace: deps.workspace, operator: one.operator, mainBotId: one.mainBotId!, threadId: one.threadId!,
    connections: { social: `${deps.connectionName("social")}:${one.scope.creatorId}`, business: businessTerms(settings().advertiser?.id ?? "") },
  });
  const propose = (id: string, plan: Omit<TikTokPlan, "revision" | "campaignName">, name = (revision: number) => campaignName(plan.proposalId, revision)): Outcome => {
    const stored = store.propose(plan, name);
    return { ok: true, one: change(id, ({ card }) => { card.phase = "review"; card.plan = planView(stored.plan, stored.digest); delete card.problem; delete card.blocker; }) };
  };

  /** A typed or entered total. It opens a review and authorizes nothing. */
  async function amount(id: string, text: string, operator: string): Promise<Outcome> {
    const mineNow = mine(id, operator);
    if (!mineNow.ok) return mineNow;
    const { one } = mineNow;
    if (one.promotion || (one.card.phase !== "asking" && one.card.phase !== "review") || !sameChat(one)) return refuse("closed");
    const { runDays, advertiser, markets, ages, timeZone } = settings();
    const currency = one.card.ask?.currency ?? "";
    const early = readAmount(text, currency, runDays);
    store.cancelPlan(id);
    if (!early.ok) return problem(id, { code: early.code, params: refusalParams(early.code, currency) }, "asking");
    const checked = await recheck(one);
    if ("gone" in checked) return { ok: true, one: checked.gone };
    if ("temporary" in checked) return refuse("unreachable");
    if ("answered" in checked) return refuse("closed");
    const { can } = checked;
    if (can.advertiser.id !== advertiser?.id) return refuse("closed");
    const total = readAmount(text, can.advertiser.currency, runDays);
    if (!total.ok) return problem(id, { code: total.code, params: refusalParams(total.code, can.advertiser.currency) }, "asking");
    if (overBalance(can.advertiser.balance, total.money, store.heldElsewhere(can.advertiser.id, id))) return problem(id, { code: "over-balance", params: { currency } }, "asking");
    store.audit(now(), id, operator, "amount", { total: total.money });
    return propose(id, {
      ...basePlan(one, planTimes(now(), runDays)), action: "launch", advertiser: { id: can.advertiser.id, name: can.advertiser.name },
      post: { id: one.card.post.id, url: one.card.post.url }, identity: can.identity,
      objective: can.objective.objective, optimization: can.objective.optimization, billing: can.objective.billing, substitute: can.objective.substitute,
      bid: "BID_TYPE_NO_BID", markets, locationIds: can.locationIds, ages, timeZone, total: total.money, budgetMode: "BUDGET_MODE_TOTAL",
    });
  }

  const raises = (promotion: Promotion, total: TikTokMoney): boolean => minorUnits(total) > minorUnits(promotion.total);

  /** The promotion's own ad account as it is now, before more money is asked of it. */
  async function readPayer(plan: TikTokPlan): Promise<Advertiser | TikTokBlocker> {
    try {
      const advertiser = await readAdvertiser(deps.reads, plan.advertiser.id);
      if (!advertiser) return "business-unreachable";
      if (!advertiser.active) return "advertiser-inactive";
      return advertiser.currency === plan.total.currency ? advertiser : "currency-unsupported";
    } catch (error) {
      if (error instanceof TikTokError) return "business-unreachable";
      throw error;
    }
  }
  /** The total stays as it is and the card says why. The promotion goes on, and can still be paused. */
  const keepTotal = (id: string, blocker: TikTokBlocker): Outcome => {
    if (isTemporary(blocker)) return refuse("unreachable");
    store.cancelPlan(id);
    return { ok: true, one: change(id, ({ card }) => {
      if (card.phase === "review") card.phase = card.plan?.current?.state ?? "running";
      card.blocker = blocker;
      delete card.plan;
      delete card.problem;
    }) };
  };

  /** A pause, resume or new total for a promotion that exists: another plan to confirm, never a write. */
  async function proposeChange(id: string, action: "pause" | "resume" | "budget", operator: string, text = ""): Promise<Outcome> {
    const mineNow = mine(id, operator);
    if (!mineNow.ok) return mineNow;
    if (!mineNow.one.promotion || !sameChat(mineNow.one)) return refuse("closed");
    store.cancelPlan(id);
    try {
      await launcher.refresh(id);
    } catch (error) {
      if (error instanceof TikTokError) return refuse("unreachable");
      throw error;
    }
    const one = store.get(id)!;
    const promotion = one.promotion!;
    const { phase } = one.card;
    if (!isPromotion(phase) || phase === "launching" || phase === "unresolved") return refuse("closed");
    if ((action === "pause" && phase === "paused") || (action === "resume" && phase !== "paused")) return refuse("closed");
    const { plan } = promotion;
    let total: TikTokMoney = promotion.total;
    if (action === "budget") {
      const days = Math.round((plan.endsAt - plan.startsAt) / 86_400_000);
      const read = readAmount(text, plan.total.currency, days);
      if (!read.ok) return problem(id, { code: read.code, params: read.code === "below-minimum" ? { amount: `${plan.total.currency} ${minimumTotal(plan.total.currency, days)}`, days } : { currency: plan.total.currency } });
      const paid = promotion.adId ? await readPaid(deps.reads, plan.advertiser.id, promotion.adId).catch(() => null) : null;
      const payer = raises(promotion, read.money) ? await readPayer(plan) : null;
      if (store.get(id)!.card.phase !== phase) return refuse("closed");
      if (!coversSpend(read.money, paid?.spend ?? null)) return problem(id, { code: "below-spend", params: { amount: `${plan.total.currency} ${paid!.spend}` } });
      if (typeof payer === "string") return keepTotal(id, payer);
      if (payer && overBalance(payer.balance, read.money, store.heldElsewhere(plan.advertiser.id, id))) return problem(id, { code: "over-balance", params: { currency: plan.total.currency } });
      total = read.money;
    }
    const times = planTimes(now(), 0);
    const base = basePlan(one, times);
    // The run's own dates stay: a change only has its own deadline to be confirmed. Its ad account is the promotion's own,
    // whatever the setup has chosen since for the next one.
    return propose(id, {
      ...plan, ...base, connections: { ...base.connections, business: businessTerms(plan.advertiser.id) }, startsAt: plan.startsAt, endsAt: plan.endsAt, action, total,
      current: { total: promotion.total, state: phase === "paused" ? "paused" : "running" },
    }, () => plan.campaignName);
  }

  /** The one way to TikTok's writes. `operator` is a person the route has proved, never a bot, a chat line or a routine. */
  async function confirm(id: string, asked: { proposalId: string; revision: number; digest: string }, operator: string): Promise<Outcome> {
    const mineNow = mine(id, operator);
    if (!mineNow.ok) return mineNow;
    const plan = store.openPlan(asked.proposalId, asked.revision, asked.digest, now());
    if (plan === "expired") {
      store.cancelPlan(id);
      const running = mineNow.one.promotion ? mineNow.one.card.plan?.current?.state ?? "running" : "asking";
      return problem(id, { code: "plan-expired" }, running);
    }
    if (typeof plan === "string" || plan.recommendationId !== id || plan.operator !== operator || plan.workspace !== deps.workspace) return refuse("plan-gone");
    // A running promotion can be paused or changed after TikTok Social is disconnected or another ad account is chosen.
    const sameSetup = () => plan.connections.social === `${deps.connectionName("social")}:${settings().creator?.id ?? ""}` && plan.advertiser.id === settings().advertiser?.id;
    const sameTerms = () => plan.connections.business === businessTerms(plan.advertiser.id) && sameChat(mineNow.one) && (plan.action !== "launch" || sameSetup());
    if (!sameTerms()) return refuse("plan-gone");
    const replaced = () => typeof store.openPlan(asked.proposalId, asked.revision, asked.digest, now()) === "string";
    let balance: string | null = null;
    if (plan.action === "launch") {
      const checked = await recheck(mineNow.one);
      if ("gone" in checked) return { ok: true, one: checked.gone };
      if ("temporary" in checked) return refuse("unreachable");
      if ("answered" in checked || replaced()) return refuse("plan-gone");
      const { can } = checked;
      if (can.identity.id !== plan.identity.id || can.identity.type !== plan.identity.type || can.advertiser.currency !== plan.total.currency || can.locationIds.join() !== plan.locationIds.join()) {
        store.cancelPlan(id);
        return problem(id, { code: "plan-changed" }, "asking");
      }
      balance = can.advertiser.balance;
    } else {
      if (deps.signedIn("business") !== "connected") return refuse("unreachable");
      if (plan.action === "budget" && raises(mineNow.one.promotion!, plan.total)) {
        const payer = await readPayer(plan);
        if (replaced()) return refuse("plan-gone");
        if (typeof payer === "string") return keepTotal(id, payer);
        balance = payer.balance;
      }
    }
    if (!sameTerms()) return refuse("plan-gone");
    const claimed = store.claim(plan, operator, now(), balance);
    if (claimed === "over-balance") {
      store.cancelPlan(id);
      return problem(id, { code: "over-balance", params: { currency: plan.total.currency } }, plan.current?.state ?? "asking");
    }
    if (typeof claimed === "string") return refuse("plan-gone");
    draw(claimed);
    void launcher.run(id, plan);
    return { ok: true, one: claimed };
  }

  return {
    scan, amount, proposeChange, confirm,

    /** Edit puts the amount back; cancel ends the request. Either way the old confirmation no longer works. */
    edit(id: string, operator: string): Outcome {
      const found = mine(id, operator);
      if (!found.ok) return found;
      if (found.one.card.phase !== "review" || found.one.promotion) return refuse("closed");
      store.cancelPlan(id);
      return { ok: true, one: change(id, ({ card }) => { card.phase = "asking"; delete card.plan; }) };
    },
    async cancel(id: string, operator: string): Promise<Outcome> {
      const found = mine(id, operator);
      if (!found.ok) return found;
      const { one } = found;
      if (one.card.phase !== "review") return refuse("closed");
      store.audit(now(), id, operator, "cancelled", { proposalId: one.card.plan?.proposalId, revision: one.card.plan?.revision });
      if (!one.promotion) {
        store.suppress(one.scope, one.card.post.title, null);
        return { ok: true, one: close(one, "skipped") };
      }
      store.cancelPlan(id);
      return { ok: true, one: change(id, ({ card }) => { card.phase = card.plan?.current?.state ?? "running"; delete card.plan; delete card.problem; }) };
    },
    skip(id: string, operator: string): Outcome {
      const found = mine(id, operator);
      if (!found.ok) return found;
      if (found.one.promotion || !["finding", "asking", "review"].includes(found.one.card.phase)) return refuse("closed");
      store.suppress(found.one.scope, found.one.card.post.title, null);
      return { ok: true, one: close(found.one, "skipped") };
    },
    snooze(id: string, hours: number, operator: string): Outcome {
      const found = mine(id, operator);
      if (!found.ok) return found;
      if (found.one.promotion || !["asking", "review"].includes(found.one.card.phase)) return refuse("closed");
      const until = now() + hours * HOUR;
      store.suppress(found.one.scope, found.one.card.post.title, until);
      return { ok: true, one: close(found.one, "snoozed", (card) => { card.snoozedUntil = until; }) };
    },
    /** Lets a dismissed video be asked about again: the next scan decides afresh. */
    reopen: (postId: string): boolean => Boolean(settings().creator) && store.unsuppress(scopeOf(postId)),

    /** Paid results beside the post's own totals. Reads only. */
    async report(id: string, operator: string): Promise<Outcome> {
      const found = mine(id, operator);
      if (!found.ok) return found;
      const { promotion, card, scope } = found.one;
      if (!promotion?.adId) return refuse("closed");
      try {
        if (card.phase !== "review") await launcher.refresh(id).catch(() => undefined);
        const paid = await readPaid(deps.reads, promotion.plan.advertiser.id, promotion.adId);
        const post = await readPosts(deps.reads).then((posts) => { store.observe(scope.creatorId, posts, now()); return posts.find((one) => one.id === scope.postId); }).catch(() => undefined);
        const { currency } = promotion.total;
        const follows = promotion.plan.optimization === "FOLLOWERS";
        const report: TikTokReportView = {
          at: now(), spend: paid.spend, currency, paid: { views: paid.views, focusedViews: paid.focusedViews, follows: paid.follows, interactions: paid.interactions },
          cost: { kind: follows ? "follow" : "focused-view", amount: costPer(paid.spend, follows ? paid.follows : paid.focusedViews, currency) },
          post: { views: post?.views ?? null, likes: post?.likes ?? null, comments: post?.comments ?? null, shares: post?.shares ?? null, at: post ? now() : null },
        };
        return { ok: true, one: change(id, (one) => { one.card.report = report; }) };
      } catch (error) {
        if (error instanceof TikTokError) return refuse("unreachable");
        throw error;
      }
    },
    async refresh(id: string, operator: string): Promise<Outcome> {
      const found = mine(id, operator);
      if (!found.ok) return found;
      if (!found.one.promotion || found.one.card.phase === "review") return refuse("closed");
      try {
        await launcher.refresh(id);
      } catch (error) {
        if (error instanceof TikTokError) return refuse("unreachable");
        throw error;
      }
      return { ok: true, one: store.get(id)! };
    },

    /** The questions waiting for an amount in this chat. */
    pending: (threadId: string, operator: string): Recommendation[] =>
      store.open().filter((one) => !one.promotion && one.messageId && one.threadId === threadId && one.operator === operator && (one.card.phase === "asking" || one.card.phase === "review")),
    byMessage: store.byMessage,

    /** The goal, account or audience changed: open questions were about the old one. Running ads are left alone. */
    withdrawOpen(blocker?: TikTokBlocker): void {
      for (const one of store.open()) if (!one.promotion) close(one, "withdrawn", (card) => { if (blocker) card.blocker = blocker; });
    },
    /** Looks up promotions whose last answer from TikTok was lost, until TikTok settles them. */
    async settleLost(): Promise<void> {
      for (const one of store.open()) if (one.card.phase === "unresolved") await launcher.refresh(one.id).catch(() => undefined);
    },
    dismissed: () => (settings().creator ? store.dismissed(deps.workspace, settings().creator!.id) : []),
    redraw: draw,
  };
}

export type TikTokService = ReturnType<typeof createTikTokService>;
