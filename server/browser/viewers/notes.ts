import type { BrowserNotesView } from "../../../shared/browser-notes.ts";
import { DriverError } from "../cdp/errors.ts";
import type { Tab } from "../tabs.ts";

export type NotesOutput = { type: "notes"; tabId: string } & BrowserNotesView;

/** After a change of control: each view the page is shown to gets every tab's notes, and pointing stops while no one holds the browser. */
export function controlChangedNotes(tabs: readonly Tab[], shownTo: readonly { push(output: NotesOutput): void }[], held: boolean): void {
  for (const tab of tabs) {
    if (!held) void tab.page.notes.stop();
    for (const viewer of shownTo) viewer.push({ type: "notes", tabId: tab.id, ...tab.page.notes.view() });
  }
}

/** The person's element-note commands on the tab in front; false for any other message. */
export async function notesInput(tab: Tab, message: Record<string, unknown>, notice: (text: string) => void): Promise<boolean> {
  const notes = tab.page.notes;
  switch (message.type) {
    case "notesPick":
      try {
        if (message.on === true) await notes.start();
        else await notes.stop();
      } catch (error) {
        if (error instanceof DriverError) notice(error.message);
      }
      return true;
    case "notesRemove":
      if (typeof message.id === "string") notes.remove(message.id);
      return true;
    case "notesClear":
      notes.clear();
      await notes.stop();
      return true;
    default:
      return false;
  }
}
