import { botCommandFolder, runBotCommand, type BotCommandEvent } from "../bot-command.ts";
import { PASS, type RouteHandler } from "./table.ts";

interface CommandBot { id: string; name: string; cwd?: string }

export interface BotCommandRouteDeps {
  /** Security: only the desktop app on the person's own computer runs a bot's command there. */
  available: boolean;
  dataDir: string;
  ownsThread(botId: string, threadId: string): boolean;
  /** The engine this conversation runs on; undefined when it is gone. */
  engineHasShell(bot: CommandBot, threadId: string): boolean | undefined;
  show(bot: CommandBot, event: BotCommandEvent): void;
}

export function createBotCommandRoutes(deps: BotCommandRouteDeps) {
  return (caller: { bot: CommandBot; threadId: string; readBody(): Promise<Record<string, unknown>> }): RouteHandler =>
    async ({ res, path, method, json }) => {
      if (method !== "POST" || path !== "/api/internal/run-command") return PASS;
      const { bot } = caller;
      if (!deps.ownsThread(bot.id, caller.threadId)) return json(res, 403, { error: "source conversation does not belong to sender" });
      if (!deps.available || deps.engineHasShell(bot, caller.threadId) !== false) {
        return json(res, 409, { error: "run_command is only for a bot on a chat-only model in the FTbot desktop app." });
      }
      const stop = new AbortController();
      res.once("close", () => { if (!res.writableEnded) stop.abort(); });
      try {
        const body = await caller.readBody();
        const result = await runBotCommand({
          command: body.command, cwd: botCommandFolder(bot, deps.dataDir), timeoutSeconds: body.timeout_seconds, signal: stop.signal,
          onEvent: (event) => deps.show(bot, event),
        });
        return json(res, 200, result);
      } catch (error) {
        const status = (error as { status?: unknown }).status;
        return json(res, typeof status === "number" ? status : 500, { error: error instanceof Error ? error.message : "could not run the command" });
      }
    };
}
