// The TikTok logins in the bots' own browsers, which an account can be read with instead of one of its own. Security: of a
// browser only tiktok.com's cookies are asked for, and they go to ReLttk on this computer and nowhere else.
import { createHash } from "node:crypto";

import type { InboundAccount, TikTokBrowser } from "../../shared/inbound-events.ts";
import type { SiteCookie } from "../browser-sites.ts";
import type { RelttkLoginEvent, RelttkProcess } from "./relttk-process.ts";

const SITE = "tiktok.com";

export interface BotBrowsers {
  /** Each browser whose sign-ins can be read, with the bots that use it. */
  list(): Array<{ bots: Array<{ id: string; name: string }> }>;
  /** One site's cookies in this bot's browser; null when it can't be read. */
  cookies(bot: string, site: string): Promise<SiteCookie[] | null>;
  /** Told a bot each time a browser it uses connects to this site. */
  visited(site: string, listener: (bot: string) => void): void;
}

const loginOf = (cookies: readonly SiteCookie[] | null): string | null => cookies?.find(({ name }) => name === "sessionid")?.value ?? null;

export function createTikTokBrowsers(browsers: BotBrowsers, process: Pick<RelttkProcess, "login">) {
  const tried = new Map<string, string>(), renewing = new Set<string>();
  const cookies = (bot: string) => browsers.cookies(bot, SITE);
  type Ended = Extract<RelttkLoginEvent, { state: "done" | "failed" }>;
  const signIn = (expect: string, held: readonly SiteCookie[]) => new Promise<Ended>((resolve) => {
    process.login(expect, (event) => { if (event.state === "done" || event.state === "failed") resolve(event); }, held);
  });

  return {
    cookies,
    visited: (listener: (bot: string) => void) => browsers.visited(SITE, listener),
    /** The account number this bot's browser is signed in to; "" when TikTok's cookies don't say, null when it is to none. */
    async accountIn(bot: string): Promise<string | null> {
      const held = await cookies(bot).catch(() => null);
      if (!loginOf(held)) return null;
      return /^(\d+)(?::|%3A)/i.exec(held!.find(({ name }) => name === "multi_sids")?.value ?? "")?.[1] ?? "";
    },
    async connect(bot: string): Promise<Ended> {
      const held = await cookies(bot).catch(() => null);
      return held ? signIn("", held) : { state: "failed", why: "browser" };
    },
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
        const ended = await signIn(account.accountId, held);
        if (ended.state === "done" || ["signed-out", "other-account"].includes(ended.why)) tried.set(account.id, mark);
      } finally {
        renewing.delete(account.id);
      }
    },
  };
}
export type TikTokBrowsers = ReturnType<typeof createTikTokBrowsers>;
