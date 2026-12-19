/** Whether a computer is paired, apart from the connection itself, so any screen can read it without loading the
 * transport and its native modules. */
let paired = false;
const listeners = new Set<() => void>();

export const isPaired = () => paired;

export function setPaired(next: boolean) {
  if (next === paired) return;
  paired = next;
  for (const listener of listeners) listener();
}

export function subscribePaired(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
