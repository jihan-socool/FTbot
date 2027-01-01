// A relay under everyday trouble for a long time: steady sessions, readers that stop and go, hosts that replace their
// control socket, and sessions that come and are cut every way there is.
//
//   RELAY_BIN=<program> node load/soak.ts [--minutes 60]
//
// Every message is numbered and checked where it arrives. Fails when one is lost or out of its turn, when a session that
// should last closes, when anything is left once all clients are gone, or when memory keeps growing.
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { Client, fakeHost, phoneHello, sleep, splicedPair, startTestRelay, until, type FakeHost } from "../test/helpers.ts";
import { sha256 } from "../src/wire.ts";

const at = process.argv.indexOf("--minutes");
const minutes = at >= 0 ? Number(process.argv[at + 1]) : 60;
const STEADY = 40;
const SLOW = 10;
const SIZE = 16_384;
const MiB = 1024 * 1024;

const relay = await startTestRelay();
const problems = new Map<string, number>();
const problem = (what: string) => problems.set(what, (problems.get(what) ?? 0) + 1);
const totals = { messages: 0, replaced: 0, cut: 0 };
const payload = randomBytes(SIZE);
let sending = true;
const { promise: stopped, resolve: stopSending } = Promise.withResolvers<void>();
let over = false;

/** Numbers what `from` sends and checks it at `to`. */
class Way {
  sent = 0;
  arrived = 0;
  private readonly from: Client;

  constructor(from: Client, to: Client, name: string) {
    this.from = from;
    to.ws.removeAllListeners("message");
    to.ws.on("message", (message: Buffer) => {
      if (message.length !== SIZE || message.readUInt32LE(0) !== this.arrived) problem(`${name}: a message out of its turn`);
      this.arrived += 1;
      totals.messages += 1;
    });
    to.ws.on("close", (code) => over || problem(`${name}: closed ${code}`));
  }

  send(): void {
    if (this.from.ws.bufferedAmount > 2 * MiB) return;
    const message = Buffer.from(payload);
    message.writeUInt32LE(this.sent++, 0);
    this.from.sendBinary(message);
  }
}

interface Lasting {
  host: FakeHost;
  adm: Buffer;
  phone: Client;
  ways: Way[];
}

async function lasting(name: string): Promise<Lasting> {
  const { host, phone, data, adm } = await splicedPair(relay.url, relay.key);
  return { host, adm, phone, ways: [new Way(phone, data, name), new Way(data, phone, name)] };
}

const steady = await Promise.all(Array.from({ length: STEADY }, () => lasting("a steady session")));
const slow = await Promise.all(Array.from({ length: SLOW }, () => lasting("a slow reader")));

/** Runs `step` again and again until sending stops, `everyMs` after it last ended. */
async function repeat(everyMs: number, step: (turn: number) => void | Promise<void>): Promise<void> {
  for (let turn = 0; sending; turn++) {
    await step(turn);
    await Promise.race([sleep(everyMs), stopped]);
  }
}

/** A newer control socket for the same host, whose set holds the phone, while the older one is still sending its own. */
async function replaceControl(session: Lasting): Promise<void> {
  const set = { t: "admit", set: [sha256(session.adm).toString("base64url")] };
  const newer = await Client.open(relay.url, "/v1/host");
  const old = session.host.control;
  old.send(set);
  newer.send({ t: "auth", v: 1, token: session.host.token });
  old.send(set);
  if ((await newer.json()).t !== "hello") problem("a newer control socket got no hello");
  newer.send(set);
  const { code } = await old.closedWithin(10_000);
  if (code !== 4409) problem(`a replaced control socket closed ${code}`);
  session.host.control = newer;
  totals.replaced += 1;
}

async function cutSession(turn: number): Promise<void> {
  const adm = randomBytes(32);
  const host = await fakeHost(relay.url, relay.key, [adm]);
  const phone = await phoneHello(relay.url, host.hidText, adm);
  const data = await host.acceptPhone();
  await phone.json();
  for (let n = 0; n < 20; n++) {
    phone.sendBinary(payload);
    data.sendBinary(payload);
  }
  const cuts = [
    () => phone.ws.terminate(),
    () => data.ws.terminate(),
    () => phone.ws.close(1000),
    () => data.ws.close(4001),
    () => host.admit([]),
    () => (phone.ws.terminate(), data.ws.terminate()),
    () => phone.ws.pause(),
  ];
  cuts[turn % cuts.length]!();
  await sleep(500);
  for (const client of [phone, data, host.control]) client.ws.terminate();
  totals.cut += 1;
}

const samples: Array<{ minute: number; rssMb: number; sockets: number }> = [];
const started = performance.now();
const elapsed = () => (performance.now() - started) / 60_000;
const sample = async () => {
  const rssMb = (await relay.metric("process_resident_memory_bytes")) / 1e6;
  samples.push({ minute: elapsed(), rssMb, sockets: await relay.metric("relay_sockets_open") });
};

setTimeout(() => {
  sending = false;
  stopSending();
}, minutes * 60_000);
await Promise.all([
  repeat(100, () => steady.forEach(({ ways }) => ways.forEach((way) => way.send()))),
  repeat(20, () => slow.forEach(({ ways }) => ways.forEach((way) => way.send()))),
  repeat(0, async () => {
    for (const { phone } of slow) phone.ws.pause();
    await sleep(3_000);
    for (const { phone } of slow) phone.ws.resume();
    await sleep(1_000);
  }),
  repeat(500, (turn) => replaceControl(steady[turn % STEADY]!)),
  repeat(200, cutSession),
  repeat(60_000, () => [...steady, ...slow].forEach(({ host }) => host.control.send({ t: "auth", v: 1, token: host.token }))),
  repeat(Math.min(15_000, minutes * 1_000), sample),
  repeat(300_000, () => console.log(`${elapsed().toFixed(0)} min: ${JSON.stringify(totals)}, ${samples.at(-1)?.rssMb.toFixed(0) ?? "?"} MB, problems ${JSON.stringify([...problems])}`)),
]);

const all = [...steady, ...slow];
for (const { phone } of slow) phone.ws.resume();
await until(() => all.every(({ ways }) => ways.every((way) => way.arrived === way.sent)), 60_000, "every message to arrive").catch(() => {
  for (const { ways } of all) for (const way of ways) if (way.arrived !== way.sent) problem(`${way.sent - way.arrived} messages lost`);
});
over = true;
for (const { host, phone } of all) for (const client of [phone, host.control]) client.ws.close();
await until(async () => (await relay.metric("relay_sockets_open")) === 0, 60_000, "every socket to go").catch((error: Error) => problem(error.message));
for (const gauge of ["relay_hosts_connected", "relay_sessions_pending", "relay_sessions_spliced"]) if ((await relay.metric(gauge)) !== 0) problem(`${gauge} is not 0 at the end`);

const mean = (part: typeof samples) => part.reduce((sum, { rssMb }) => sum + rssMb, 0) / part.length;
const fifth = Math.max(1, Math.floor(samples.length / 5));
const early = mean(samples.slice(fifth, 2 * fifth).length > 0 ? samples.slice(fifth, 2 * fifth) : samples);
const late = mean(samples.slice(-fifth));
if (late > early * 1.2 + 5) problem(`memory grew from ${early.toFixed(0)} to ${late.toFixed(0)} MB`);
await relay.stop().catch((error: Error) => problem(`stderr: ${error.message.slice(0, 2_000)}`));

const summary = [
  `### Relay soak: ${minutes} min`,
  "",
  "| Measure | Value |",
  "| --- | ---: |",
  `| messages checked | ${totals.messages} |`,
  `| control sockets replaced | ${totals.replaced} |`,
  `| sessions cut | ${totals.cut} |`,
  `| memory, second fifth → last fifth, MB | ${early.toFixed(0)} → ${late.toFixed(0)} |`,
  `| highest memory, MB | ${Math.max(...samples.map(({ rssMb }) => rssMb)).toFixed(0)} |`,
  `| problems | ${problems.size === 0 ? "none" : [...problems].map(([what, count]) => `${what} ×${count}`).join("; ")} |`,
].join("\n");
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
process.exit(problems.size > 0 ? 1 : 0);
