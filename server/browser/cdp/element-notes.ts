import { randomUUID } from "node:crypto";
import { scrubHeldSecrets } from "../../../shared/redact.ts";
import { BROWSER_NOTE_LIMITS, type BrowserElementNote, type BrowserNotesView } from "../../../shared/browser-notes.ts";
import { valueInWorld } from "./evaluate.ts";
import type { FrameTree } from "./frames.ts";
import type { SecretGuard } from "./secrets.ts";

const NEXT_WAIT_MS = 8_000;
const FAILURES_BEFORE_STOP = 20;

// Runs in the top frame's isolated world, which the page's own scripts cannot reach. It installs itself again in each
// new document and covers the page with a clear layer, so no click reaches the page, its frames or its dropdowns; the
// element under the layer is the one picked, and a frame is picked whole. Security: a password, one-time code or card
// field is never picked, and no field value is read.
const PICKER = `(() => {
  if (window.top !== window) return [];
  const picker = window.__ftbotNotes ?? (window.__ftbotNotes = install());
  return picker.next(${NEXT_WAIT_MS});
  function install() {
    const queue = [];
    let wake = null;
    const push = (event) => { if (queue.length < 20) queue.push(event); if (wake) wake(); };
    const host = document.createElement("ftbot-notes");
    host.style.cssText = "all:initial;position:fixed;inset:0;pointer-events:auto;cursor:crosshair;z-index:2147483647";
    const root = host.attachShadow({ mode: "closed" });
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;display:none;box-sizing:border-box;border:2px solid #3b82f6;background:rgba(59,130,246,.12);border-radius:4px;pointer-events:none";
    root.append(box);
    document.documentElement.append(host);
    const SENSITIVE = 'input[type=password],input[autocomplete~="current-password"],input[autocomplete~="new-password"],input[autocomplete~="one-time-code"],input[autocomplete^="cc-"]';
    const FIELD = "input,textarea,select,[contenteditable]:not([contenteditable=false])";
    let hovered = null;
    const under = (root, x, y) => root.elementsFromPoint(x, y).find((element) => element !== host) ?? null;
    const elementOf = (event) => {
      let element = under(document, event.clientX, event.clientY);
      for (let depth = 0; element?.shadowRoot && depth < 4; depth++) {
        const inner = under(element.shadowRoot, event.clientX, event.clientY);
        if (!inner || inner === element) break;
        element = inner;
      }
      return element;
    };
    const show = (target) => {
      hovered = target;
      if (!target) { box.style.display = "none"; return; }
      const r = target.getBoundingClientRect();
      Object.assign(box.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", borderColor: "#3b82f6" });
    };
    const clip = (text, max) => { const flat = String(text ?? "").replace(/\\s+/g, " ").trim(); return flat.length > max ? flat.slice(0, max - 1) + "\\u2026" : flat; };
    const selectorOf = (target) => {
      const parts = [];
      for (let node = target; node && node.nodeType === 1 && parts.length < 6; node = node.parentElement) {
        const tag = node.localName;
        if (node.id && /^[A-Za-z][\\w-]{0,60}$/.test(node.id)) { parts.unshift(tag + "#" + node.id); break; }
        const same = node.parentElement ? [...node.parentElement.children].filter((child) => child.localName === tag) : [];
        parts.unshift(same.length > 1 ? tag + ":nth-of-type(" + (same.indexOf(node) + 1) + ")" : tag);
      }
      return parts.join(" > ");
    };
    const labelOf = (target) => {
      const name = target.getAttribute("aria-label") || target.getAttribute("title") || target.getAttribute("alt") || target.getAttribute("placeholder") || "";
      return target.localName + (name ? ' "' + clip(name, 80) + '"' : "");
    };
    const hold = (event) => { if (!event.isTrusted) return; event.preventDefault(); event.stopImmediatePropagation(); };
    const onMove = (event) => { if (event.isTrusted) show(elementOf(event)); };
    const onClick = (event) => {
      if (!event.isTrusted) return;
      hold(event);
      const target = elementOf(event);
      if (!target) return;
      if (target.closest(SENSITIVE) || target.querySelector(SENSITIVE)) { box.style.borderColor = "#ef4444"; return; }
      push({ kind: "pick", selector: selectorOf(target), label: labelOf(target), text: target.closest(FIELD) ? "" : clip(target.innerText, ${BROWSER_NOTE_LIMITS.text}) });
    };
    const onKey = (event) => { if (event.isTrusted && event.key === "Escape") { hold(event); push({ kind: "stop" }); } };
    const onScroll = () => show(hovered);
    const scrolls = (element, along, delta) => {
      const style = getComputedStyle(element)[along === "y" ? "overflowY" : "overflowX"];
      if (!/auto|scroll|overlay/.test(style)) return false;
      const [position, size, view] = along === "y"
        ? [element.scrollTop, element.scrollHeight, element.clientHeight]
        : [element.scrollLeft, element.scrollWidth, element.clientWidth];
      return delta < 0 ? position > 0 : position + view < size;
    };
    const onWheel = (event) => {
      if (!event.isTrusted) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
      const dx = event.deltaX * unit, dy = event.deltaY * unit;
      for (let element = elementOf(event); element && element !== document.documentElement && element !== document.body;
        element = element.parentElement ?? element.getRootNode().host ?? null) {
        if ((dy && scrolls(element, "y", dy)) || (dx && scrolls(element, "x", dx))) {
          event.preventDefault();
          element.scrollBy(dx, dy);
          return;
        }
      }
    };
    const listeners = [["pointermove", onMove], ["click", onClick], ["keydown", onKey], ["scroll", onScroll],
      ...["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick", "auxclick", "contextmenu"].map((type) => [type, hold])];
    for (const [type, listener] of listeners) window.addEventListener(type, listener, true);
    window.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return {
      next: (waitMs) => {
        if (wake) wake();
        if (queue.length) return Promise.resolve(queue.splice(0));
        return new Promise((resolve) => {
          const timer = setTimeout(() => { wake = null; resolve([]); }, waitMs);
          wake = () => { clearTimeout(timer); wake = null; resolve(queue.splice(0)); };
        });
      },
      stop: () => {
        for (const [type, listener] of listeners) window.removeEventListener(type, listener, true);
        window.removeEventListener("wheel", onWheel, true);
        host.remove();
        delete window.__ftbotNotes;
        if (wake) wake();
      },
    };
  }
})()`;

const STOP = "window.__ftbotNotes?.stop()";

/** What the notes need from their tab. */
export interface NotesPage {
  readonly frames: FrameTree;
  readonly secrets: SecretGuard;
  readonly closed: boolean;
  url(): string;
}

const clip = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");
const pageUrl = (url: string) => scrubHeldSecrets(url.split("#")[0] ?? "").slice(0, BROWSER_NOTE_LIMITS.url);

/** One tab's element picker and the notes the person picked on it. Security: refused while a saved secret is on the page. */
export class ElementNotes {
  readonly #page: NotesPage;
  readonly #listeners = new Set<() => void>();
  #picking = false;
  #generation = 0;
  #notes: BrowserElementNote[] = [];

  constructor(page: NotesPage) {
    this.#page = page;
  }

  view(): BrowserNotesView {
    return { picking: this.#picking, notes: [...this.#notes] };
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async start(): Promise<void> {
    if (this.#picking) return;
    await this.#page.secrets.refuseWhilePresent(this.#page.frames);
    this.#picking = true;
    const generation = ++this.#generation;
    this.#emit();
    void this.#read(generation);
  }

  async stop(): Promise<void> {
    if (!this.#picking) return;
    this.#picking = false;
    this.#generation++;
    this.#emit();
    await this.#run(STOP).catch(() => undefined);
  }

  remove(id: string): void {
    const kept = this.#notes.filter((note) => note.id !== id);
    if (kept.length === this.#notes.length) return;
    this.#notes = kept;
    this.#emit();
  }

  clear(): void {
    if (!this.#notes.length) return;
    this.#notes = [];
    this.#emit();
  }

  /** Takes the picker's clicks until it stops, installing it again after each navigation. */
  async #read(generation: number): Promise<void> {
    let failures = 0;
    const current = () => this.#picking && this.#generation === generation && !this.#page.closed;
    while (current()) {
      if (this.#page.secrets.armed) {
        await this.stop();
        return;
      }
      try {
        const events = await this.#run(PICKER, true);
        failures = 0;
        if (current()) await this.#take(events);
      } catch {
        if (++failures >= FAILURES_BEFORE_STOP) {
          if (current()) await this.stop();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }

  async #take(events: unknown): Promise<void> {
    if (!Array.isArray(events)) return;
    let changed = false;
    for (const event of events as Array<Record<string, unknown>>) {
      if (event?.kind === "stop") {
        await this.stop();
        return;
      }
      if (event?.kind !== "pick" || this.#notes.length >= BROWSER_NOTE_LIMITS.notes) continue;
      const note: BrowserElementNote = {
        id: randomUUID().slice(0, 8),
        selector: scrubHeldSecrets(clip(event.selector, BROWSER_NOTE_LIMITS.selector)),
        label: scrubHeldSecrets(clip(event.label, BROWSER_NOTE_LIMITS.label)),
        text: scrubHeldSecrets(clip(event.text, BROWSER_NOTE_LIMITS.text)),
        url: pageUrl(this.#page.url()),
      };
      if (!note.selector || [note.selector, note.label, note.text].some((value) => this.#page.secrets.holds(value))) continue;
      this.#notes = [...this.#notes, note];
      changed = true;
    }
    if (changed) this.#emit();
  }

  #run(expression: string, awaitPromise = false): Promise<unknown> {
    return valueInWorld(this.#page.frames, this.#page.frames.mainFrameId, expression, { awaitPromise, readOnly: false });
  }

  #emit(): void {
    for (const listener of this.#listeners) {
      try { listener(); } catch {}
    }
  }
}
