import type { ApprovalMode } from "../../../../packages/phone-protocol/src/approval-mode.ts";
import { MAUS_COLOR_NAMES, type MausColor } from "../../../../packages/phone-protocol/src/wire.ts";
import type { WireBot } from "./model.ts";

export type Api = <T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, json?: unknown) => Promise<T>;

export const COLORS = MAUS_COLOR_NAMES;

/** The computer's profile limits (server/bot-profile.ts). */
export const LIMITS = { name: 100, title: 200, description: 4000, soulBytes: 24000 } as const;

export type TextField = "name" | "title" | "description" | "soul" | "memory";

export interface ProfilePatch {
  name?: string;
  title?: string;
  description?: string;
  soul?: string;
  notifications?: boolean;
}

export interface MemoryDoc {
  text: string;
  hash: string;
}

export interface Skill {
  name: string;
  description: string;
  enabled: boolean;
  origin?: string;
}

const bot = (botId: string) => `/api/bots/${encodeURIComponent(botId)}`;

export const saveProfile = (api: Api, botId: string, patch: ProfilePatch) =>
  api<{ bot: WireBot }>("PATCH", `${bot(botId)}/profile`, patch);

export const setColor = (api: Api, botId: string, color: MausColor) =>
  api<{ bot?: WireBot }>("PATCH", bot(botId), { color });

export const deleteBot = (api: Api, botId: string) => api<unknown>("DELETE", bot(botId));

export async function readMemory(api: Api, botId: string): Promise<MemoryDoc> {
  const doc = await api<{ text?: string; hash?: string }>("GET", `${bot(botId)}/memory/file?path=MEMORY.md`);
  return { text: doc?.text ?? "", hash: doc?.hash ?? "" };
}

/** Refused with 409 when the bot wrote its memory after `expectedHash` was read. */
export async function saveMemory(api: Api, botId: string, text: string, expectedHash: string): Promise<MemoryDoc> {
  const doc = await api<{ text?: string; hash?: string }>("PUT", `${bot(botId)}/memory/file`, {
    path: "MEMORY.md",
    text,
    ...(expectedHash ? { expectedHash } : {}),
  });
  return { text: doc?.text ?? text, hash: doc?.hash ?? "" };
}

export async function readSkills(api: Api, botId: string): Promise<Skill[]> {
  const reply = await api<{ skills?: Skill[] }>("GET", `${bot(botId)}/skills`);
  return (reply?.skills ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
}

export const setSkillEnabled = (api: Api, botId: string, name: string, enabled: boolean) =>
  api<unknown>("PATCH", `${bot(botId)}/skills/${encodeURIComponent(name)}`, { enabled });

export const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

/** Why `text` can't be saved as `field`, or null. */
export function textProblem(field: TextField, text: string): string | null {
  if (field === "name") {
    if (!text.trim()) return "Name can't be empty";
    if (/[\r\n]/.test(text)) return "Name must fit on one line";
    if (text.length > LIMITS.name) return `Name is longer than ${LIMITS.name} characters`;
  }
  if (field === "title") {
    if (/[\r\n]/.test(text)) return "Role must fit on one line";
    if (text.length > LIMITS.title) return `Role is longer than ${LIMITS.title} characters`;
  }
  if (field === "description" && text.length > LIMITS.description) return `Description is longer than ${LIMITS.description} characters`;
  if (field === "soul" && utf8Bytes(text) > LIMITS.soulBytes) return "Instructions are too long";
  return null;
}

export const FIELD_TITLE: Record<TextField, string> = {
  name: "Name",
  title: "Role",
  description: "Description",
  soul: "Instructions",
  memory: "Memory",
};

export function approvalLabel(mode: ApprovalMode | undefined, autoApprove: boolean | undefined): string {
  switch (mode ?? (autoApprove ? "auto" : "ask")) {
    case "ask": return "Ask every time";
    case "edits": return "Allow edits";
    case "auto": return "Auto";
    case "full": return "Full access";
    default: return "Custom";
  }
}

export function worksOnLabel(computer: WireBot["computer"]): string {
  if (!computer) return "Automatic";
  if (computer === "off") return "Off";
  if (computer === "local") return "This computer";
  if (computer === "cloud") return "Cloud computer";
  if (computer === "vm") return "Virtual machine";
  return "Browser only";
}

export const colorLabel = (color: string) => color[0]!.toUpperCase() + color.slice(1);
