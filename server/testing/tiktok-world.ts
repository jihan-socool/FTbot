// One promotion service over real MCP requests to a loopback TikTok, for server/tiktok's tests. Nothing here reaches
// TikTok itself.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, vi } from "vitest";

import { FAKE_ADVERTISER, fixturePosts, startFakeTikTok, type FakeTikTok } from "./fake-tiktok.ts";
import { createTikTokGateway, signInName } from "../tiktok/gateway.ts";
import { createTikTokLauncher } from "../tiktok/launcher.ts";
import { createTikTokService, type Destination } from "../tiktok/service.ts";
import { openTikTokSettings } from "../tiktok/settings.ts";
import { openTikTokStore, type Recommendation } from "../tiktok/store.ts";

export const HOUR = 3_600_000;
export const OWNER = "owner";
export const MAIN: Destination = { botId: "main", threadId: "main-private" };

/** An AI that follows the instructions it was given, as far as the numbers in the prompt go. */
export function followsInstructions(prompt: string): string {
  const rows = JSON.parse(prompt.slice(prompt.lastIndexOf("Posts:\n") + 7)) as Array<{ postId: string; goal: string; observedAt: number; comparisons: Array<{ metric: string; ratio: number }> }>;
  return JSON.stringify(rows.map(({ postId, goal, observedAt, comparisons }) => {
    const beats = comparisons.filter((one) => one.ratio >= 1.2).map((one) => one.metric);
    const decision = beats.length > 1 ? "PROMOTE" : comparisons[0]!.ratio < 1 ? "SKIP" : "WATCH";
    return { postId, goal, observedAt, decision, metrics: beats, rationale: "It holds people longer than usual." };
  }));
}

export let fake: FakeTikTok;
export let world: ReturnType<typeof open>;
let dir: string;
let clock: number;
export const later = (ms: number): void => { clock += ms; };
export const time = (): number => clock;

function open(over: { destination?: () => Destination | null; analyst?: string; ask?: (prompt: string) => string } = {}) {
  const store = openTikTokStore(dir);
  const settings = openTikTokSettings(dir, () => "UTC");
  const tokens = { [signInName("social", "layer")]: fake.token("tt-ads-mcp-organic-social"), [signInName("business", "layer")]: fake.token("tt-ads-mcp-layer") };
  const signed = { social: "connected", business: "connected" } as Record<"social" | "business", "connected" | "not-connected" | "needs-sign-in">;
  const now = () => clock;
  const gateway = createTikTokGateway({ oauth: { accessToken: async (name) => tokens[name] ?? null, tokenRefused: async () => "ended" }, endpoint: () => "layer", now, wait: async () => undefined });
  const drawn: Array<{ to: Destination; message: string; one: Recommendation }> = [];
  const notified: string[] = [], handedOff: string[] = [], prompts: string[] = [];
  const draw = (one: Recommendation, to: Destination): string => {
    const message = one.messageId ?? `message-${drawn.filter((row) => !row.one.messageId).length + 1}`;
    drawn.push({ to, message, one: structuredClone(one) });
    return message;
  };
  const launcher = createTikTokLauncher({ store, reads: gateway, write: gateway.write, changed: (one) => { if (one.messageId) draw(one, { botId: one.mainBotId!, threadId: one.threadId! }); }, now });
  const service = createTikTokService({
    workspace: "workspace-1", store, settings, reads: gateway, launcher, now,
    signedIn: (connection) => signed[connection], connectionName: (connection) => signInName(connection, "layer"),
    destination: over.destination ?? (() => MAIN), analyst: () => over.analyst ?? "main",
    ask: async (_, prompt) => { prompts.push(prompt); return (over.ask ?? followsInstructions)(prompt); },
    draw, handOff: (one) => { handedOff.push(one.id); }, notify: (one) => { notified.push(one.id); }, changed: () => undefined,
  });
  return { store, settings, gateway, launcher, service, signed, drawn, notified, handedOff, prompts };
}

/** What a restart leaves: the same data folder, and nothing in memory. */
export function restart(over: Parameters<typeof open>[0] = {}) {
  world.store.close();
  world = open(over);
  return world;
}
export const questions = () => world.store.open().filter((one) => one.card.phase === "asking");
export const only = () => { const [one, ...rest] = world.store.open(); expect(rest).toEqual([]); return one!; };
export const card = (id: string) => world.store.get(id)!.card;

export async function askedOnce(): Promise<Recommendation> {
  await world.service.scan();
  return only();
}
export async function reviewed(amount = "50"): Promise<Recommendation> {
  const { id } = await askedOnce();
  await world.service.amount(id, amount, OWNER);
  expect(card(id).phase).toBe("review");
  return world.store.get(id)!;
}
export const approve = (one: Recommendation, over: object = {}, operator = OWNER) => {
  const { proposalId, revision, digest } = one.card.plan!;
  return world.service.confirm(one.id, { proposalId, revision, digest, ...over }, operator);
};
export async function launched(): Promise<Recommendation> {
  const one = await reviewed();
  await approve(one);
  await world.launcher.idle();
  return world.store.get(one.id)!;
}

/** Call once at the top of a test file. */
export function useTikTokWorld(): void {
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "tiktok-"));
    clock = Date.UTC(2026, 11, 20, 12);
    fake = await startFakeTikTok();
    vi.stubEnv("OMB_TIKTOK_MCP_URL", fake.url);
    fake.state.posts = fixturePosts(clock);
    world = open();
    world.settings.update((config) => {
      config.operator = OWNER;
      Object.assign(config.settings, { on: true, markets: ["US"], runDays: 2, timeZone: "UTC", creator: { id: "creator-1", name: "@fixture_studio" }, advertiser: { id: FAKE_ADVERTISER, name: "Fixture Ads", currency: "USD" } });
    });
  });
  afterEach(async () => {
    await world.launcher.idle();
    world.store.close();
    vi.unstubAllEnvs();
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  });
}
