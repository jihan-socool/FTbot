import { useState } from "react";
import { MousePointerClick, X } from "lucide-react";
import { t } from "@/lib/i18n";
import { BROWSER_NOTE_LIMITS, type BrowserElementNote, type BrowserNotesView } from "../../../shared/browser-notes";

export function notesMessage(notes: readonly BrowserElementNote[], written: Readonly<Record<string, string>>): string {
  const pages = new Map<string, string[]>();
  notes.forEach((note, index) => {
    const lines = pages.get(note.url) ?? [];
    const text = written[note.id]?.trim().slice(0, BROWSER_NOTE_LIMITS.note);
    lines.push(`${index + 1}. ${note.label} (${note.selector})${note.text ? ` "${note.text}"` : ""}${text ? `\n   ${t("browser.notes.note", { text })}` : ""}`);
    pages.set(note.url, lines);
  });
  return [...pages].map(([url, lines]) => `${t("browser.notes.heading", { url })}\n${lines.join("\n")}`).join("\n\n");
}

export function ElementNotesTray({ botName, view, onPick, onRemove, onSend }: {
  botName: string;
  view: BrowserNotesView;
  onPick: (on: boolean) => void;
  onRemove: (id: string) => void;
  onSend: (text: string) => void;
}) {
  const [written, setWritten] = useState<Record<string, string>>({});
  if (!view.picking && !view.notes.length) return null;
  return (
    <div data-browser-notes="" className="flex max-h-56 shrink-0 flex-col gap-2 overflow-y-auto border-t border-hairline/40 bg-card px-3 py-2 text-[12px]">
      <div className="flex items-center gap-2">
        <MousePointerClick size={14} className="shrink-0 text-accent-text" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-ink-secondary">{t(view.picking ? "browser.notes.hint" : "browser.notes.title")}</span>
        <button type="button" className="rounded-lg px-2 py-1 text-ink-secondary hover:bg-inset hover:text-ink" onClick={() => onPick(!view.picking)}>
          {t(view.picking ? "browser.notes.stop" : "browser.notes.pick")}
        </button>
        <button
          type="button"
          disabled={!view.notes.length}
          className="rounded-lg bg-accent px-3 py-1 text-accent-ink disabled:opacity-40"
          onClick={() => { onSend(notesMessage(view.notes, written)); setWritten({}); }}
        >
          {t("browser.notes.send")}
        </button>
      </div>
      {view.notes.length ? (
        <ol className="flex flex-col gap-1.5">
          {view.notes.map((note, index) => (
            <li key={note.id} className="flex items-start gap-2">
              <span className="mt-1 flex size-5 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] text-accent-ink">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-ink" title={note.selector}>
                  {note.label}
                  <span className="ml-2 font-mono text-[11px] text-ink-tertiary">{note.selector}</span>
                </div>
                <input
                  className="mt-1 w-full rounded-lg bg-inset px-2 py-1 text-[12px] outline-none focus:ring-1 focus:ring-accent"
                  maxLength={BROWSER_NOTE_LIMITS.note}
                  placeholder={t("browser.notes.placeholder", { name: botName })}
                  aria-label={t("browser.notes.field", { number: String(index + 1) })}
                  value={written[note.id] ?? ""}
                  onChange={(event) => { const text = event.target.value; setWritten((all) => ({ ...all, [note.id]: text })); }}
                />
              </div>
              <button type="button" className="mt-1 rounded p-0.5 text-ink-tertiary hover:bg-inset hover:text-ink" aria-label={t("browser.notes.remove")} onClick={() => onRemove(note.id)}>
                <X size={13} />
              </button>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
