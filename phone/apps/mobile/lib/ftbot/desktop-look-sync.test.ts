import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { desktopLookFiles, REPO_ROOT } from "../../scripts/sync-desktop-looks";

describe("the desktop's avatar code on the phone", () => {
  it("is the computer's current code; run `node scripts/sync-desktop-looks.ts` after it changes", () => {
    for (const [path, text] of desktopLookFiles(REPO_ROOT)) expect(readFileSync(join(REPO_ROOT, path), "utf8"), path).toBe(text);
  });
});
