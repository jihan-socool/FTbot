// The Node relay against the program RELAY_BIN names, on this machine with the same traffic, taking turns.
//
//   RELAY_BIN=<program> node load/compare.ts [--seconds 30] [--trials 3]
//
// Fails when a message is lost or arrives out of its turn at the receiving end, a session closes, or the program:
// - needs more than half the Node relay's steady memory for one session;
// - delivers less than 95% of its throughput;
// - with 100 sessions, uses more than 110% of its CPU or takes more than 110% of its p99.
// One session costs too little CPU and time to tell the two apart, so there those are only reported.
import { execFile } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

interface Summary {
  hosts: number;
  sessions: number;
  deliveredMbps: number;
  lost: number;
  misplaced: number;
  relayCpuCores: number;
  relayRssMbSteady: number;
  relayRssMbPeak: number;
  latencyMs: { p50: number; p99: number };
  errors: Record<string, number>;
}

const run = promisify(execFile);
const program = process.env.RELAY_BIN;
if (!program) throw new Error("RELAY_BIN must name the relay program to compare");

const option = (name: string, fallback: number) => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? Number(process.argv[at + 1]) : fallback;
};
const seconds = option("seconds", 30);
const trials = option("trials", 3);
const WORKLOADS = [
  { name: "1 host, 1 session, 1 Mbit/s", hosts: 1, sessions: 1, mbps: 1 },
  { name: "1,000 hosts, 100 sessions, 50 Mbit/s", hosts: 1_000, sessions: 100, mbps: 50 },
];

async function measure(relayBin: string, { hosts, sessions, mbps }: (typeof WORKLOADS)[number]): Promise<Summary> {
  const args = { hosts, sessions, mbps, seconds, workers: 1, size: 16_384 };
  const { stdout } = await run(
    process.execPath,
    ["--disable-warning=ExperimentalWarning", fileURLToPath(new URL("load.ts", import.meta.url)), ...Object.entries(args).flatMap(([name, value]) => [`--${name}`, String(value)])],
    { env: { ...process.env, RELAY_BIN: relayBin }, maxBuffer: 16 * 1024 * 1024 },
  );
  return JSON.parse(stdout.slice(stdout.indexOf("\n{") + 1));
}

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
const problems: string[] = [];
const lines = [`### Relay: Node and Go, median of ${trials} × ${seconds} s`, "", "| Workload | Measure | Node | Go |", "| --- | --- | ---: | ---: |"];
for (const workload of WORKLOADS) {
  const node: Summary[] = [];
  const go: Summary[] = [];
  for (let trial = 0; trial < trials; trial++) {
    node.push(await measure("", workload));
    go.push(await measure(program, workload));
  }
  for (const [name, runs] of [["Node", node], ["Go", go]] as const) {
    for (const { hosts, sessions, lost, misplaced, errors } of runs) {
      if (hosts !== workload.hosts || sessions !== workload.sessions || lost > 0 || misplaced > 0 || Object.keys(errors).length > 0) {
        problems.push(`${name}, ${workload.name}: ${hosts} hosts, ${sessions} sessions, ${lost} lost, ${misplaced} misplaced, ${JSON.stringify(errors)}`);
      }
    }
  }
  const both = (pick: (summary: Summary) => number) => [median(node.map(pick)), median(go.map(pick))] as const;
  const steady = both((summary) => summary.relayRssMbSteady);
  const delivered = both((summary) => summary.deliveredMbps);
  const cpu = both((summary) => summary.relayCpuCores);
  const p99 = both((summary) => summary.latencyMs.p99);
  const rows: Array<[string, readonly [number, number]]> = [
    ["steady memory, MB", steady],
    ["peak memory, MB", both((summary) => summary.relayRssMbPeak)],
    ["CPU, cores", cpu],
    ["delivered, Mbit/s", delivered],
    ["p50, ms", both((summary) => summary.latencyMs.p50)],
    ["p99, ms", p99],
  ];
  for (const [measure, [nodeValue, goValue]] of rows) lines.push(`| ${workload.name} | ${measure} | ${nodeValue} | ${goValue} |`);
  if (workload.sessions === 1 && !(steady[1] > 0 && steady[1] <= steady[0] / 2)) problems.push(`one session: ${steady[1]} MB steady, not half of ${steady[0]} MB`);
  if (workload.sessions >= 100) {
    for (const [what, [nodeValue, goValue]] of [["CPU cores", cpu], ["ms p99", p99]] as const) {
      if (!(goValue > 0 && goValue <= nodeValue * 1.1)) problems.push(`${workload.name}: ${goValue} ${what}, over 110% of ${nodeValue}`);
    }
  }
  if (!(delivered[1] >= delivered[0] * 0.95 && delivered[1] > 0)) problems.push(`${workload.name}: ${delivered[1]} Mbit/s delivered, under 95% of ${delivered[0]}`);
}
console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
for (const problem of problems) console.error(`FAIL ${problem}`);
process.exit(problems.length > 0 ? 1 : 0);
