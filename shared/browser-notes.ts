/** The person's notes on page elements, which they add to their next message to the bot. */
export const BROWSER_NOTE_LIMITS = { notes: 20, selector: 300, label: 120, text: 200, url: 500, note: 1000 } as const;

/** One element the person picked; what they write about it stays in their message box. */
export interface BrowserElementNote {
  id: string;
  /** A CSS selector for the element, from its nearest id. */
  selector: string;
  /** Its tag and accessible name, such as `button "Buy now"`. */
  label: string;
  /** The start of its visible text; empty for a form field, whose value is never read. */
  text: string;
  /** The page it is on, without the fragment. */
  url: string;
}

/** The `notes` stream message: one tab's notes, and whether a click on its page picks an element. */
export interface BrowserNotesView {
  picking: boolean;
  notes: BrowserElementNote[];
}

const str = (value: unknown, max: number): string | null => (typeof value === "string" ? value.slice(0, max) : null);

/** A note read from the stream; null when its shape is wrong. */
export function browserNoteOf(value: unknown): BrowserElementNote | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const id = str(raw.id, 40);
  const selector = str(raw.selector, BROWSER_NOTE_LIMITS.selector);
  const label = str(raw.label, BROWSER_NOTE_LIMITS.label);
  const text = str(raw.text, BROWSER_NOTE_LIMITS.text);
  const url = str(raw.url, BROWSER_NOTE_LIMITS.url);
  return id && selector !== null && label !== null && text !== null && url !== null ? { id, selector, label, text, url } : null;
}
