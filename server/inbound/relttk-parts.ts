// What FTbot fetches, once, to read TikTok by itself: its own Python, the reviewed ReLttk and the packages that needs. Each
// is pinned by digest and unpacked beside what is there, so a download cut short or altered never runs.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, open, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export const RELTTK_REPOSITORY = "https://github.com/Linkmail16/ReLttk-TikTok-Client-Bot";
export const RELTTK_REVISION = "f8c83fa2610855063b9bcc0de356d547a81ccb8b";
export const ACCEPTS_REQUESTS = "AUTO_ACCEPT_REQUESTS = True", ASKS_REQUESTS = "AUTO_ACCEPT_REQUESTS = False";

const CORE = ["__init__", "api", "bubbles", "builder", "http", "im", "media", "messages", "pb", "signer_client", "upload", "wasm"];
/** All of ReLttk that is unpacked. Its plugins, which act on the account, and its reader of browser logins are not. */
const FILES = ["LICENSE", "__init__.py", "apiserver.py", "client.py", "config.py", "console.py", "log.py", "main.py", "qrlogin.py", "signers/signer.wasm", ...CORE.map((name) => `core/${name}.py`)].sort();
/** Of those files as they run here, with the accepting of message requests turned off. */
const FILES_SHA256 = "44d5d5a1c23441307d5351514f15aa01927751be7c6d1887e1d4083b310bc791";

const PYTHON = "3.13.18", PYTHON_BUILD = "20261124";
const PYTHONS: Record<string, { target: string; bytes: number; sha256: string }> = {
  "darwin-arm64": { target: "aarch64-apple-darwin", bytes: 25_528_531, sha256: "296f0903cccda15a5c9d3d8393cd2204718aeffd9b095a00f812d75c7b1c0967" },
  "darwin-x64": { target: "x86_64-apple-darwin", bytes: 25_284_253, sha256: "bb16e167ec9e38368118ce3e43ba2c7852fea2cdba16e1852555a8997747f78a" },
  "win32-arm64": { target: "aarch64-pc-windows-msvc", bytes: 21_384_117, sha256: "cacad3e38a40d320a9c0ef604efba46b3126239eeaa7cd4ad8765af9382d7e21" },
  "win32-x64": { target: "x86_64-pc-windows-msvc", bytes: 22_380_134, sha256: "a455077dd29dd8637b3ab6d745fc0a210d3504a0dd6bd31195ce1e11a81ec9ae" },
  "linux-arm64": { target: "aarch64-unknown-linux-gnu", bytes: 29_714_958, sha256: "300d388cef58ff23f101e1a41512dc51db9adae136b138c61af9ae1b1d9703a7" },
  "linux-x64": { target: "x86_64-unknown-linux-gnu", bytes: 35_634_173, sha256: "b56ceb4fc1d8f0c49b7bd4dc91cd176bad7b86a88b9fc509bae6b10b3ee36692" },
};
const SOURCE_BYTES = 5_000_000;
const DOWNLOAD_MS = 15 * 60_000;

/** Beside this file in the source tree, and under inbound/ beside the one bundled file of a packaged server. */
function shipped(name: string): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return [join(here, "relttk", name), join(here, "inbound", "relttk", name)].find(existsSync) ?? join(here, "relttk", name);
}
export const RELTTK_DRIVER = shipped("driver.py");
const LOCK = shipped("requirements.lock");

export class RelttkPartsError extends Error {
  readonly why: "download" | "unsupported";
  constructor(why: "download" | "unsupported", message: string) {
    super(message);
    this.why = why;
  }
}

const sha256 = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export const relttkPython = (parts: string): string => (process.platform === "win32" ? join(parts, "python", "python.exe") : join(parts, "python", "bin", "python3"));

export function withoutAccepting(config: string): string {
  if (config.split(ACCEPTS_REQUESTS).length !== 2) throw new Error("config.py is not the reviewed one.");
  return config.replace(ACCEPTS_REQUESTS, ASKS_REQUESTS);
}

/** One digest over every file ReLttk runs from, by name. */
export async function relttkFilesDigest(code: string): Promise<string> {
  const lines = await Promise.all(FILES.map(async (name) => `${name} ${sha256(await readFile(join(code, name)))}\n`));
  return sha256(lines.join(""));
}

async function download(url: string, to: string, most: number, expected: string | null, fetchImpl: typeof fetch): Promise<void> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(DOWNLOAD_MS) });
  if (!response.ok || !response.body) throw new Error(`${new URL(url).host} answered ${response.status}.`);
  const hash = createHash("sha256"), file = await open(to, "wx", 0o600);
  try {
    let received = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      if ((received += chunk.byteLength) > most) throw new Error("The download is larger than it should be.");
      hash.update(chunk);
      await file.writeFile(chunk);
    }
  } finally {
    await file.close();
  }
  if (expected && hash.digest("hex") !== expected) throw new Error("The download is not the expected file.");
}

async function fill(into: string, python: NonNullable<(typeof PYTHONS)[string]>, fetchImpl: typeof fetch): Promise<void> {
  const tar = await import("tar");
  const code = join(into, "code", "relttk"), archive = join(into, "python.tar.gz"), source = join(into, "relttk.tar.gz");
  await mkdir(code, { recursive: true });
  const name = `cpython-${PYTHON}+${PYTHON_BUILD}-${python.target}-install_only_stripped.tar.gz`;
  await Promise.all([
    download(`https://github.com/astral-sh/python-build-standalone/releases/download/${PYTHON_BUILD}/${encodeURIComponent(name)}`, archive, python.bytes, python.sha256, fetchImpl),
    // GitHub may pack the same revision differently one day, so the files are checked below and not the archive.
    download(`${RELTTK_REPOSITORY.replace("github.com", "codeload.github.com")}/tar.gz/${RELTTK_REVISION}`, source, SOURCE_BYTES, null, fetchImpl),
  ]);
  const wanted = new Set(FILES);
  await tar.x({ file: archive, cwd: into, strict: true });
  await tar.x({ file: source, cwd: code, strict: true, strip: 1, filter: (path, entry) => "type" in entry && entry.type === "File" && wanted.has(path.split("/").slice(1).join("/")) });
  const config = join(code, "config.py");
  await writeFile(config, withoutAccepting(await readFile(config, "utf8")));
  if (await relttkFilesDigest(code) !== FILES_SHA256) throw new Error("ReLttk is not the reviewed revision.");
  await promisify(execFile)(relttkPython(into), ["-I", "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--no-input", "--no-cache-dir", "--only-binary", ":all:", "--require-hashes", "--no-deps", "--target", join(into, "site"), "-r", LOCK],
    { cwd: into, env: relttkEnvironment(into), timeout: DOWNLOAD_MS, windowsHide: true });
  await Promise.all([rm(archive), rm(source)]);
}

/** Nothing of this server's own environment but what finding the system, temporary files and a proxy takes. */
export function relttkEnvironment(home: string): NodeJS.ProcessEnv {
  const kept = /^(?:SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|SSL_CERT_FILE|(?:HTTP|HTTPS|ALL|NO)_PROXY)$/i;
  return { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => kept.test(name))), HOME: home, USERPROFILE: home, PYTHONDONTWRITEBYTECODE: "1" };
}

/** The folder holding everything, fetched first when it is missing. `fetching` is called only then. */
export async function relttkParts(root: string, fetching: () => void = () => {}, fetchImpl: typeof fetch = fetch): Promise<string> {
  const python = PYTHONS[`${process.platform}-${process.arch}`];
  if (!python) throw new RelttkPartsError("unsupported", "FTbot can't run ReLttk on this kind of computer.");
  const name = `parts-${sha256([python.sha256, FILES_SHA256, readFileSync(LOCK, "utf8")].join("\n")).slice(0, 16)}`, parts = join(root, name);
  const whole = async () => existsSync(relttkPython(parts)) && await relttkFilesDigest(join(parts, "code", "relttk")).catch(() => "") === FILES_SHA256;
  if (!await whole()) {
    fetching();
    await mkdir(root, { recursive: true, mode: 0o700 });
    for (const old of await readdir(root)) if (/^(?:parts|new)-/.test(old)) await rm(join(root, old), { recursive: true, force: true });
    const staging = await mkdtemp(join(root, "new-"));
    try {
      await fill(staging, python, fetchImpl);
      await rename(staging, parts);
    } catch (error) {
      await rm(staging, { recursive: true, force: true }).catch(() => {});
      console.warn(`relttk: its parts could not be prepared: ${error instanceof Error ? error.message.split("\n")[0] : "unknown"}`);
      throw new RelttkPartsError("download", "What reading TikTok needs couldn't be downloaded. Check the internet connection.");
    }
  }
  return parts;
}
