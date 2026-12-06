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

export interface Tagged {
  kind: "image" | "file";
  path: string;
  name: string;
}

const TAG = /^<attached-(image|file)[\t ]+path="([^"\r\n]*)"(?:[\t ]+name="([^"\r\n]*)")?[\t ]*\/>$/;

const decode = (value: string) =>
  value.replace(/&(quot|lt|gt|#9|amp);/g, (_, entity: string) => ({ quot: '"', lt: "<", gt: ">", "#9": "\t", amp: "&" })[entity]!);

/** The attachment tags on lines of their own, as the computer reads them, and the text around them. */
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
