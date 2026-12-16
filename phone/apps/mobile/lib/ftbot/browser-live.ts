import { t } from "@lingui/core/macro";
import { ApiError, type FtbotClient } from "./client";
import { computerText } from "./computer-text";
import { fromBase64 } from "./core/bytes";
import type { ServerEvent } from "./core/http";

export type Controller = "you" | "bot" | "someone" | "nobody";

export interface LiveTab {
  tabId: string;
  title: string;
  url: string;
  active: boolean;
}

export interface LiveFrame {
  seq: number;
  uri: string;
  /** The JPEG's size, for the traffic count. */
  bytes: number;
  width: number;
  height: number;
}

export interface LiveState {
  viewerId: string | null;
  /** Input events the computer takes in one `input_batch`. */
  inputBatch: number;
  /** The computer sends JPEG records and takes `frame_rate`. */
  binary: boolean;
  url: string;
  tabs: LiveTab[];
  controller: Controller;
  waiting: boolean;
  error: { message: string; retryable: boolean } | null;
}

export const LIVE_START: LiveState = { viewerId: null, inputBatch: 1, binary: false, url: "", tabs: [], controller: "nobody", waiting: false, error: null };

const read = (data: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(data);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
};

const HEADER_CHARS = 4096;

function jpegSize(base64: string): { width: number; height: number } | null {
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(base64.slice(0, HEADER_CHARS));
  } catch {
    return null;
  }
  const byte = (at: number) => bytes[at]!;
  for (let at = 2; at + 9 < bytes.length;) {
    if (byte(at) !== 0xff) return null;
    const marker = byte(at + 1);
    if (marker >= 0xc0 && marker <= 0xc2) return { height: (byte(at + 5) << 8) | byte(at + 6), width: (byte(at + 7) << 8) | byte(at + 8) };
    at += 2 + ((byte(at + 2) << 8) | byte(at + 3));
  }
  return null;
}

/** Frame metadata can describe the window, not the page: headless Chrome reports 1280×720 for a 1280×577 page. */
export function pageSize(base64: string, width: number, height: number): { width: number; height: number } {
  const image = jpegSize(base64);
  if (!image || !image.width) return { width, height };
  const depicted = image.height * width / image.width;
  return Math.abs(depicted - height) <= Math.max(1, width / image.width) ? { width, height } : { width, height: Math.round(depicted) };
}

export function controllerOf(data: { held?: unknown; owned?: unknown; controlling?: unknown }): Controller {
  if (data.owned === true) return data.controlling === true ? "you" : "someone";
  return data.held === true ? "bot" : "nobody";
}

export function liveEvent(state: LiveState, event: ServerEvent): LiveState {
  const data = read(event.data);
  if (!data) return state;
  switch (event.event) {
    case "ready":
      if (typeof data.viewerId !== "string" || !data.viewerId) return state;
      return {
        ...state,
        viewerId: data.viewerId,
        inputBatch: Number.isInteger(data.inputBatch) && (data.inputBatch as number) > 0 ? (data.inputBatch as number) : 1,
        binary: data.frames === "binary",
        waiting: false,
        error: null,
      };
    case "waiting":
      return { ...state, waiting: true };
    case "frame":
      return state.waiting ? { ...state, waiting: false } : state;
    case "url":
      return typeof data.url === "string" ? { ...state, url: data.url } : state;
    case "tabs":
      return Array.isArray(data.tabs) ? { ...state, tabs: data.tabs.filter((tab): tab is LiveTab => typeof tab?.tabId === "string") } : state;
    case "control":
      return { ...state, controller: controllerOf(data) };
    case "error":
      return { ...state, error: { message: typeof data.message === "string" ? computerText(data.message) : t`The browser view stopped.`, retryable: data.retryable === true } };
    default:
      return state;
  }
}

export interface Shown {
  width: number;
  height: number;
}

export function pagePoint(at: { x: number; y: number }, shown: Shown, frame: Pick<LiveFrame, "width" | "height">): { x: number; y: number } {
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);
  return {
    x: Math.round(clamp(at.x * frame.width / shown.width, frame.width)),
    y: Math.round(clamp(at.y * frame.height / shown.height, frame.height)),
  };
}

export function hover(at: { x: number; y: number }) {
  return { type: "input_mouse", eventType: "mouseMoved", x: at.x, y: at.y };
}

export function click(at: { x: number; y: number }, clicks = 1) {
  const press = (eventType: "mousePressed" | "mouseReleased") => ({ type: "input_mouse", eventType, x: at.x, y: at.y, button: "left", clickCount: clicks });
  return { type: "input_batch", events: [hover(at), press("mousePressed"), press("mouseReleased")] };
}

/** A pointer on the page, 0 to 1 across each side. */
export interface Pointer {
  x: number;
  y: number;
}

/** Trackpad acceleration: a slow finger moves the pointer as far as it moved, a fast one up to three times as far. */
export function pointerGain(speed: number): number {
  return speed <= 0.35 ? 1 : Math.min(3, 1 + (speed - 0.35) * 2.5);
}

/** `dx`/`dy` are the finger's travel and `speed` its speed per second, both as fractions of the shown page. */
export function movePointer(pointer: Pointer, dx: number, dy: number, speed: number): Pointer {
  const gain = pointerGain(speed);
  const clamp = (value: number) => Math.min(Math.max(value, 0), 1);
  return { x: clamp(pointer.x + dx * gain), y: clamp(pointer.y + dy * gain) };
}

export function pointerAt(pointer: Pointer, frame: Pick<LiveFrame, "width" | "height">): { x: number; y: number } {
  const pixel = (share: number, size: number) => Math.min(Math.round(share * size), size - 1);
  return { x: pixel(pointer.x, frame.width), y: pixel(pointer.y, frame.height) };
}

/** The computer turned the input away because this iPhone no longer holds the browser; the control line already says who does. */
export function isControlRefusal(cause: unknown): boolean {
  return cause instanceof ApiError && cause.status === 409 && cause.message === computerText("Browser control changed. Try again.");
}

export function scroll(at: { x: number; y: number }, deltaX: number, deltaY: number) {
  const bound = (value: number) => Math.max(-10_000, Math.min(10_000, Math.round(value)));
  return { type: "input_mouse", eventType: "mouseWheel", x: at.x, y: at.y, deltaX: bound(deltaX), deltaY: bound(deltaY) };
}

const KEYS = {
  Enter: { code: 13, text: "\r" },
  Backspace: { code: 8 },
  Tab: { code: 9 },
  Escape: { code: 27 },
  ArrowLeft: { code: 37 },
  ArrowUp: { code: 38 },
  ArrowRight: { code: 39 },
  ArrowDown: { code: 40 },
} as const;

export type KeyName = keyof typeof KEYS;

export function key(name: KeyName) {
  const spec = KEYS[name];
  const press = (eventType: "keyDown" | "keyUp") => ({
    type: "input_keyboard", eventType, key: name, code: name, windowsVirtualKeyCode: spec.code,
    ...(eventType === "keyDown" && "text" in spec ? { text: spec.text } : {}),
  });
  return { type: "input_batch", events: [press("keyDown"), press("keyUp")] };
}

const TYPED_CHUNK = 4096;

export function typed(text: string) {
  const chunks: { type: "input_keyboard"; eventType: "char"; text: string }[] = [];
  for (let start = 0; start < text.length; ) {
    let end = Math.min(start + TYPED_CHUNK, text.length);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end -= 1;
    chunks.push({ type: "input_keyboard", eventType: "char", text: text.slice(start, end) });
    start = end;
  }
  return chunks;
}

// Hermes (React Native 0.88) has no Intl.Segmenter; this keeps emoji modifiers, ZWJ sequences,
// flags and combining marks with their base so one Backspace erases one of them.
const CLUSTER =
  /[\u{1F1E6}-\u{1F1FF}]{2}|[\s\S](?:[\p{M}\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]|\u200d\p{Extended_Pictographic}?)*/gu;

const characters = (text: string) =>
  typeof Intl.Segmenter === "function"
    ? Array.from(new Intl.Segmenter().segment(text), (part) => part.segment)
    : (text.match(CLUSTER) ?? []);

export function typingChange(sent: string, now: string): { erase: number; add: string } {
  const before = characters(sent);
  const after = characters(now);
  let same = 0;
  while (same < before.length && same < after.length && before[same] === after[same]) same += 1;
  return { erase: before.length - same, add: after.slice(same).join("") };
}

export function webAddress(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  const withScheme = /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".") ? url.href : null;
  } catch {
    return null;
  }
}

export function controlLine(controller: Controller): string {
  switch (controller) {
    case "you":
      return t`You have the browser. The bot waits until you hand it back.`;
    case "bot":
      return t`The bot is using the browser.`;
    case "someone":
      return t`You have the browser on another device.`;
    case "nobody":
      return t`Take over to tap and type in the page.`;
  }
}

const browserPath = (botId: string, threadId: string, what: "live" | "action") =>
  `/api/bots/${encodeURIComponent(botId)}/browser/${what}?threadId=${encodeURIComponent(threadId)}`;

/** Pictures the computer may send before the phone acknowledges one, and the most it sends a second. A computer that
 * predates binary views ignores the query and keeps the event stream. */
export const LIVE_WINDOW = 4;
export const LIVE_FPS = 30;

export const browserLive = (client: FtbotClient, botId: string, threadId: string) =>
  client.stream(`${browserPath(botId, threadId, "live")}&frames=binary&window=${LIVE_WINDOW}&fps=${LIVE_FPS}`);

export const browserAction = (
  client: FtbotClient,
  botId: string,
  threadId: string,
  viewerId: string,
  body: Record<string, unknown>,
) => client.api("POST", browserPath(botId, threadId, "action"), { ...body, viewerId });
