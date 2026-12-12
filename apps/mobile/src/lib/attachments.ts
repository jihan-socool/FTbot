/** A picture or file the person attached to the message they are writing. */
export interface Attached {
  id: string;
  kind: "image" | "file";
  name: string;
  mime: string;
  /** The phone's own copy, for the thumbnail. */
  uri?: string;
  /** Where the computer saved it, once uploaded. */
  path?: string;
  error?: string;
}

/** The computer's attachment tags, as the desktop composer writes them (src/lib/composer-attachments.ts). */
export function composeMessage(text: string, attached: Attached[]): string {
  const tags = attached.flatMap((item) =>
    item.path ? [`<attached-${item.kind === "image" ? "image" : "file"} path="${escapeAttribute(item.path)}" name="${escapeAttribute(item.name)}" />`] : []);
  return [text.trim(), ...tags].filter(Boolean).join("\n\n");
}

/** File paths and names are untrusted prompt content: keep them inside the quoted attribute. */
export function escapeAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\t", "&#9;");
}

const PICTURES: Array<{ mime: string; ext: string; matches(bytes: Uint8Array): boolean }> = [
  { mime: "image/jpeg", ext: "jpg", matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", ext: "png", matches: (b) => b[0] === 0x89 && ascii(b, 1, 4) === "PNG" },
  { mime: "image/gif", ext: "gif", matches: (b) => ascii(b, 0, 4) === "GIF8" },
  { mime: "image/webp", ext: "webp", matches: (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP" },
];

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** The picture formats the computer accepts, told by their bytes: a picker's file name and type can describe another copy. */
export function pictureType(bytes: Uint8Array): { mime: string; ext: string } | undefined {
  const found = PICTURES.find((picture) => picture.matches(bytes));
  return found && { mime: found.mime, ext: found.ext };
}

export function withExtension(name: string, ext: string): string {
  const dot = name.lastIndexOf(".");
  return `${dot > 0 ? name.slice(0, dot) : name}.${ext}`;
}

export interface Tagged {
  kind: "image" | "file";
  path: string;
  name: string;
}

const TAG = /^<attached-(image|file)[\t ]+path="([^"\r\n]*)"(?:[\t ]+name="([^"\r\n]*)")?[\t ]*\/>$/;

const decode = (value: string) =>
  value.replace(/&(quot|lt|gt|#9|amp);/g, (_, entity: string) => ({ quot: '"', lt: "<", gt: ">", "#9": "\t", amp: "&" })[entity]!);

/** The attachment tags on lines of their own, as the computer reads them, and the text around them. */
export const attachmentTagLines = (text: string): string[] => text.split("\n").map((line) => line.trim()).filter((line) => TAG.test(line));

export function splitAttachmentTags(text: string): { text: string; tagged: Tagged[] } {
  if (!text.includes("<attached-")) return { text, tagged: [] };
  const tagged: Tagged[] = [];
  const kept = text.split("\n").filter((line) => {
    const match = TAG.exec(line.trim());
    if (!match) return true;
    const path = decode(match[2]!);
    tagged.push({ kind: match[1] as Tagged["kind"], path, name: match[3] ? decode(match[3]) : path.split("/").at(-1)! });
    return false;
  });
  return { text: kept.join("\n").trim(), tagged };
}
