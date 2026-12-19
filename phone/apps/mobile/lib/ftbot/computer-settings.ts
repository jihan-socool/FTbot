import type { FtbotClient } from "./client";

/** The fields of the computer's `WireInstance` (packages/phone-protocol) the Models page reads. */
export interface ComputerEngine {
  instanceId: string;
  driverKind: string;
  displayName: string;
  snapshot: { state: "available" | "unavailable"; reason?: string; authenticated?: boolean };
  models: { default: string; options: { id: string; label: string }[] };
}

/** One row of the computer's GET /api/usage: a bot, a model, or the total. */
export interface UsageGroup {
  key: string;
  label: string;
  turns: number;
  input: number;
  output: number;
  /** Part of `input` read from the provider's prompt cache. */
  cachedInput?: number;
  costUsd: number | null;
  estimatedUsd: number | null;
}

export interface UsageReport {
  groups: UsageGroup[];
  total: UsageGroup;
}

/** A line a bot added to "About me", as GET /api/profile/learned lists it. */
export interface LearnedFact {
  id: string;
  text: string;
  botName: string;
  at: number;
}

/** The computer's GET /api/updates/check. */
export interface ComputerUpdate {
  current: string;
  /** `desktop` and `managed` installs update themselves; the check then names no `latest`. */
  install: string;
  latest?: string;
  available: boolean;
}

export type EngineState = "ready" | "signed-out" | "unavailable";

export function engineState(engine: ComputerEngine): EngineState {
  if (engine.snapshot.state !== "available") return "unavailable";
  return engine.snapshot.authenticated === false ? "signed-out" : "ready";
}

export const usageTokens = (group: UsageGroup) => group.input + group.output;

export const usageCost = (group: UsageGroup) => group.costUsd ?? group.estimatedUsd;

export async function computerEngines(client: FtbotClient, signal?: AbortSignal): Promise<ComputerEngine[]> {
  return (await client.api<{ instances: ComputerEngine[] }>("GET", "/api/instances", undefined, signal)).instances;
}

export type UsageGrouping = "bot" | "model" | "day";

/** Whole local days, `from` and `to` as YYYY-MM-DD, both included. */
export interface UsageRange {
  from: string;
  to: string;
}

const localDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** The last `days` days up to today. */
export function usageRange(days: number, now = new Date()): UsageRange {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  return { from: localDay(start), to: localDay(now) };
}

export function computerUsage(
  client: FtbotClient,
  groupBy: UsageGrouping,
  range: UsageRange,
  signal?: AbortSignal,
): Promise<UsageReport> {
  const query = `groupBy=${groupBy}&from=${range.from}&to=${range.to}`;
  return client.api<UsageReport>("GET", `/api/usage?${query}`, undefined, signal);
}

export const MAX_DAY_BARS = 90;

export interface UsageBar {
  /** YYYY-MM-DD for a day, YYYY-MM for a month. */
  key: string;
  tokens: number;
  cost: number;
}

/** One bar per day of the range, or per month when it is longer than `MAX_DAY_BARS` days; empty ones count zero. */
export function usageBars(range: UsageRange, days: UsageGroup[]): UsageBar[] {
  const byDay = new Map(days.map((group) => [group.key.replace(/^day:/, ""), group]));
  const [fromYear, fromMonth, fromDate] = range.from.split("-").map(Number);
  const cursor = new Date(fromYear!, fromMonth! - 1, fromDate!);
  const all: string[] = [];
  while (localDay(cursor) <= range.to) {
    all.push(localDay(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  const monthly = all.length > MAX_DAY_BARS;
  const bars: UsageBar[] = [];
  for (const day of all) {
    const key = monthly ? day.slice(0, 7) : day;
    let bar = bars.at(-1);
    if (bar?.key !== key) {
      bar = { key, tokens: 0, cost: 0 };
      bars.push(bar);
    }
    const group = byDay.get(day);
    if (group) {
      bar.tokens += usageTokens(group);
      bar.cost += usageCost(group) ?? 0;
    }
  }
  return bars;
}

export const updatesItself = (update: ComputerUpdate) => update.install === "desktop" || update.install === "managed";

export async function learnedFacts(client: FtbotClient, signal?: AbortSignal): Promise<LearnedFact[]> {
  return (await client.api<{ learned: LearnedFact[] }>("GET", "/api/profile/learned", undefined, signal)).learned;
}

export async function forgetLearnedFact(client: FtbotClient, id: string, signal?: AbortSignal): Promise<LearnedFact[]> {
  const path = `/api/profile/learned/${encodeURIComponent(id)}/remove`;
  return (await client.api<{ learned: LearnedFact[] }>("POST", path, undefined, signal)).learned;
}

export function computerUpdate(client: FtbotClient, fresh: boolean, signal?: AbortSignal): Promise<ComputerUpdate> {
  return client.api<ComputerUpdate>("GET", fresh ? "/api/updates/check?fresh=1" : "/api/updates/check", undefined, signal);
}
