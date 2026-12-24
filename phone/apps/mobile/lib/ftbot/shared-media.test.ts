import { afterEach, expect, it } from "vitest";
import { noteMessage, notePage, resetLive } from "./live";
import type { FtbotMessage } from "./messages";
import { filterMedia, noteSharedMedia, sharedMedia } from "./shared-media";

const chat = { kind: "bot", id: "b1" } as const;
const file = (name: string, mime?: string, extra: object = {}) => ({ kind: "file", path: `/private/${name}`, name, ...(mime ? { mime } : {}), ...extra });
const message = (id: string, attachments: FtbotMessage["attachments"], patch: Partial<FtbotMessage> = {}): FtbotMessage => ({
  id,
  role: "bot",
  kind: "text",
  text: "",
  at: 1_000,
  attachments,
  ...patch,
});

afterEach(resetLive);

it("lists a file once however often its message is read, without giving its path away", () => {
  const seen = message("m1", [file("Cap.MP4"), file("notes.pdf"), { kind: "image", path: "/private/a.png", name: "a.png" }]);
  noteSharedMedia("t1", chat, [seen]);
  noteSharedMedia("t1", chat, [seen]);
  noteSharedMedia("t2", chat, [seen]);
  expect(sharedMedia()).toHaveLength(4);
  expect(new Set(sharedMedia().map((item) => item.key)).size).toBe(4);
  for (const item of sharedMedia()) expect(item.key).toMatch(/^[0-9a-f]{32}$/);
});

it("leaves out what a tool returned while the bot worked", () => {
  noteSharedMedia("t1", chat, [
    message("m1", [{ kind: "image", path: "/private/screen.png", name: "screen.png", fromTool: true }]),
    message("m2", [file("step.mp4")], { kind: "activity" }),
  ]);
  expect(sharedMedia()).toEqual([]);
});

it("follows pages, live messages and a file taken off a message, and forgets it all with the computer", () => {
  notePage("t1", chat, [message("m1", [file("one.mov")])], "m1");
  noteMessage("t1", chat, message("m2", [file("two.mov")], { at: 2_000, parentId: "m1" }), false);
  expect(sharedMedia().map((item) => item.name)).toEqual(["two.mov", "one.mov"]);
  noteMessage("t1", chat, message("m2", [], { at: 2_000, parentId: "m1", text: "gone" }), true);
  expect(sharedMedia().map((item) => item.name)).toEqual(["one.mov"]);
  resetLive();
  expect(sharedMedia()).toEqual([]);
});

it("filters by name, type and favorite", () => {
  noteSharedMedia("t1", chat, [message("m1", [file("Red cap.mp4"), file("Blue cap.png")])]);
  const names = (options: Partial<Parameters<typeof filterMedia>[1]>) =>
    filterMedia(sharedMedia(), { filter: "all", query: "", favorites: new Set(), ...options }).map((item) => item.name);
  const red = sharedMedia().find((item) => item.kind === "video")!;
  expect(names({ query: " red " })).toEqual(["Red cap.mp4"]);
  expect(names({ filter: "image" })).toEqual(["Blue cap.png"]);
  expect(names({ filter: "favorite" })).toEqual([]);
  expect(names({ filter: "favorite", favorites: new Set([red.key]) })).toEqual(["Red cap.mp4"]);
});
