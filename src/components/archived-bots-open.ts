const OPEN = "omb:open-archived-bots";

export function openArchivedBots(): void {
  window.dispatchEvent(new Event(OPEN));
}

export function onOpenArchivedBots(open: () => void): () => void {
  window.addEventListener(OPEN, open);
  return () => window.removeEventListener(OPEN, open);
}
