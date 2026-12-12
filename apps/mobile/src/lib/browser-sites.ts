import type { Api } from "./bot-settings.ts";

export interface SignedInSite {
  site: string;
  cookies: number;
  storage: number;
}

export interface SignedInSites {
  running: boolean;
  sites: SignedInSite[];
}

const sorted = (reply: SignedInSites): SignedInSites => ({
  running: reply.running === true,
  sites: [...(Array.isArray(reply.sites) ? reply.sites : [])].sort((a, b) => a.site.localeCompare(b.site)),
});

export async function readSignedInSites(api: Api, botId: string): Promise<SignedInSites> {
  return sorted(await api<SignedInSites>("GET", `/api/browser-sites?bot=${encodeURIComponent(botId)}`));
}

export async function signOutOfSite(api: Api, botId: string, site: string | null): Promise<SignedInSites> {
  return sorted(await api<SignedInSites>("POST", "/api/browser-sites/sign-out", site ? { bot: botId, site } : { bot: botId }));
}

export const siteDetail = ({ cookies, storage }: SignedInSite): string =>
  [cookies ? `${cookies} cookie${cookies === 1 ? "" : "s"}` : null, storage ? "saved data" : null].filter(Boolean).join(" · ");
