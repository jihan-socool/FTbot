// What TikTok promotion remembers across restarts: posts and their numbers over time, one recommendation per question,
// every plan revision, the money held for it, and an audit line for each thing a person approved. No credential is here.
import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { TikTokCard, TikTokMoney, TikTokPhase } from "../../shared/tiktok.ts";
import type { Observation, PostHistory, TikTokPost } from "./metrics.ts";
import { minorUnits, overBalance } from "./money.ts";
import { planDigest, type TikTokPlan } from "./plan.ts";

export interface Scope { workspace: string; creatorId: string; postId: string }

export type StepName = "campaign" | "ad-group" | "ad" | "verify" | "enable-ad" | "enable-ad-group" | "enable-campaign" | "pause" | "resume" | "budget";
export interface Step { name: StepName; status: "sending" | "done" | "refused" | "uncertain"; at: number; id?: string }

export interface Promotion {
  /** The confirmed launch plan; a budget change replaces only `total`. */
  plan: TikTokPlan;
  total: TikTokMoney;
  steps: Step[];
  /** A confirmed pause, resume or budget change that has not settled. */
  change?: TikTokPlan;
  campaignId?: string;
  adGroupId?: string;
  adId?: string;
}

export interface Recommendation {
  id: string;
  scope: Scope;
  operator: string;
  /** The bot whose AI judged it; it hands over this record's ID, never the question. */
  analystBotId: string;
  mainBotId?: string;
  threadId?: string;
  messageId?: string;
  createdAt: number;
  /** An unanswered question ends here. */
  expiresAt: number;
  card: TikTokCard;
  promotion?: Promotion;
}

const OPEN = new Set<TikTokPhase>(["finding", "asking", "review", "launching", "in-review", "running", "paused", "rejected", "unresolved"]);
export const isOpen = (phase: TikTokPhase): boolean => OPEN.has(phase);
/** Money or an ad may already be out there, so only TikTok's own state moves it on. */
export const isPromotion = (phase: TikTokPhase): boolean => phase === "launching" || phase === "in-review" || phase === "running" || phase === "paused" || phase === "rejected" || phase === "unresolved";

export type ClaimRefusal = "missing" | "expired" | "superseded" | "changed" | "reserved" | "over-balance";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS posts (creator TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, promoted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (creator, id));
CREATE TABLE IF NOT EXISTS observations (creator TEXT NOT NULL, post_id TEXT NOT NULL, at INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (creator, post_id, at));
CREATE TABLE IF NOT EXISTS recommendations (id TEXT PRIMARY KEY, scope TEXT NOT NULL, open INTEGER NOT NULL, phase TEXT NOT NULL, created_at INTEGER NOT NULL, json TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_question ON recommendations(scope) WHERE open = 1;
CREATE TABLE IF NOT EXISTS suppressed (scope TEXT PRIMARY KEY, post_id TEXT NOT NULL, title TEXT NOT NULL, until INTEGER);
CREATE TABLE IF NOT EXISTS plans (proposal_id TEXT NOT NULL, revision INTEGER NOT NULL, recommendation_id TEXT NOT NULL, status TEXT NOT NULL, expires_at INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (proposal_id, revision));
CREATE UNIQUE INDEX IF NOT EXISTS one_open_plan ON plans(recommendation_id) WHERE status = 'open';
CREATE TABLE IF NOT EXISTS reservations (recommendation_id TEXT PRIMARY KEY, scope TEXT NOT NULL, advertiser TEXT NOT NULL, currency TEXT NOT NULL, amount TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS one_reservation ON reservations(scope);
CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, recommendation_id TEXT NOT NULL, actor TEXT NOT NULL, event TEXT NOT NULL, json TEXT NOT NULL);
`;
const KEEP_OBSERVATIONS_MS = 120 * 86_400_000;

const scopeKey = (scope: Scope): string => JSON.stringify([scope.workspace, scope.creatorId, scope.postId]);
const more = (a: TikTokMoney, b: TikTokMoney): TikTokMoney => (minorUnits(a) >= minorUnits(b) ? a : b);

export function openTikTokStore(dataDir: string) {
  const file = dataDir === ":memory:" ? ":memory:" : join(dataDir, "tiktok.db");
  if (file !== ":memory:") {
    mkdirSync(dirname(file), { recursive: true });
    closeSync(openSync(file, "a", 0o600));
    chmodSync(file, 0o600);
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(SCHEMA);
  const json = <T>(row: unknown): T => JSON.parse((row as { json: string }).json) as T;
  const transaction = <T>(run: () => T): T => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = run();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  const get = (id: string): Recommendation | undefined => {
    const row = db.prepare("SELECT json FROM recommendations WHERE id = ?").get(id);
    return row ? json<Recommendation>(row) : undefined;
  };
  const write = (one: Recommendation): Recommendation => {
    db.prepare("UPDATE recommendations SET open = ?, phase = ?, json = ? WHERE id = ?").run(isOpen(one.card.phase) ? 1 : 0, one.card.phase, JSON.stringify(one), one.id);
    return one;
  };
  const audit = (at: number, recommendationId: string, actor: string, event: string, detail: Record<string, unknown> = {}): void => {
    db.prepare("INSERT INTO audit (at, recommendation_id, actor, event, json) VALUES (?, ?, ?, ?, ?)").run(at, recommendationId, actor, event, JSON.stringify(detail));
  };
  const heldElsewhere = (advertiserId: string, recommendationId: string): bigint => {
    const rows = db.prepare("SELECT currency, amount FROM reservations WHERE advertiser = ? AND recommendation_id <> ?").all(advertiserId, recommendationId) as unknown as TikTokMoney[];
    return rows.reduce((sum, money) => sum + minorUnits(money), 0n);
  };
  const closePlans = (recommendationId: string, status: "superseded" | "cancelled"): void => {
    db.prepare("UPDATE plans SET status = ? WHERE recommendation_id = ? AND status = 'open'").run(status, recommendationId);
  };

  return {
    get, audit,

    /** Keeps this read of the account's posts, one observation each. */
    observe(creatorId: string, posts: readonly TikTokPost[], at: number): void {
      transaction(() => {
        for (const { id, url, caption, createdAt, durationSec, ...numbers } of posts) {
          db.prepare("INSERT INTO posts (creator, id, json) VALUES (?, ?, ?) ON CONFLICT(creator, id) DO UPDATE SET json = excluded.json").run(creatorId, id, JSON.stringify({ id, url, caption, createdAt, durationSec }));
          db.prepare("INSERT OR REPLACE INTO observations (creator, post_id, at, json) VALUES (?, ?, ?, ?)").run(creatorId, id, at, JSON.stringify({ postId: id, at, ...numbers }));
        }
        db.prepare("DELETE FROM observations WHERE at < ?").run(at - KEEP_OBSERVATIONS_MS);
      });
    },

    histories(creatorId: string): Array<PostHistory & { post: Pick<TikTokPost, "id" | "url" | "caption" | "createdAt" | "durationSec"> }> {
      const seen = new Map<string, Observation[]>();
      for (const row of db.prepare("SELECT json FROM observations WHERE creator = ? ORDER BY at").all(creatorId)) {
        const one = json<Observation>(row);
        const list = seen.get(one.postId);
        if (list) list.push(one); else seen.set(one.postId, [one]);
      }
      return db.prepare("SELECT json, promoted FROM posts WHERE creator = ?").all(creatorId).map((row) => {
        const post = json<Pick<TikTokPost, "id" | "url" | "caption" | "createdAt" | "durationSec">>(row);
        return { post, seen: seen.get(post.id) ?? [], promoted: (row as { promoted: number }).promoted === 1 };
      });
    },

    /** One open recommendation per workspace, creator and post: null when there already is one. */
    create(input: Omit<Recommendation, "id" | "card"> & { card: Omit<TikTokCard, "recommendationId"> }): Recommendation | null {
      const id = randomUUID();
      const one: Recommendation = { ...input, id, card: { ...input.card, recommendationId: id } };
      const done = db.prepare("INSERT INTO recommendations (id, scope, open, phase, created_at, json) VALUES (?, ?, 1, ?, ?, ?) ON CONFLICT DO NOTHING").run(id, scopeKey(one.scope), one.card.phase, one.createdAt, JSON.stringify(one));
      return done.changes ? one : null;
    },

    /** Reads, changes and writes a recommendation in one step. */
    update(id: string, change: (one: Recommendation) => void): Recommendation | undefined {
      return transaction(() => {
        const one = get(id);
        if (!one) return undefined;
        change(one);
        return write(one);
      });
    },

    open: (): Recommendation[] => db.prepare("SELECT json FROM recommendations WHERE open = 1 ORDER BY created_at, id").all().map((row) => json<Recommendation>(row)),
    openFor: (scope: Scope): Recommendation | undefined => {
      const row = db.prepare("SELECT json FROM recommendations WHERE scope = ? AND open = 1").get(scopeKey(scope));
      return row ? json<Recommendation>(row) : undefined;
    },
    byMessage: (messageId: string): Recommendation | undefined => {
      const row = db.prepare("SELECT json FROM recommendations WHERE json_extract(json, '$.messageId') = ?").get(messageId);
      return row ? json<Recommendation>(row) : undefined;
    },

    /** Not asked about again before `until`, or ever while it is null. */
    suppress(scope: Scope, title: string, until: number | null): void {
      db.prepare("INSERT OR REPLACE INTO suppressed (scope, post_id, title, until) VALUES (?, ?, ?, ?)").run(scopeKey(scope), scope.postId, title, until);
    },
    unsuppress: (scope: Scope): boolean => db.prepare("DELETE FROM suppressed WHERE scope = ?").run(scopeKey(scope)).changes > 0,
    suppressed(scope: Scope, now: number): boolean {
      const row = db.prepare("SELECT until FROM suppressed WHERE scope = ?").get(scopeKey(scope)) as { until: number | null } | undefined;
      return Boolean(row && (row.until === null || row.until > now));
    },
    dismissed: (workspace: string, creatorId: string): Array<{ postId: string; title: string }> =>
      db.prepare("SELECT post_id AS postId, title, scope FROM suppressed WHERE until IS NULL").all()
        .map((row) => row as { postId: string; title: string; scope: string })
        .filter((row) => row.scope === scopeKey({ workspace, creatorId, postId: row.postId })).map(({ postId, title }) => ({ postId, title })),

    /** Stores a plan revision and retires the one before it, so an older confirmation can no longer pass. */
    propose(plan: Omit<TikTokPlan, "revision" | "campaignName">, name: (revision: number) => string): { plan: TikTokPlan; digest: string } {
      return transaction(() => {
        closePlans(plan.recommendationId, "superseded");
        const last = db.prepare("SELECT MAX(revision) AS revision FROM plans WHERE recommendation_id = ?").get(plan.recommendationId) as { revision: number | null };
        const revision = (last.revision ?? 0) + 1;
        const full: TikTokPlan = { ...plan, revision, campaignName: name(revision) };
        const stored = JSON.stringify(full);
        db.prepare("INSERT INTO plans (proposal_id, revision, recommendation_id, status, expires_at, json) VALUES (?, ?, ?, 'open', ?, ?)").run(full.proposalId, revision, full.recommendationId, full.expiresAt, stored);
        return { plan: full, digest: planDigest(stored) };
      });
    },

    cancelPlan: (recommendationId: string): void => closePlans(recommendationId, "cancelled"),

    /** The open plan by its ID, revision and digest, without taking it. */
    openPlan(proposalId: string, revision: number, digest: string, now: number): TikTokPlan | ClaimRefusal {
      const row = db.prepare("SELECT status, expires_at AS expiresAt, json FROM plans WHERE proposal_id = ? AND revision = ?").get(proposalId, revision) as { status: string; expiresAt: number; json: string } | undefined;
      if (!row) return "missing";
      if (row.status !== "open") return "superseded";
      if (planDigest(row.json) !== digest) return "changed";
      return row.expiresAt <= now ? "expired" : json<TikTokPlan>(row);
    },

    /** Takes the plan and holds its money in one transaction: of two confirmations, one gets it. Every write follows this.
     * `balance` is what the ad account had left just now, for a plan that asks for more money; null compares nothing. */
    claim(plan: TikTokPlan, actor: string, now: number, balance: string | null): Recommendation | ClaimRefusal {
      return transaction(() => {
        const one = get(plan.recommendationId);
        if (!one || one.card.phase !== "review") return "superseded";
        const scope = scopeKey(one.scope);
        const held = db.prepare("SELECT recommendation_id AS id FROM reservations WHERE scope = ?").get(scope) as { id: string } | undefined;
        if (held && held.id !== one.id) return "reserved";
        if (overBalance(balance, plan.total, heldElsewhere(plan.advertiser.id, one.id))) return "over-balance";
        const taken = db.prepare("UPDATE plans SET status = 'claimed' WHERE proposal_id = ? AND revision = ? AND status = 'open' AND expires_at > ?").run(plan.proposalId, plan.revision, now);
        if (!taken.changes) return "superseded";
        const hold = plan.action === "budget" && one.promotion ? more(plan.total, one.promotion.total) : plan.total;
        if (plan.action === "launch" || plan.action === "budget") {
          db.prepare("INSERT OR REPLACE INTO reservations (recommendation_id, scope, advertiser, currency, amount) VALUES (?, ?, ?, ?, ?)").run(one.id, scope, plan.advertiser.id, hold.currency, hold.amount);
        }
        audit(now, one.id, actor, "confirmed", { proposalId: plan.proposalId, revision: plan.revision, action: plan.action, advertiserId: plan.advertiser.id, postId: plan.post.id, total: plan.total, startsAt: plan.startsAt, endsAt: plan.endsAt });
        one.card.phase = "launching";
        delete one.card.problem;
        if (plan.action === "launch") {
          one.promotion = { plan, total: plan.total, steps: [] };
          db.prepare("UPDATE posts SET promoted = 1 WHERE creator = ? AND id = ?").run(one.scope.creatorId, one.scope.postId);
        } else {
          one.promotion!.change = plan;
        }
        return write(one);
      });
    },

    reservation(recommendationId: string): TikTokMoney | undefined {
      return db.prepare("SELECT currency, amount FROM reservations WHERE recommendation_id = ?").get(recommendationId) as TikTokMoney | undefined;
    },
    hold(recommendationId: string, money: TikTokMoney): void {
      db.prepare("UPDATE reservations SET currency = ?, amount = ? WHERE recommendation_id = ?").run(money.currency, money.amount, recommendationId);
    },
    /** The run is over, or TikTok shows that nothing can spend. `neverRan`: the post's totals hold no paid views. */
    release(one: Recommendation, neverRan = false): void {
      db.prepare("DELETE FROM reservations WHERE recommendation_id = ?").run(one.id);
      if (neverRan) db.prepare("UPDATE posts SET promoted = 0 WHERE creator = ? AND id = ?").run(one.scope.creatorId, one.scope.postId);
    },
    /** Held for this ad account's other videos, in smallest units. */
    heldElsewhere,

    auditFor: (recommendationId: string): Array<{ at: number; actor: string; event: string; detail: Record<string, unknown> }> =>
      db.prepare("SELECT at, actor, event, json FROM audit WHERE recommendation_id = ? ORDER BY seq").all(recommendationId)
        .map((row) => { const one = row as { at: number; actor: string; event: string }; return { at: one.at, actor: one.actor, event: one.event, detail: json(row) }; }),

    close: () => db.close(),
  };
}

export type TikTokStore = ReturnType<typeof openTikTokStore>;
