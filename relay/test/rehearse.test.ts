// The rehearsal works under a real deployment's names, so it must not start where one exists. Stand-ins for `docker` and
// `sudo` record what it asks for.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { RELAY_DIR } from "./helpers.ts";

const PATHS = ["/opt/ftbot-relay", "/etc/ftbot-relay", "/etc/systemd/system/ftbot-relay.service", "/usr/local/bin/ftbot-relay"];

function rehearse(docker: string) {
  const root = mkdtempSync(join(tmpdir(), "rehearse-"));
  try {
    const bin = join(root, "bin");
    const asked = join(root, "asked");
    mkdirSync(bin);
    const stand = (name: string, body: string) => writeFileSync(join(bin, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${asked}"\n${body}\n`, { mode: 0o755 });
    stand("docker", docker);
    stand("sudo", "exit 1");
    const result = spawnSync("bash", [join(RELAY_DIR, "test/container/rehearse.sh")], {
      cwd: RELAY_DIR,
      env: { PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: root },
      encoding: "utf8",
    });
    return { ...result, asked: existsSync(asked) ? readFileSync(asked, "utf8").trim().split("\n") : [] };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("rehearse.sh", { skip: PATHS.some((path) => existsSync(path)) ? "this computer has a relay" : false }, () => {
  const looksOnly = (asked: string[]) => assert.ok(asked.length > 0 && asked.every((line) => /^docker (ps|volume ls) /.test(line)), asked.join("\n"));

  test("starts and removes nothing where a relay's container exists", () => {
    const { status, stderr, asked } = rehearse('[[ $1 == ps ]] && echo abc123; exit 0');
    assert.equal(status, 1);
    assert.match(stderr, /already has a relay.*\ncontainer abc123/);
    looksOnly(asked);
  });

  test("starts and removes nothing where only its certificate volume is left", () => {
    const { status, stderr, asked } = rehearse('[[ $1 == volume ]] && echo omb-relay_caddy-data; exit 0');
    assert.equal(status, 1);
    assert.match(stderr, /volume omb-relay_caddy-data/);
    looksOnly(asked);
  });

  test("starts and removes nothing when Docker cannot say", () => {
    const { status, stderr, asked } = rehearse("exit 1");
    assert.equal(status, 1);
    assert.match(stderr, /nothing was started/);
    looksOnly(asked);
  });
});
