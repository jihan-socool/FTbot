import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { AGENTS_ACTION_TOOLS, agentsCallMember } from "../shared/agents-tool-names.ts";
import type { BotAbility, BotAbilityCount } from "../shared/feature-use.ts";
import { bridgedCallName } from "./agents-bridge-names.ts";
import { isRuntimeEvent } from "./thread-events.ts";

type AbilityCounts = Partial<Record<BotAbility, BotAbilityCount>>;

const FILES = /^(?:read|write|edit|multi_?edit|glob|grep|ls|(?:read|write|edit|list|search|move|copy|delete)_files?|attach_file)$/i;
const COMMANDS = /^(?:bash|shell|exec|run_command|computer_exec|vm_exec)$/i;
const ACTIONS: ReadonlyArray<[RegExp, BotAbility]> = [
  [FILES, "files"],
  [COMMANDS, "commands"],
  [/^(?:web_?search|web_?fetch|research_\w+|x_\w+)$/i, "web"],
  [/^crm_/, "customers"],
  [/^(?:memory_\w+|session_(?:read|search)|propose_team_memory)$/, "memory"],
  [/^(?:skill|skill_manage|skills_list|run_workflow|workflow_edit)$/i, "skills"],
  [/^(?:create|delete|list|manage)_triggers?$|^(?:list_trigger_events|wait_until|check_back|list_waits|cancel_wait)$/, "automations"],
  [/^(?:publish_\w+|unpublish_page|show_html|update_html|show_widget|update_widget)$/, "pages"],
  [/^(?:generate|edit)_image$/, "images"],
  [/^(?:select_computer|shared_computer|list_shared_computers)$/, "computer"],
  [/^(?:fill_login|request_sign_in)$/, "browser"],
  [/^(?:task|agent|ask_bot|delegate_bot|coordinate_bots|assignment_status|burst|list_bots|create_bot|post_to_\w+|\w+_room|list_rooms|\w+_thread|list_threads|team_activity|report_to_main_bot|raise_escalation|propose_\w+)$/i, "teammates"],
];
const SERVERS: Readonly<Record<string, BotAbility>> = { browser: "browser", computer: "computer", data: "data", device: "phone", email: "apps", composio: "apps" };
/** FTbot's own servers, as engines that name a tool `server_tool` spell them; any other bare name is the engine's own. */
const OWN_SERVER = /^(browser|computer|agents|data|device|email|composio)_(.+)$/;

/** The ability a recorded tool call counts under; null for plumbing (finding a tool, reading a long result). */
export function botAbility(title: string, input: unknown): BotAbility | null {
  const name = bridgedCallName(title, input, { serverNamed: true });
  const [server, called] = name.startsWith("mcp__")
    ? [name.split("__")[1] ?? "", name.split("__").slice(2).join("__")]
    : OWN_SERVER.exec(name)?.slice(1) ?? ["", name];
  const action = server === "agents" && (AGENTS_ACTION_TOOLS[called]?.members.length ?? 0) > 1 ? agentsCallMember(called, argumentsOf(input)) : called;
  if (server === "browser") return "browser";
  const byAction = ACTIONS.find(([pattern]) => pattern.test(action))?.[1];
  if (["", "agents", "computer"].includes(server) && byAction) return byAction;
  if (Object.hasOwn(SERVERS, server)) return SERVERS[server]!;
  if (server && server !== "agents") return "apps";
  return /^[A-Z][A-Z0-9]+_[A-Z0-9_]+$/.test(name) ? "apps" : null;
}

function argumentsOf(input: unknown): unknown {
  if (typeof input !== "string") return input;
  try { return JSON.parse(input); } catch { return undefined; }
}

async function countLog(file: string): Promise<AbilityCounts> {
  const counts: AbilityCounts = {};
  const open = new Map<string, BotAbilityCount>();
  for await (const line of createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity })) {
    if (!line.includes('"item.started"') && !line.includes('"item.completed"')) continue;
    let event: unknown;
    try { event = JSON.parse(line); } catch { continue; }
    if (!isRuntimeEvent(event) || (event.type !== "item.started" && event.type !== "item.completed") || event.itemType !== "tool") continue;
    const key = JSON.stringify([event.turnId ?? "", event.itemId ?? event.eventId]);
    if (event.type === "item.completed") {
      const started = open.get(key);
      if (started && event.ok === false) started.failed += 1;
      open.delete(key);
      continue;
    }
    const ability = botAbility(event.title ?? "", event.input);
    if (!ability) continue;
    const entry = counts[ability] ??= { count: 0, failed: 0, lastAt: 0 };
    entry.count += 1;
    entry.lastAt = Math.max(entry.lastAt, Date.parse(event.createdAt) || 0);
    open.set(key, entry);
  }
  return counts;
}

/** Counts every conversation's tool calls. A log that has not changed since the last call is not read again. */
export function createBotAbilityCounter(eventsDir: string): () => Promise<AbilityCounts> {
  let read = new Map<string, { stamp: string; counts: AbilityCounts }>();
  return async () => {
    const names = (await readdir(eventsDir).catch(() => [])).filter((name) => name.endsWith(".ndjson"));
    const next: typeof read = new Map();
    for (const name of names) {
      const file = join(eventsDir, name);
      const info = await stat(file).catch(() => null);
      if (!info) continue;
      const stamp = `${info.size}:${info.mtimeMs}`;
      const known = read.get(name);
      const counts = known?.stamp === stamp ? known.counts : await countLog(file).catch(() => null);
      if (counts) next.set(name, { stamp, counts });
    }
    read = next;
    const total: AbilityCounts = {};
    for (const { counts } of next.values()) {
      for (const [ability, entry] of Object.entries(counts) as Array<[BotAbility, BotAbilityCount]>) {
        const sum = total[ability] ??= { count: 0, failed: 0, lastAt: 0 };
        sum.count += entry.count;
        sum.failed += entry.failed;
        sum.lastAt = Math.max(sum.lastAt, entry.lastAt);
      }
    }
    return total;
  };
}
