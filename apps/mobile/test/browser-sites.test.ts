import { describe, expect, it } from "vitest";

import { readSignedInSites, signOutOfSite, siteDetail } from "../src/lib/browser-sites.ts";

describe("signed-in sites", () => {
  it("asks the computer about one bot's browser and lists its sites by name", async () => {
    const calls: unknown[] = [];
    const api = (async (method: string, path: string, json?: unknown) => {
      calls.push([method, path, json]);
      return { running: true, sites: [{ site: "tiktok.com", cookies: 12, storage: 1 }, { site: "amazon.com", cookies: 1, storage: 0 }] };
    }) as never;
    expect((await readSignedInSites(api, "b 1")).sites.map((site) => site.site)).toEqual(["amazon.com", "tiktok.com"]);
    await signOutOfSite(api, "b1", "tiktok.com");
    await signOutOfSite(api, "b1", null);
    expect(calls).toEqual([
      ["GET", "/api/browser-sites?bot=b%201", undefined],
      ["POST", "/api/browser-sites/sign-out", { bot: "b1", site: "tiktok.com" }],
      ["POST", "/api/browser-sites/sign-out", { bot: "b1" }],
    ]);
  });

  it("says what the browser keeps for a site", () => {
    expect(siteDetail({ site: "a", cookies: 1, storage: 0 })).toBe("1 cookie");
    expect(siteDetail({ site: "a", cookies: 3, storage: 2 })).toBe("3 cookies · saved data");
  });
});
