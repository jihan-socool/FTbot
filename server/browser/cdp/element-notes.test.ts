import { describe, expect, it } from "vitest";
import { ElementNotes, type NotesPage } from "./element-notes.ts";
import { SecretGuard } from "./secrets.ts";
import type { FrameTree } from "./frames.ts";

function fakePage(batches: unknown[][], secrets = new SecretGuard()) {
  const ran: string[] = [];
  let release: (() => void) | null = null;
  const session = {
    send: async (_method: string, params: { expression: string }) => {
      ran.push(params.expression);
      if (params.expression.includes("stop()")) return { result: { value: undefined } };
      const next = batches.shift();
      if (next) return { result: { value: next } };
      await new Promise<void>((resolve) => { release = resolve; });
      return { result: { value: [] } };
    },
  };
  const frames = { mainFrameId: "main", inWorld: (_id: string, work: (s: unknown, c: number) => Promise<unknown>) => work(session, 1) } as unknown as FrameTree;
  const page: NotesPage & { closed: boolean } = { frames, secrets, closed: false, url: () => "https://shop.test/item?id=1#reviews" };
  return { page, ran, finish: () => { page.closed = true; release?.(); } };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("ElementNotes", () => {
  it("keeps the picked elements, bounded and without the fragment", async () => {
    const { page, finish } = fakePage([[
      { kind: "pick", selector: "main > button", label: 'button "Buy"', text: "x".repeat(500) },
      { kind: "pick", selector: "", label: "div", text: "" },
    ]]);
    const notes = new ElementNotes(page);
    await notes.start();
    await settle();
    const view = notes.view();
    expect(view.picking).toBe(true);
    expect(view.notes).toHaveLength(1);
    expect(view.notes[0]).toMatchObject({ selector: "main > button", label: 'button "Buy"', url: "https://shop.test/item?id=1" });
    expect(view.notes[0]!.text).toHaveLength(200);
    notes.remove(view.notes[0]!.id);
    expect(notes.view().notes).toEqual([]);
    finish();
  });

  it("stops when the person presses Escape on the page", async () => {
    const { page, ran, finish } = fakePage([[{ kind: "stop" }]]);
    const notes = new ElementNotes(page);
    await notes.start();
    await settle();
    expect(notes.view().picking).toBe(false);
    expect(ran.some((expression) => expression.includes("stop()"))).toBe(true);
    finish();
  });

  it("drops a pick that holds a saved secret", async () => {
    const secrets = new SecretGuard();
    const { page, finish } = fakePage([[{ kind: "pick", selector: "#hunter2-token", label: "div", text: "" }]], secrets);
    const notes = new ElementNotes(page);
    await notes.start();
    (secrets as unknown as { holds: (value: string) => boolean }).holds = (value) => value.includes("hunter2");
    await settle();
    expect(notes.view().notes).toEqual([]);
    finish();
  });

  it("refuses to start while a saved secret is on the page", async () => {
    const secrets = new SecretGuard();
    secrets.refuseWhilePresent = async () => { throw new Error("secret on page"); };
    const { page } = fakePage([], secrets);
    const notes = new ElementNotes(page);
    await expect(notes.start()).rejects.toThrow("secret on page");
    expect(notes.view().picking).toBe(false);
  });
});
