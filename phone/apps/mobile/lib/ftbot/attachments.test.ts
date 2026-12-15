import { describe, expect, it } from "vitest";
import { composeMessage, splitAttachments, storedAttachment } from "./attachments";
import { messageBlocks } from "./messages";

describe("FTbot attachments", () => {
  it("reads back the tags it writes, names with quotes included", () => {
    const text = composeMessage("  看看这个 ", [
      { kind: "image", path: "/a/1.jpg", name: 'say "hi".jpg' },
      { kind: "file", path: "/a/r.pdf", name: "报价.pdf" },
    ]);
    expect(splitAttachments(text)).toEqual({
      text: "看看这个",
      attachments: [
        { kind: "image", path: "/a/1.jpg", name: 'say "hi".jpg' },
        { kind: "file", path: "/a/r.pdf", name: "报价.pdf" },
      ],
    });
  });

  it("leaves a tag inside a code fence as text", () => {
    const text = '```\n<attached-image path="/a/1.jpg" name="1.jpg" />\n```';
    expect(splitAttachments(text)).toEqual({ text, attachments: [] });
  });

  it("reads a line of inline code as text, not as a fence", () => {
    const text = '```npm i```\n<attached-image path="/a/1.jpg" name="1.jpg" />\n```done```';
    expect(splitAttachments(text)).toEqual({
      text: "```npm i```\n```done```",
      attachments: [{ kind: "image", path: "/a/1.jpg", name: "1.jpg" }],
    });
  });

  it("keeps a fence open past a fence line with a language name", () => {
    const text = '```md\n```ts\n<attached-image path="/a/1.jpg" name="1.jpg" />\n```';
    expect(splitAttachments(text)).toEqual({ text, attachments: [] });
  });

  it("shows a message's tags as image and file blocks that know where to fetch them", () => {
    const blocks = messageBlocks(
      { id: "m1", role: "user", kind: "text", at: 1, text: 'hi\n\n<attached-image path="/a/1.png" name="1.png" />' },
      { kind: "bot", id: "b1" },
      "t1",
    );
    expect(blocks).toMatchObject([{ kind: "text", text: "hi" }, { kind: "image", mimeType: "image/png", name: "1.png" }]);
    const image = blocks[1]!;
    expect(image.kind === "image" && storedAttachment(image.artifactId)).toEqual({
      kind: "image",
      path: "/a/1.png",
      name: "1.png",
      threadId: "t1",
      messageId: "m1",
    });
  });
});
