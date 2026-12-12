import { describe, expect, it } from "vitest";

import { composeMessage, pictureType, splitAttachmentTags, withExtension } from "../src/lib/attachments.ts";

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

describe("showing sent attachments", () => {
  it("takes the tags out of the text and keeps prose that only mentions one", () => {
    const sent = composeMessage("Look", [{ id: "1", kind: "image", name: 'a"b.jpg', mime: "image/jpeg", path: "/data/a.jpg" }]);
    expect(splitAttachmentTags(sent)).toEqual({ text: "Look", tagged: [{ kind: "image", path: "/data/a.jpg", name: 'a"b.jpg' }] });
    const prose = 'Use `<attached-file path="/x" />` like this';
    expect(splitAttachmentTags(prose)).toEqual({ text: prose, tagged: [] });
  });
});

describe("picture types", () => {
  it("names a picture by its bytes, not by the picker's file name", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const heic = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
    expect(pictureType(jpeg)).toEqual({ mime: "image/jpeg", ext: "jpg" });
    expect(pictureType(png)).toEqual({ mime: "image/png", ext: "png" });
    expect(pictureType(heic)).toBeUndefined();
    expect(withExtension("IMG_0001.HEIC", "jpg")).toBe("IMG_0001.jpg");
    expect(withExtension("Photo 1", "jpg")).toBe("Photo 1.jpg");
  });
});
