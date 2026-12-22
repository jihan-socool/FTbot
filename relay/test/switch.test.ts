// What relay.sh leaves behind when a switch fails, against a stand-in `docker` that keeps one container's state in a
// folder: `compose up` can fail at once, a relay can start and stay unhealthy, and putting the old one back can fail
// too. test/container/rehearse.sh runs the same failures with the real Docker Compose and Caddy.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { RELAY_DIR } from "./helpers.ts";

/** One container named relay. `up-fails` and `sick` list the images whose `up` fails or whose relay never answers. */
const DOCKER = `#!/usr/bin/env bash
set -euo pipefail
echo "$*" >> "$FAKE/log"
listed() { grep -qxF "$2" "$FAKE/$1" 2>/dev/null; }
id_of() { printf 'sha256:%s' "$(printf %s "$1" | sha256sum | cut -c1-64)"; }
case $1 in
  ps) [[ $* == *service=caddy* && -f $FAKE/no-caddy ]] && exit 0; [[ -f $FAKE/running ]] && echo c1; exit 0 ;;
  tag) exit 0 ;;
  image) [[ $2 == inspect ]]; image=\${*: -1}; listed missing "$image" && exit 1; id_of "$image"; echo; exit 0 ;;
  inspect)
    format=$3 image=$(cat "$FAKE/running" 2>/dev/null || true)
    [[ $4 == omb-relay-check-* ]] && { [[ -f $FAKE/check ]] && echo true || echo false; exit 0; }
    [[ -n $image ]] || exit 1
    format=\${format//'{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}'/$(listed sick "$image" && echo unhealthy || echo healthy)}
    format=\${format//'{{.RestartCount}}'/0}
    format=\${format//'{{.State.Running}}'/true}
    format=\${format//'{{.Image}}'/$(id_of "$image")}
    format=\${format//'{{.Config.Image}}'/$image}
    format=\${format//'{{index .Config.Labels "com.docker.compose.project.working_dir"}}'/$(cat "$FAKE/dir")}
    format=\${format//'{{index .Config.Labels "com.docker.compose.project.config_files"}}'/$(cat "$FAKE/dir")/compose.yaml}
    format=\${format//'{{index .Config.Labels "com.docker.compose.project.environment_file"}}'/}
    echo "$format"; exit 0 ;;
  logs) exit 0 ;;
  rm) rm -f "$FAKE/check"; exit 0 ;;
esac
[[ $1 == compose ]]; shift
env_file="" dir=""
while [[ $1 == -* ]]; do [[ $1 == --env-file ]] && env_file=$2; [[ $1 == --project-directory ]] && dir=$2; shift 2; done
settings=$FAKE/../live/relay.env
[[ -n $env_file ]] || { env_file=$dir/.env settings=$dir/relay.env; }
image=$(sed -n 's/^RELAY_IMAGE=//p' "$env_file" | tail -n 1)
case $1 in
  ps) [[ -f $FAKE/running ]] && echo c1 || true ;;
  up)
    if listed up-fails "$image"; then
      # Compose removes the old container before it starts the new one.
      rm -f "$FAKE/running"; echo "Error response from daemon: cannot start $image" >&2; exit 1
    fi
    printf %s "$image" > "$FAKE/running"; printf %s "$dir" > "$FAKE/dir"; cp "$settings" "$FAKE/running.env" ;;
  run) listed exits "$image" || touch "$FAKE/check" ;;
  down) rm -f "$FAKE/running" ;;
  rm|stop) [[ " $* " == *" relay "* ]] && rm -f "$FAKE/running" || true ;;
esac
`;
/** /healthz answers on the check port while a candidate (or `squatter`) runs, and on 8080 while a relay that is not sick runs. */
const CURL = `#!/usr/bin/env bash
url=\${*: -1}
if [[ $url == *:18080/* ]]; then [[ -f $FAKE/check || -f $FAKE/squatter ]] || exit 7; echo '{"ok":true}'; exit 0; fi
image=$(cat "$FAKE/running" 2>/dev/null) || exit 7
grep -qxF "$image" "$FAKE/sick" 2>/dev/null && exit 22
echo '{"ok":true}'
`;

const image = (letter: string) => `ftbot-relay:sha-${letter.repeat(40)}`;
const [A, B, C] = [image("a"), image("b"), image("c")];
const revision = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);
const roots: string[] = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function host() {
  const root = mkdtempSync(join(tmpdir(), "relay-switch-"));
  roots.push(root);
  const at = (...path: string[]) => join(root, ...path);
  const read = (...path: string[]) => readFileSync(at(...path), "utf8");
  for (const dir of ["live", "fake", "bin"]) mkdirSync(at(dir));
  writeFileSync(at("bin/docker"), DOCKER, { mode: 0o755 });
  writeFileSync(at("bin/curl"), CURL, { mode: 0o755 });
  for (const name of [A, B, C]) {
    const release = at("releases", name.slice(-40));
    mkdirSync(release, { recursive: true });
    writeFileSync(join(release, "compose.yaml"), "name: omb-relay\n");
  }
  const FIRST = "RELAY_NODE=first\n";
  writeFileSync(at("live/.env"), `RELAY_IMAGE=${image("0")}\nRELAY_DOMAIN=relay.test\nRELAY_ENV_FILE=${at("live/relay.env")}\n`, { mode: 0o600 });
  writeFileSync(at("live/relay.env"), FIRST, { mode: 0o600 });
  const run = (...args: string[]) => new Promise<{ status: number; stdout: string; output: string }>((resolve) => {
    const child = execFile("bash", [join(RELAY_DIR, "deploy/relay.sh"), ...args], {
      timeout: 60_000,
      env: { PATH: `${at("bin")}:${process.env.PATH}`, FTBOT_RELAY_ROOT: root, FAKE: at("fake"), RELAY_STEADY_S: "1", RELAY_HEALTHY_WITHIN_S: "2" },
    }, (_error, stdout, stderr) => resolve({ status: child.exitCode ?? -1, stdout, output: stdout + stderr }));
  });
  const settings = (text: string) => {
    writeFileSync(at("next.env"), text, { mode: 0o600 });
    return at("next.env");
  };
  const mark = (list: "up-fails" | "sick" | "exits", ...images: string[]) => writeFileSync(at("fake", list), images.map((name) => `${name}\n`).join(""));
  const field = (record: string, name: string) => new RegExp(`^${name}=(.*)$`, "m").exec(read("state", record))?.[1];
  /** Everything that names what runs says `name` with `config`, and nothing is left of a refused switch. */
  const agrees = async (name: string, config: string) => {
    assert.equal(read("fake/running"), name, "the running container");
    assert.equal(read("fake/running.env"), config, "the settings it was started with");
    assert.equal(read("live/relay.env"), config, "live/relay.env");
    assert.match(read("live/.env"), new RegExp(`^RELAY_IMAGE=${name}$`, "m"));
    assert.equal(readlinkSync(at("current")), at("releases", name.slice(-40)));
    assert.equal(field("current", "IMAGE"), name);
    assert.equal(field("current", "CONFIG"), revision(config));
    assert.ok(!existsSync(at("state/candidate")), "a stale state/candidate");
    const status = await run("status");
    assert.equal(status.status, 0, status.output);
    assert.match(status.stdout, new RegExp(`^current: ${name} `, "m"));
    assert.match(status.stdout, new RegExp(`^running: ${name} `, "m"));
  };
  return { at, read, run, settings, mark, field, agrees, FIRST };
}

const expect = async (status: number, running: Promise<{ status: number; output: string }>) => {
  const result = await running;
  assert.equal(result.status, status, result.output);
};

describe("relay.sh when a switch fails", { concurrency: true }, () => {
  for (const [how, list] of [["Compose cannot start it", "up-fails"], ["it never becomes healthy", "sick"]] as const) {
    test(`deploy: ${how}, so the relay before it is back with its image, settings, link and records`, async () => {
      const h = host();
      await expect(0, h.run("deploy", A));
      const before = h.read("state/current");
      h.mark(list, B);
      const refused = await h.run("deploy", B, "--config", h.settings("RELAY_NODE=second\n"));
      assert.equal(refused.status, 1, refused.output);
      assert.match(refused.output, new RegExp(`${A}.* is running again and healthy`));
      await h.agrees(A, h.FIRST);
      assert.equal(h.read("state/current"), before);
      assert.ok(!existsSync(h.at("state/previous")));
      assert.match(h.read("state/history"), new RegExp(`refused ${B}`));
    });

    test(`rollback: ${how}, so the relay that ran stays, and so does the record of the one before it`, async () => {
      const h = host();
      const second = "RELAY_NODE=second\n";
      await expect(0, h.run("deploy", A));
      await expect(0, h.run("deploy", B, "--config", h.settings(second)));
      h.mark(list, A);
      const refused = await h.run("rollback");
      assert.equal(refused.status, 1, refused.output);
      assert.match(refused.output, new RegExp(`${B}.* is running again and healthy`));
      await h.agrees(B, second);
      assert.equal(h.field("previous", "IMAGE"), A);
      h.mark(list);
      await expect(0, h.run("rollback"));
      await h.agrees(A, h.FIRST);
      assert.equal(h.field("previous", "IMAGE"), B);
    });

    test(`a first deployment: ${how}, so nothing is active, the host's settings are as they were, and a retry works`, async () => {
      const h = host();
      const live = h.read("live/.env");
      h.mark(list, A);
      const refused = await h.run("deploy", A, "--config", h.settings("RELAY_NODE=second\n"));
      assert.equal(refused.status, 1, refused.output);
      assert.match(refused.output, /no relay is running/);
      for (const path of ["current", "state/current", "state/previous", "state/candidate", "fake/running"]) assert.ok(!existsSync(h.at(path)), path);
      assert.equal(h.read("live/.env"), live);
      assert.equal(h.read("live/relay.env"), h.FIRST);
      const status = await h.run("status");
      assert.equal(status.status, 0, status.output);
      assert.match(status.stdout, /^current: none$/m);
      assert.match(status.stdout, /^running: nothing$/m);
      h.mark(list);
      await expect(0, h.run("deploy", A));
      await h.agrees(A, h.FIRST);
    });

    test(`${how}, and the relay before it does not come back either: says so, and never that it is healthy`, async () => {
      const h = host();
      await expect(0, h.run("deploy", A));
      await expect(0, h.run("deploy", B));
      for (const [command, back] of [[["deploy", C], B], [["rollback"], B]] as const) {
        h.mark(list, A, B, C);
        const lost = await h.run(...command);
        assert.equal(lost.status, 3, lost.output);
        assert.match(lost.output, new RegExp(`RECOVERY FAILED.*${back}`));
        assert.doesNotMatch(lost.output, /healthy again|and healthy|kept the running relay/);
        assert.equal(h.field("current", "IMAGE"), back);
        assert.ok(!existsSync(h.at("state/candidate")));
        assert.match(h.read("state/history"), /recovery failed/);
        // Once what broke is fixed, deploying the recorded image again is the way back.
        h.mark(list);
        await expect(0, h.run("deploy", back));
        await h.agrees(back, h.FIRST);
      }
    });
  }

  for (const [how, list] of [["Compose cannot start it", "up-fails"], ["it never becomes healthy", "sick"]] as const) {
    test(`a first deployment over a relay started by hand: ${how}, so that relay is back, from its own folder and settings`, async () => {
      const h = host();
      const own = "RELAY_NODE=by-hand\n";
      mkdirSync(h.at("clone"));
      writeFileSync(h.at("clone/.env"), `RELAY_IMAGE=${C}\n`);
      writeFileSync(h.at("clone/relay.env"), own);
      for (const [name, text] of [["running", C], ["running.env", own], ["dir", h.at("clone")]] as const) writeFileSync(h.at("fake", name), text);
      h.mark(list, A);
      const refused = await h.run("deploy", A);
      assert.equal(refused.status, 1, refused.output);
      assert.match(refused.output, /started before relay\.sh, in .*clone, is running again and healthy/);
      assert.deepEqual([h.read("fake/running"), h.read("fake/running.env"), h.read("fake/dir")], [C, own, h.at("clone")]);
      for (const path of ["current", "state/current", "state/candidate", "state/before"]) assert.ok(!existsSync(h.at(path)), path);

      h.mark(list, A, C);
      const lost = await h.run("deploy", A);
      assert.equal(lost.status, 3, lost.output);
      assert.match(lost.output, /RECOVERY FAILED/);
      h.mark(list);
      await expect(0, h.run("deploy", A));
      await h.agrees(A, h.FIRST);
    });
  }

  test("the check asks the candidate itself: not another relay on its port, and not one that has exited", async () => {
    const h = host();
    await expect(0, h.run("deploy", A));
    h.mark("exits", B);
    await expect(1, h.run("deploy", B));
    writeFileSync(h.at("fake/squatter"), "");
    for (const name of [B, C]) {
      const refused = await h.run("deploy", name);
      assert.equal(refused.status, 1, refused.output);
      assert.match(refused.output, /already answers on 127\.0\.0\.1:18080.*nothing was changed/);
    }
    rmSync(h.at("fake/squatter"));
    await h.agrees(A, h.FIRST);
  });

  test("a relay running another image than the record names is not taken for the recorded one", async () => {
    const h = host();
    await expect(0, h.run("deploy", A));
    writeFileSync(h.at("fake/running"), C);
    const status = await h.run("status");
    assert.notEqual(status.status, 0, status.output);
    assert.match(status.output, /does not match/);
  });

  test("a relay that answers on the host while Caddy is down does not count as running, unless another proxy is used", async () => {
    const h = host();
    writeFileSync(h.at("fake/no-caddy"), "");
    const refused = await h.run("deploy", A);
    assert.equal(refused.status, 1, refused.output);
    assert.match(refused.output, /Caddy is not running/);
    writeFileSync(h.at("live/.env"), `${h.read("live/.env")}RELAY_PROXY=external\n`, { mode: 0o600 });
    await expect(0, h.run("deploy", A));
    await h.agrees(A, h.FIRST);
  });
});
