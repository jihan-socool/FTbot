// Security invariant: a turn the Message Center started, and any turn it hands work to, acts on a stranger's words. On
// top of what every confined turn gets (Ask, no shell, no reads outside its own folder, server/host/outside-lineage.ts)
// everything here is allow-only, so what it can make is a summary or a draft:
// - of a turn's tools only FTbot's own (fenced by route) and the engine's hooks are mounted: no connected apps, email,
//   browser, computer, phone, data or MCP servers, not even behind a card;
// - of FTbot's own routes it reaches the hand-off to a teammate, what that needs, recording what it decided, asking the person, and its own results;
// - its prompt keeps who the bot is, what it remembers and its team, and leaves out the person's profile and other work;
// - what it says never reaches the bot's other conversations, whose turns have tools and would read its words.
export const INBOUND_TOOLS: ReadonlySet<string> = new Set(["agents", "hooks"]);
export const INBOUND_PARTS: ReadonlySet<string> = new Set([
  "webhook", "coordination", "roster", "availability", "assignment", "outstanding", "teammate-questions",
  "memory", "section-context", "skill-instructions", "playbooks", "automation-reply",
]);
const ROUTES: ReadonlySet<string> = new Set([
  "POST /api/internal/coordinate-bots",
  "POST /api/internal/inbound/decision",
  "GET /api/internal/assignment-status",
  "GET /api/internal/agents",
  "GET /api/internal/room-targets",
  "POST /api/internal/options-card",
  "POST /api/internal/escalate",
  "GET /api/internal/tool-result",
  "POST /api/internal/tool-result",
  "POST /api/internal/tool-timing",
  "POST /api/internal/hook",
]);

export const INBOUND_REFUSAL = "This work came from a message a stranger sent, so it can only end in a summary or a draft. Finish what you can here and say plainly what the person would need to do.";

export function inboundRouteRefused(method: string, path: string): boolean {
  return !ROUTES.has(`${method.toUpperCase()} ${path}`);
}
