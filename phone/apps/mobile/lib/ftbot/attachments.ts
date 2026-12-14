import type { MessageBlock } from "@rakazo/contracts";

/** A picture or file as FTbot keeps it: a path on the computer, named in the message text by an attachment tag. */
export type FtbotAttachment = {
  kind: "image" | "file";
  path: string;
  name: string;
  mime?: string;
  threadId?: string;
  messageId?: string;
};

const ID_PREFIX = "ftbot-file:";

/** The computer takes these as pictures (`/api/attachments`); any other type goes up as a file. */
export const PICTURE_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const TYPES_BY_EXTENSION: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export const isFtbotAttachment = (artifactId: string): boolean => artifactId.startsWith(ID_PREFIX);

export const attachmentId = (attachment: FtbotAttachment): string => ID_PREFIX + JSON.stringify(attachment);

export function storedAttachment(artifactId: string): FtbotAttachment | undefined {
  if (!isFtbotAttachment(artifactId)) return undefined;
  try {
    const value = JSON.parse(artifactId.slice(ID_PREFIX.length)) as Partial<FtbotAttachment>;
    if ((value.kind !== "image" && value.kind !== "file") || typeof value.path !== "string" || !value.path) return undefined;
    return {
      kind: value.kind,
      path: value.path,
      name: typeof value.name === "string" ? value.name : "",
      ...(typeof value.mime === "string" ? { mime: value.mime } : {}),
      ...(typeof value.threadId === "string" ? { threadId: value.threadId } : {}),
      ...(typeof value.messageId === "string" ? { messageId: value.messageId } : {}),
    };
  } catch {
    return undefined;
  }
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\t", "&#9;")
    .replaceAll("\r", "&#13;")
    .replaceAll("\n", "&#10;");
}

function decodeAttribute(value: string): string {
  return value.replace(/&(quot|lt|gt|amp);|&#(9|10|13);/g, (entity, named?: string, numeric?: string) => {
    if (numeric) return String.fromCharCode(Number(numeric));
    return named === "quot" ? '"' : named === "lt" ? "<" : named === "gt" ? ">" : named === "amp" ? "&" : entity;
  });
}

const baseName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** The message text the desktop composer sends for the same text and attachments. */
export function composeMessage(text: string, attachments: readonly FtbotAttachment[]): string {
  const tags = attachments.map(
    (item) => `<attached-${item.kind} path="${escapeAttribute(item.path)}" name="${escapeAttribute(item.name)}" />`,
  );
  return [text.trim(), ...tags].filter(Boolean).join("\n\n");
}

const ATTACHMENT_TAG = /^<attached-(image|file)[\t ]+path="([^"\r\n]*)"(?:[\t ]+name="([^"\r\n]*)")?[\t ]*\/>[\t ]*$/;
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[\t ]*\r?$/;

/** Attachment tags on their own line, outside code fences, as the desktop transcript reads them. */
export function splitAttachments(text: string): { text: string; attachments: FtbotAttachment[] } {
  const attachments: FtbotAttachment[] = [];
  const kept: string[] = [];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    if (fence) {
      const closing = CLOSING_FENCE.exec(line)?.[1];
      if (closing && closing[0] === fence[0] && closing.length >= fence.length) fence = null;
      kept.push(line);
      continue;
    }
    const marker = FENCE.exec(line)?.[1];
    if (marker) {
      fence = marker;
    } else {
      const match = ATTACHMENT_TAG.exec(line.replace(/\r$/, ""));
      const path = match ? decodeAttribute(match[2]!) : "";
      if (match && path) {
        const name = baseName(match[3] ? decodeAttribute(match[3]) : path) || baseName(path);
        attachments.push({ kind: match[1] as "image" | "file", path, name });
        continue;
      }
    }
    kept.push(line);
  }
  return { text: kept.join("\n").trim(), attachments };
}

export function attachmentType(attachment: Pick<FtbotAttachment, "kind" | "name" | "mime">): string {
  if (attachment.mime) return attachment.mime;
  const extension = attachment.name.split(".").at(-1)?.toLowerCase() ?? "";
  return TYPES_BY_EXTENSION[extension] ?? (attachment.kind === "image" ? "image/jpeg" : "application/octet-stream");
}

/** The image and file blocks for a message's attachments; each id carries what the phone needs to fetch it later. */
export function attachmentBlocks(
  attachments: readonly FtbotAttachment[],
  threadId: string | undefined,
  messageId: string,
): MessageBlock[] {
  return attachments.map((attachment): MessageBlock => {
    const mimeType = attachmentType(attachment);
    const artifactId = attachmentId({ ...attachment, ...(threadId ? { threadId, messageId } : {}) });
    return attachment.kind === "image"
      ? { kind: "image", artifactId, mimeType, name: attachment.name }
      : { kind: "file", artifactId, mimeType, name: attachment.name, size: 0 };
  });
}

/** A version-4 UUID: the computer files an upload under it, so a retried upload replaces rather than duplicates. */
export function uploadId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
