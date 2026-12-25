import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

test("customer access reaches only the fixed sidecar path, refuses bad ids, and reports save failure", async () => {
  const source = readFileSync(new URL("./companion.mjs", import.meta.url), "utf8");
  const start = source.indexOf("export async function companionCustomerAccess");
  const end = source.indexOf("\n}\n", start) + 3;
  assert.ok(start >= 0 && end > start);
  const calls = [];
  let fail = false;
  const context = vm.createContext({
    proc: {},
    companionState: () => ({ enabled: true }),
    control: async (...args) => { if (fail) throw new Error("save failed"); calls.push(args); },
  });
  vm.runInContext(source.slice(start, end).replace("export ", ""), context);
  const change = context.companionCustomerAccess;
  await change("phone-1", true);
  await change("phone-1", false);
  for (const id of ["../other", "phone?all=1", "a".repeat(65), "", undefined]) await change(id, true);
  assert.deepEqual(calls, [["POST", "/devices/phone-1/customers"], ["DELETE", "/devices/phone-1/customers"]]);
  fail = true;
  await assert.rejects(change("phone-1", true), /save failed/);
});
