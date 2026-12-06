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
