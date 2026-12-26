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
/** Codex 0.160.1 names an MCP call by its tool alone, so FTbot's own servers' tools are known by their names there. */
const BARE_ACTIONS: ReadonlyArray<[RegExp, BotAbility]> = [
  [/^agent_browser_/, "browser"],
  [/^data_(?:sql|\w+)$/, "data"],
  [/^(?:screenshot|zoom|drag|scroll|hotkey|(?:double_|right_)?click|type_text|press_key|key_press|move_cursor|clipboard_\w+|open_url|(?:get|list)_(?:window|desktop|screen|app)\w*|(?:launch|kill)_app|bring_to_front)$/, "computer"],
];
/** What an ACP agent titles a file call, such as "Edit notes.md". */
const FILE_TITLE = /^(?:read|write|edit)\s/i;
const SERVERS: Readonly<Record<string, BotAbility>> = { browser: "browser", computer: "computer", data: "data", device: "phone", email: "apps", composio: "apps" };
const ANY_SERVER = /^(?:mcp__)?([a-z][\w-]*?)__(.+)$/i;
const OWN_SERVER = /^(browser|computer|agents|data|device|email|composio)_(.+)$/;

/** The ability a recorded tool call counts under; null for plumbing (finding a tool, reading a long result). */
export function botAbility(title: string, input: unknown): BotAbility | null {
  if (titledByCommand(title, input)) return "commands";
  const name = bridgedCallName(title, input, { serverNamed: true });
  if (/\s/.test(name)) return FILE_TITLE.test(name) ? "files" : null;
  const [, server = "", called = name] = ANY_SERVER.exec(name) ?? OWN_SERVER.exec(name) ?? [];
  const action = server === "agents" && (AGENTS_ACTION_TOOLS[called]?.members.length ?? 0) > 1 ? agentsCallMember(called, argumentsOf(input)) : called;
  if (server === "browser") return "browser";
  const named = (list: typeof ACTIONS) => list.find(([pattern]) => pattern.test(action))?.[1];
  const byAction = ["", "agents", "computer"].includes(server) ? named(ACTIONS) : undefined;
  if (byAction) return byAction;
  if (Object.hasOwn(SERVERS, server)) return SERVERS[server]!;
  if (server) return server === "agents" ? null : "apps";
  return named(BARE_ACTIONS) ?? (/^[A-Z][A-Z0-9]+_[A-Z0-9_]+$/.test(name) ? "apps" : null);
}

function argumentsOf(input: unknown): unknown {
  if (typeof input !== "string") return input;
  try { return JSON.parse(input); } catch { return undefined; }
}

/** Codex and ACP agents record a shell call under the command itself, ACP's cut at 80 characters. */
function titledByCommand(title: string, input: unknown): boolean {
  const args = argumentsOf(input);
  if (args && typeof args === "object") {
    const { command } = args as { command?: unknown };
    return typeof command === "string" && command !== "" && (command.startsWith(title) || /\s/.test(title));
  }
  return typeof input === "string" && /^\s*"command": /m.test(input) && /\s/.test(title);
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
