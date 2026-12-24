const OPEN = "omb:open-archived-bots";

/** Shows the archived bots, whose panel the sidebar draws. */
export function openArchivedBots(): void {
  window.dispatchEvent(new Event(OPEN));
}

export function onOpenArchivedBots(open: () => void): () => void {
  window.addEventListener(OPEN, open);
  return () => window.removeEventListener(OPEN, open);
}
