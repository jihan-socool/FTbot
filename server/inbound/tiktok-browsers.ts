// The TikTok logins in the bots' own browsers, which an account can be read with instead of one of its own. Security: of a
// browser only tiktok.com's cookies are asked for, and they go to ReLttk on this computer and nowhere else.
import { createHash } from "node:crypto";

import type { InboundAccount, TikTokBrowser } from "../../shared/inbound-events.ts";
import type { SiteCookie } from "../browser-sites.ts";
import type { RelttkProcess } from "./relttk-process.ts";

const SITE = "tiktok.com";

export interface BotBrowsers {
  /** Each browser whose sign-ins can be read, with the bots that use it. */
  list(): Array<{ bots: Array<{ id: string; name: string }> }>;
  /** One site's cookies in this bot's browser; null when it can't be read. */
  cookies(bot: string, site: string): Promise<SiteCookie[] | null>;
}

const loginOf = (cookies: readonly SiteCookie[] | null): string | null => cookies?.find(({ name }) => name === "sessionid")?.value ?? null;

export function createTikTokBrowsers(browsers: BotBrowsers, process: Pick<RelttkProcess, "login">) {
  const tried = new Map<string, string>(), renewing = new Set<string>();
  const cookies = (bot: string) => browsers.cookies(bot, SITE);

  return {
    cookies,
    async signedIn(): Promise<TikTokBrowser[]> {
      const found = await Promise.all(browsers.list().map(async ({ bots }) => {
        const login = loginOf(await cookies(bots[0]!.id).catch(() => null));
        return login ? [{ bot: bots[0]!.id, names: bots.map(({ name }) => name) }] : [];
      }));
      return found.flat();
    },
    /** Hands ReLttk the login that browser has now. One it already refused is not tried twice, so a browser left signed out
     * costs TikTok no requests. */
    async renew(account: InboundAccount): Promise<void> {
      const browser = account.relttk?.managed ? account.relttk.browser : undefined;
      if (!browser || renewing.has(account.id)) return;
      renewing.add(account.id);
      try {
        const held = await cookies(browser).catch(() => null), login = loginOf(held);
        if (!held || !login) return;
        const mark = createHash("sha256").update(login).digest("hex");
        if (tried.get(account.id) === mark) return;
        const answered = await new Promise<boolean>((resolve) => {
          process.login(account.accountId, (event) => {
            if (event.state === "done") resolve(true);
            else if (event.state === "failed") resolve(event.why === "signed-out" || event.why === "other-account");
          }, held);
        });
        if (answered) tried.set(account.id, mark);
      } finally {
        renewing.delete(account.id);
      }
    },
  };
}
export type TikTokBrowsers = ReturnType<typeof createTikTokBrowsers>;
