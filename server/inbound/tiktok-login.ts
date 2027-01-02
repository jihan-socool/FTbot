// Signing in to a TikTok account by scanning its code (ReLttk's own flow, relttk/driver.py), or with the login a bot's browser
// has. One at a time: starting another ends the one before. What a login holds stays in ReLttk's folder; only the steps shown to the person are here.
import { randomUUID } from "node:crypto";

import { TIKTOK_LOGIN_FAILURES, type InboundAccount, type TikTokLogin, type TikTokLoginAnswer, type TikTokLoginFailure, type TikTokLoginStep } from "../../shared/inbound-events.ts";
import type { SiteCookie } from "../browser-sites.ts";
import { InboundError } from "./listener.ts";
import type { RelttkLoginEvent, RelttkProcess } from "./relttk-process.ts";

/** A window left open must not keep asking TikTok for long: a code itself lasts a few minutes. */
const LONGEST_MS = 10 * 60_000;

export interface TikTokAccount { accountId: string; username: string; name: string; /** The bot whose browser the login is. */ browser?: string }
export interface TikTokLoginDeps {
  process: Pick<RelttkProcess, "login">;
  /** The TikTok cookies in this bot's browser; null when it can't be read. */
  cookies(bot: string): Promise<SiteCookie[] | null>;
  /** Takes the account in, or finds it here already. */
  connect(found: TikTokAccount): { account: InboundAccount; known: boolean };
  changed(): void;
  longestMs?: number;
}
export type TikTokLogins = ReturnType<typeof createTikTokLogins>;

const failure = (why: string): TikTokLoginFailure => TIKTOK_LOGIN_FAILURES.find((one) => one === why) ?? "unexpected";

export function createTikTokLogins({ process, cookies, connect, changed, longestMs = LONGEST_MS }: TikTokLoginDeps) {
  let now: { login: TikTokLogin; running: ReturnType<RelttkProcess["login"]> | null; timer: ReturnType<typeof setTimeout> } | null = null;

  function stepOf(event: RelttkLoginEvent, browser: string | undefined): TikTokLoginStep {
    switch (event.state) {
      case "fetching": return { state: "preparing", fetching: true };
      case "scan": return { state: "scan", qr: event.qr };
      case "verify": return event.ask === "method" ? { state: "verify", ask: "method", methods: event.methods } : event.ask === "code" ? { state: "verify", ask: "code", to: event.to } : { state: "verify", ask: "password" };
      case "failed":
        if (event.why === "expired") return { state: "expired" };
        return { state: "failed", why: failure(event.why), ...(event.username ? { username: event.username } : {}) };
      case "done": {
        const { account, known } = connect({ accountId: event.userId, username: event.username, name: event.name || event.username || event.userId, ...(browser ? { browser } : {}) });
        return { state: "connected", account: account.id, name: account.name, username: event.username, known };
      }
      default: return event;
    }
  }

  function end(): void {
    clearTimeout(now?.timer);
    now?.running?.cancel();
    now = null;
  }
  const of = (id: string) => (now?.login.id === id ? now : null) ?? (() => { throw new InboundError("This sign-in is over.", 404); })();

  return {
    /** `again`: the account to sign in to again; any other is refused. `browser`: the bot whose browser's login to use. */
    begin(again?: InboundAccount, browser?: string): TikTokLogin {
      end();
      const id = randomUUID();
      const set = (step: TikTokLoginStep) => {
        if (now?.login.id !== id) return;
        now.login = { id, ...step };
        changed();
      };
      const mine = { login: { id, state: "preparing", fetching: false } as TikTokLogin, running: null as ReturnType<RelttkProcess["login"]> | null, timer: setTimeout(() => {
        if (["connected", "expired", "failed"].includes(mine.login.state)) return;
        mine.running?.cancel();
        set({ state: "expired" });
      }, longestMs) };
      mine.timer.unref?.();
      now = mine;
      const sign = (held?: readonly SiteCookie[]) => {
        mine.running = process.login(again?.accountId ?? "", (event) => {
          if (now !== mine) return;
          try { set(stepOf(event, browser)); } catch { set({ state: "failed", why: "unexpected" }); }
        }, held);
      };
      if (!browser) sign();
      else void cookies(browser).then((held) => { if (now === mine) { if (held) sign(held); else set({ state: "failed", why: "browser" }); } }, () => set({ state: "failed", why: "browser" }));
      return mine.login;
    },
    get: (id: string): TikTokLogin => of(id).login,
    answer(id: string, answer: TikTokLoginAnswer): TikTokLogin {
      const mine = of(id), { login } = mine, given = Object.keys(answer)[0]!;
      const fits = login.state === "verify" && (login.ask === "method" ? "method" in answer && answer.method < login.methods.length : login.ask === "code" ? "code" in answer || "resend" in answer : "password" in answer);
      if (!fits) throw new InboundError(`TikTok is not asking for a ${given} now.`, 409);
      mine.login = { id, state: "checking" };
      mine.running!.answer("method" in answer ? String(answer.method) : "resend" in answer ? "resend" : "code" in answer ? answer.code : answer.password);
      changed();
      return mine.login;
    },
    cancel(id: string): void { of(id); end(); },
    end,
  };
}
