// The Message Center reading TikTok through a stand-in for ReLttk's local API. It shows what reaches the main bot and that
// only reads are made; how TikTok itself answers is not covered.
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InboundAccount } from "../shared/inbound-events.ts";
import { FAKE_RELTTK_TOKEN, startFakeRelttk, type FakeRelttk } from "./testing/fake-relttk.ts";
import { messageCenterPlan, ORDER, PRAISE, startMessageCenter, WAIT, type MessageCenter } from "./testing/message-center.ts";

const ACCOUNT = "7000000000000000100", VIDEO = "7300000000000000009", MESSAGE = "7643714214541166097";
let t: MessageCenter, fake: FakeRelttk, account: InboundAccount;
const connection = async () => (await t.overview()).accounts[0]!.connection;
const connected = () => expect.poll(connection, WAIT).toMatchObject({ state: "connected", lastSyncAt: expect.any(Number) });

beforeAll(async () => {
  [t, fake] = await Promise.all([startMessageCenter((bots, dataDir) => messageCenterPlan(bots, join(dataDir, "gate"))), startFakeRelttk(ACCOUNT)]);
}, 120_000);
afterAll(async () => { await fake?.close().catch(() => {}); await t?.close(); }, 60_000);

describe("TikTok through a stand-in for ReLttk", () => {
  it("wakes the main bot for a DM and a new comment, and hands the DM on", async () => {
    fake.comment("old", "from before");
    const input = { source: "relttk", accountId: ACCOUNT, name: "Test shop", videos: [{ id: VIDEO, title: "Launch" }], relttk: { port: fake.port, session: "shop" } };
    await expect(t.api("/api/inbound/accounts", "PUT", input)).rejects.toThrow(/token/);
    expect((await t.overview()).accounts).toEqual([]);
    const saved = await t.api("/api/inbound/accounts", "PUT", { ...input, token: FAKE_RELTTK_TOKEN });
    account = saved.account;
    expect(JSON.stringify([saved, await t.overview()])).not.toContain(FAKE_RELTTK_TOKEN);
    expect(statSync(join(t.dataDir, "relttk-token")).mode & 0o077).toBe(0);
    expect(fake.requests, "nothing is read before the owner starts it").toEqual([]);
    await t.api(`/api/inbound/accounts/${account.id}/start`, "POST");
    await connected();

    const sentAt = Date.now();
    fake.message(MESSAGE, ORDER);
    const order = await t.settled(MESSAGE);
    expect(order).toMatchObject({ work: "draft", topic: "quote", owner: { id: t.sales.id } });
    expect(t.turns(t.sales.id)).toHaveLength(1);
    fake.comment("new", PRAISE);
    expect((await t.settled("new")).state).toBe("archived");
    expect(await t.holding("old")).toBeUndefined();
    await expect(t.send(account.id, { type: "direct_message", eventId: "x", conversationId: "x", senderId: "x", text: "typed in" })).rejects.toThrow(/simulated/);
    console.log(`stand-in DM: run ${order.steps[0]!.run}, assignment ${order.steps[1]!.assignment}, kept ${order.originals[0]!.receivedAt - sentAt} ms after it was sent`);
  }, 90_000);

  it("reads back what came while ReLttk and FTbot were both away, with nothing twice", async () => {
    await fake.down();
    await expect.poll(async () => (await connection()).state, WAIT).toBe("retrying");
    fake.message("missed", `${PRAISE}, by message`, { pushed: false });
    await t.restart();
    await fake.up();
    await t.settled("missed");
    await connected();
    expect((await t.overview()).today).toEqual({ direct_message: 2, comment: 1 });
    expect((await connection()).gaps).toEqual([]);
    expect(new Set(fake.requests.map((line) => line.split(" ")[0]))).toEqual(new Set(["GET"]));
  }, 90_000);

  it("keeps the token and what people wrote out of the server's log, and forgets the token on removal", async () => {
    const log = t.log();
    expect(log).toContain("text=(inbound)");
    for (const secret of [FAKE_RELTTK_TOKEN, ORDER, "500 units", PRAISE]) expect(log).not.toContain(secret);
    await t.api(`/api/inbound/accounts/${account.id}`, "DELETE");
    expect(existsSync(join(t.dataDir, "relttk-token"))).toBe(false);
    const reads = fake.requests.length;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(fake.requests).toHaveLength(reads);
  }, 30_000);
});
