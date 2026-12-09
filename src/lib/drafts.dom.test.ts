// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Attachment } from "./composer-attachments";
import { useComposerDraft } from "./drafts";

let host: HTMLDivElement;
let root: Root;
const editors: Array<{ text: string; attachments: Attachment[]; type: (text: string) => void; attach: (next: Attachment[]) => void }> = [];

function Draft({ index }: { index: number }) {
  const [text, setText, attachments, setAttachments] = useComposerDraft("bot:scout:thread");
  editors[index] = { text, attachments, type: setText, attach: setAttachments };
  return null;
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  editors.length = 0;
});

it("shows an edit in one open message box in every other box of the same chat", () => {
  flushSync(() => root.render([createElement(Draft, { key: 0, index: 0 }), createElement(Draft, { key: 1, index: 1 })]));
  flushSync(() => editors[1].type("from the browser"));
  expect(editors[0].text).toBe("from the browser");

  const picture = { kind: "image", name: "a.png", mimeType: "image/png", dataUrl: "data:image/png;base64,AA==" } as unknown as Attachment;
  flushSync(() => editors[1].attach([picture]));
  expect(editors[0].attachments).toEqual([picture]);
});
