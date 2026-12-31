// What a host's relay depends on in relay/deploy: names a running deployment keeps, where the settings live, what the
// proxy lets through, and what relay.sh refuses before it touches Docker.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { RELAY_DIR } from "./helpers.ts";

const read = (path: string) => readFileSync(join(RELAY_DIR, path), "utf8");
const compose = read("deploy/compose.yaml");
const caddyfile = read("deploy/Caddyfile");

describe("relay/deploy", () => {
  test("keeps the Compose project and volume names, so a running relay and its certificate are not left behind", () => {
    assert.match(compose, /^name: omb-relay$/m);
    assert.match(compose, /^volumes:\n {2}caddy-data:\n {2}caddy-config:\n?$/m);
    assert.match(compose, /- caddy-data:\/data\n/);
  });

  test("runs the image it is given, on 127.0.0.1:8080 only, locked down, with the settings outside the release", () => {
    assert.match(compose, /image: \$\{RELAY_IMAGE:\?/);
    assert.match(compose, /RELAY_HOST: 127\.0\.0\.1\n\s+RELAY_PORT: "8080"/);
    assert.match(compose, /env_file: \$\{RELAY_ENV_FILE:-relay\.env\}/);
    for (const line of ['user: "65532:65532"', "read_only: true", "cap_drop: [ALL]", "restart: unless-stopped", "stop_grace_period: 10s", "driver: journald"]) {
      assert.ok(compose.includes(line), line);
    }
    assert.match(compose, /healthcheck:\n\s+test: \["CMD", "\/ftbot-relay", "healthcheck"\]/);
  });

  test("Caddy answers /metrics with 404 and keeps access logs off; everything else goes to the relay with long streams", () => {
    assert.match(caddyfile, /respond \/metrics\* 404\n\s+reverse_proxy 127\.0\.0\.1:8080 \{/);
    assert.match(caddyfile, /stream_close_delay 5m/);
    assert.doesNotMatch(caddyfile, /^\s*log\b/m);
  });

  test("the examples hold placeholders only, and Git, the image and the build context keep the real files out", () => {
    const env = read("deploy/.env.example");
    const relayEnv = read("deploy/relay.env.example");
    assert.match(env, /^RELAY_IMAGE=ftbot-relay:sha-0{40}$/m);
    assert.match(env, /^RELAY_ENV_FILE=\/opt\/ftbot-relay\/live\/relay\.env$/m);
    assert.match(relayEnv, /^RELAY_NODE=relay1$/m);
    assert.match(relayEnv, /^RELAY_TOKEN_KEYS='\{"k1":"REPLACE_WITH_THE_MACS_PUBLIC_KEY"\}'$/m);
    assert.match(relayEnv, /^# RELAY_METRICS_TOKEN=$/m);
    const gitignore = readFileSync(join(RELAY_DIR, "..", ".gitignore"), "utf8").split("\n");
    for (const path of ["relay/deploy/.env", "relay/deploy/relay.env"]) assert.ok(gitignore.includes(path), path);
    const dockerignore = read(".dockerignore").split("\n");
    for (const entry of ["deploy", "test", "load", ".env", "*.env"]) assert.ok(dockerignore.includes(entry), entry);
  });
});

describe("relay.sh", () => {
  const run = (args: string[], live: (dir: string) => void = () => {}) => {
    const root = mkdtempSync(join(tmpdir(), "relay-sh-"));
    try {
      mkdirSync(join(root, "live"));
      live(join(root, "live"));
      return spawnSync("bash", [join(RELAY_DIR, "deploy/relay.sh"), ...args], { env: { PATH: process.env.PATH, FTBOT_RELAY_ROOT: root }, encoding: "utf8" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  const settings = (mode: number) => (dir: string) => {
    writeFileSync(join(dir, ".env"), `RELAY_DOMAIN=relay.example.com\nRELAY_ENV_FILE=${join(dir, "relay.env")}\n`);
    writeFileSync(join(dir, "relay.env"), "RELAY_NODE=relay1\n");
    chmodSync(join(dir, ".env"), 0o600);
    chmodSync(join(dir, "relay.env"), mode);
  };

  test("deploys only an image relay.sh build named after one commit: never latest, the app's image or the original project's", () => {
    for (const image of ["ftbot-relay:latest", "ftbot-relay", "ghcr.io/jihan-socool/ftbot:latest", "ghcr.io/milind-soni/openmausbot:v0.1.150", "ftbot-relay:sha-abc123"]) {
      const result = run(["deploy", image], settings(0o600));
      assert.notEqual(result.status, 0, image);
      assert.match(result.stderr, /ftbot-relay:sha-<40-character commit>/, image);
    }
  });

  test("refuses live settings that others can read, before anything else", () => {
    const result = run(["deploy", `ftbot-relay:sha-${"a".repeat(40)}`], settings(0o644));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /must be mode 0600 \(it is 644\)/);
  });

  test("names what is missing when there are no live settings yet, and has nothing to roll back to", () => {
    assert.match(run(["deploy", `ftbot-relay:sha-${"a".repeat(40)}`]).stderr, /live\/\.env and .*live\/relay\.env are needed first/);
    assert.match(run(["rollback"], settings(0o600)).stderr, /no earlier deployment to go back to/);
    assert.equal(run([]).status, 2);
  });
});
