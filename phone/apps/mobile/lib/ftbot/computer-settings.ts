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
  latest?: string;
  available: boolean;
}

export type EngineState = "ready" | "signed-out" | "unavailable";

export function engineState(engine: ComputerEngine): EngineState {
  if (engine.snapshot.state !== "available") return "unavailable";
  return engine.snapshot.authenticated === false ? "signed-out" : "ready";
}

const pad = (value: number) => String(value).padStart(2, "0");
const day = (at: Date) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

/** The first of this month to today, as the computer's usage range takes them. */
export function monthSoFar(now: Date): { from: string; to: string } {
  return { from: day(new Date(now.getFullYear(), now.getMonth(), 1)), to: day(now) };
}

export const usageTokens = (group: UsageGroup) => group.input + group.output;

export const usageCost = (group: UsageGroup) => group.costUsd ?? group.estimatedUsd;

export async function computerEngines(client: FtbotClient, signal?: AbortSignal): Promise<ComputerEngine[]> {
  return (await client.api<{ instances: ComputerEngine[] }>("GET", "/api/instances", undefined, signal)).instances;
}

export function computerUsage(
  client: FtbotClient,
  groupBy: "bot" | "model",
  now: Date,
  signal?: AbortSignal,
): Promise<UsageReport> {
  const { from, to } = monthSoFar(now);
  return client.api<UsageReport>("GET", `/api/usage?from=${from}&to=${to}&groupBy=${groupBy}`, undefined, signal);
}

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
