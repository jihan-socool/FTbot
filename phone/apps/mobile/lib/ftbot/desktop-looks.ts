import { useSyncExternalStore } from "react";
import {
  avatarCropRadius,
  botAvatarProfile,
  clampAvatarFocus,
  clampAvatarZoom,
  mascotBodyColorSchema,
  mascotFaceInk,
} from "./desktop-look/bot-avatar";
import { botBodySchema, shownBody, type BotBodyId } from "./desktop-look/bot-body";
import { vivid } from "./desktop-look/carved-face";
import { DEFAULT_MASCOT_BODY } from "./desktop-look/mascot-bodies";
import { isMausColor, MAUS_COLOR_NAMES, MAUS_COLORS, type MausColor } from "./desktop-look/colors";

export type DesktopLookFields = {
  color?: unknown;
  mascotBody?: unknown;
  mascotFaceColor?: unknown;
  mascotBodyColor?: unknown;
  avatarUrl?: unknown;
  avatarCrop?: unknown;
  avatarZoom?: unknown;
  avatarFocusX?: unknown;
  avatarFocusY?: unknown;
  defaultBot?: unknown;
};

export interface DesktopPicture {
  url: string;
  /** Corner radius as a fraction of the avatar's size. */
  radius: number;
  zoom: number;
  focusX: number;
  focusY: number;
}

/** How the paired computer draws a bot, read from the bot's settings there. */
export interface DesktopLook {
  color: MausColor;
  body: BotBodyId;
  bodyColor?: string;
  faceInk?: string;
  picture?: DesktopPicture;
}

export function desktopColor(value: unknown): MausColor {
  return isMausColor(value) ? value : "green";
}

export function desktopBody(value: unknown): BotBodyId {
  return botBodySchema.safeParse(value).data ?? DEFAULT_MASCOT_BODY;
}

export function desktopLook(bot: DesktopLookFields): DesktopLook {
  const color = desktopColor(bot.color);
  const look: DesktopLook = { color, body: shownBody(desktopBody(bot.mascotBody), color, Boolean(bot.defaultBot)) };
  const bodyColor = mascotBodyColorSchema.safeParse(bot.mascotBodyColor).data;
  if (bodyColor) look.bodyColor = bodyColor;
  const faceInk = mascotFaceInk(bot.mascotFaceColor);
  if (faceInk) look.faceInk = faceInk;
  const profile = botAvatarProfile(bot);
  if (profile.avatarUrl && profile.avatarCrop !== "mascot") {
    look.picture = {
      url: profile.avatarUrl,
      radius: Number.parseFloat(avatarCropRadius(profile.avatarCrop)) / 100,
      zoom: clampAvatarZoom(bot.avatarZoom ?? 1),
      focusX: clampAvatarFocus(bot.avatarFocusX ?? 0.5),
      focusY: clampAvatarFocus(bot.avatarFocusY ?? 0.5),
    };
  }
  return look;
}

/** The fill of a body that the Open Bot Avatar engine draws: the shapes and the objects. */
export function engineFill(look: Pick<DesktopLook, "color" | "bodyColor">): string {
  return look.bodyColor ?? vivid(MAUS_COLORS[look.color]);
}

/** The bot's colour for the rest of the app: its row tint, mentions and chat accents. */
export function desktopAccent(bot: DesktopLookFields): string {
  return mascotBodyColorSchema.safeParse(bot.mascotBodyColor).data ?? MAUS_COLORS[desktopColor(bot.color)];
}

let looks = new Map<string, DesktopLook>();
const listeners = new Set<() => void>();

function publish() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function noteDesktopLook(botId: string, bot: DesktopLookFields): void {
  const next = desktopLook(bot);
  const known = looks.get(botId);
  if (known && JSON.stringify(known) === JSON.stringify(next)) return;
  looks.set(botId, next);
  publish();
}

export function forgetDesktopLooks(): void {
  looks = new Map();
  publish();
}

export function useDesktopLook(botId: string | undefined): DesktopLook | undefined {
  return useSyncExternalStore(
    subscribe,
    () => (botId ? looks.get(botId) : undefined),
    () => undefined,
  );
}

/** A colour no paired bot wears yet, for a new bot; the first colour once all are taken. */
export function freshDesktopColor(): MausColor {
  const taken = new Set([...looks.values()].map((look) => look.color));
  return MAUS_COLOR_NAMES.find((color) => !taken.has(color)) ?? MAUS_COLOR_NAMES[0];
}
