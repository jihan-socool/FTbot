import { beforeEach, expect, it, vi } from "vitest";

const files = vi.hoisted(() => new Map<string, string>());
const computer = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("./computer", () => ({ currentComputer: () => computer.current }));
vi.mock("expo-file-system", () => {
  const join = (parts: Array<string | { uri: string }>) =>
    parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
  class File {
    uri: string;
    constructor(...parts: Array<string | { uri: string }>) {
      this.uri = join(parts);
    }
    get name() {
      return this.uri.split("/").pop()!;
    }
    get exists() {
      return files.has(this.uri);
    }
    create() {
      files.set(this.uri, "");
    }
    writeSync(text: string) {
      files.set(this.uri, text);
    }
    async write(bytes: Uint8Array) {
      files.set(this.uri, String(bytes));
    }
    textSync() {
      return files.get(this.uri)!;
    }
    delete() {
      files.delete(this.uri);
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: Array<string | { uri: string }>) {
      this.uri = join(parts);
    }
    get exists() {
      return [...files.keys()].some((path) => path.startsWith(`${this.uri}/`));
    }
    create() {}
    list() {
      return [...files.keys()].filter((path) => path.startsWith(`${this.uri}/`)).map((path) => new File(path));
    }
    delete() {
      for (const file of this.list()) file.delete();
    }
  }
  return { Directory, File, Paths: { cache: "cache", document: "document" } };
});

import { forgetAttachmentFiles, pairedAttachmentFile } from "./attachment-files";
import { attachmentId } from "./attachments";
import { favorites, forgetFavorites, toggleFavorite } from "./favorites";

beforeEach(() => {
  files.clear();
  forgetFavorites();
  forgetAttachmentFiles();
});

it("keeps nothing of a file that arrives after the phone paired with another computer", async () => {
  let arrive = (_: { bytes: Uint8Array }) => {};
  computer.current = { bytes: () => new Promise((resolve) => (arrive = resolve)) };
  const id = attachmentId({ kind: "file", path: "/a.mp4", name: "a.mp4", threadId: "t1", messageId: "m1" });
  const download = pairedAttachmentFile(id, "video/mp4");
  computer.current = { bytes: vi.fn() };
  forgetAttachmentFiles();
  arrive({ bytes: new Uint8Array([1]) });
  await expect(download).rejects.toThrow();
  expect(files.size).toBe(0);
});

it("keeps favorites apart by computer and drops the earlier computer's", () => {
  expect(toggleFavorite("mac-a", "k1")).toBe(true);
  expect(favorites("mac-b").size).toBe(0);
  expect([...favorites("mac-a")]).toEqual(["k1"]);
  forgetFavorites("mac-a");
  expect([...favorites("mac-a")]).toEqual(["k1"]);
  forgetFavorites("mac-b");
  expect(favorites("mac-a").size).toBe(0);
});
