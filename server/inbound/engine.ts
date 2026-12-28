import type { ProviderInstance, ProviderSnapshot } from "../contracts.ts";
import { claudeCliSupports, parseClaudeCliVersion } from "../drivers/claude.ts";

/** Why a bot's AI cannot take a stranger's words now, in words for the person; null when it can. */
export function inboundEngineProblem(botName: string, instance: Pick<ProviderInstance, "driverKind"> & { adapter: { capabilities: { guestTurns?: "confined" } } } | null | undefined, snapshot: ProviderSnapshot | undefined | null): string | null {
  if (!instance) return `${botName} has no AI to work with. Choose one in its settings.`;
  if (instance.adapter.capabilities.guestTurns !== "confined") return `${botName}'s AI can't work without access to this computer, so it can't read messages from strangers. Give ${botName} a Claude, ChatGPT or OpenAI-compatible model.`;
  if (snapshot?.state === "unavailable") return snapshot.reason ? `${botName}'s AI is not ready: ${snapshot.reason}` : `${botName}'s AI is not ready.`;
  if (snapshot?.authenticated === false) return `${botName}'s AI is signed out. Sign in to it again.`;
  const version = instance.driverKind === "claudeAgent" && snapshot?.version ? parseClaudeCliVersion(snapshot.version) : null;
  if (version && !claudeCliSupports(version, "--restricted")) return `${botName}'s Claude Code is too old to read messages from strangers safely. Update Claude Code.`;
  return null;
}
