import { describe, expect, it } from "vitest";
import { frozenChanges } from "./check-legacy-mobile-frozen.mjs";

describe("the frozen legacy iPhone app", () => {
  it("refuses a change under apps/mobile/", () => {
    expect(frozenChanges(["apps/mobile/src/app/pair.tsx", "phone/apps/mobile/app/pair.tsx"])).toEqual([
      "apps/mobile/src/app/pair.tsx",
    ]);
  });

  it("lets its README point to the new app", () => {
    expect(frozenChanges(["apps/mobile/README.md"])).toEqual([]);
  });

  it("lets a labelled fix for legacy TestFlight phones through", () => {
    expect(frozenChanges(["apps/mobile/src/core/session.ts"], ["legacy-mobile-fix"])).toEqual([]);
  });

  it("does not mistake the new app or a similarly named path for it", () => {
    expect(frozenChanges(["phone/apps/mobile/lib/ftbot/rpc.ts", "apps/mobile-tools/x.ts"])).toEqual([]);
  });
});
