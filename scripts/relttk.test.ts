import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { makeReadOnly, shown, unsafe } from "./relttk.ts";

const checkout = (config: string) => {
  const code = mkdtempSync(join(tmpdir(), "relttk-"));
  mkdirSync(join(code, "plugins"));
  for (const name of ["config.py", "browsercookies.py", "plugins/react.py"]) writeFileSync(join(code, name), name === "config.py" ? config : "");
  return code;
};

it("turns off accepting requests and takes out the plugins and the browser login reader, as often as it runs", () => {
  const code = checkout('WS_URL = ""\r\nAUTO_ACCEPT_REQUESTS = True\r\n');
  for (let run = 0; run < 2; run += 1) makeReadOnly(code);
  expect(readFileSync(join(code, "config.py"), "utf8")).toBe('WS_URL = ""\r\nAUTO_ACCEPT_REQUESTS = False\r\n');
  expect(readdirSync(join(code, "plugins"))).toEqual([]);
  expect(readdirSync(code).sort()).toEqual(["config.py", "plugins"]);
});

it("refuses a config it does not know, and a folder without ReLttk", () => {
  expect(() => makeReadOnly(checkout("ACCEPT = True\n"))).toThrow("not the reviewed one");
  expect(unsafe(checkout(""))).toContain("not set up");
});

it("shows ReLttk's own lines and the sign-in code, never a message", () => {
  for (const line of ["[lttk] connected", "[qrlogin] scan this QR", "[api] listening on http://127.0.0.1:3102", " █▀▀▀█ ▄ "]) expect(shown(line)).toBe(true);
  for (const line of ["[17:20:31] Minh (@minh): Can I order 500 units?", "second line of a message", "[17:20:31] [Group] Lan: [lttk] hi"]) expect(shown(line)).toBe(false);
});
