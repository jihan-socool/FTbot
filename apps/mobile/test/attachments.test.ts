import { describe, expect, it } from "vitest";

import { composeMessage } from "../src/lib/attachments.ts";

describe("sending attachments", () => {
  it("adds a tag for each uploaded picture and file, as the desktop does", () => {
    const text = composeMessage(" Look ", [
      { id: "1", kind: "image", name: "a.jpg", mime: "image/jpeg", path: "/data/a.jpg" },
      { id: "2", kind: "file", name: 'q"<.pdf', mime: "application/pdf", path: "/data/q.pdf" },
      { id: "3", kind: "file", name: "still.pdf", mime: "application/pdf" },
    ]);
    expect(text).toBe('Look\n\n<attached-image path="/data/a.jpg" name="a.jpg" />\n\n<attached-file path="/data/q.pdf" name="q&quot;&lt;.pdf" />');
  });
});
