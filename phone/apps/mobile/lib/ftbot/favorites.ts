import { Directory, File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

const FOLDER = "ftbot-favorites-v1";
const NONE: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
let shown: { computer: string; keys: ReadonlySet<string> } | null = null;

const folder = () => new Directory(Paths.document, FOLDER);
const fileFor = (computer: string) => new File(folder(), `${computer}.json`);

function publish() {
  for (const listener of listeners) listener();
}

export function favorites(computer: string | null): ReadonlySet<string> {
  if (!computer) return NONE;
  if (shown?.computer === computer) return shown.keys;
  let keys = NONE;
  try {
    const file = fileFor(computer);
    const saved: unknown = file.exists ? JSON.parse(file.textSync()) : [];
    if (Array.isArray(saved)) keys = new Set(saved.filter((key): key is string => typeof key === "string"));
  } catch {
    keys = NONE;
  }
  shown = { computer, keys };
  return keys;
}

/** Marks or unmarks a picture or video on this phone only; false when the phone could not keep it. */
export function toggleFavorite(computer: string, key: string): boolean {
  const keys = new Set(favorites(computer));
  if (!keys.delete(key)) keys.add(key);
  try {
    folder().create({ intermediates: true, idempotent: true });
    const file = fileFor(computer);
    file.create({ overwrite: true });
    file.writeSync(JSON.stringify([...keys]));
  } catch {
    return false;
  }
  shown = { computer, keys };
  publish();
  return true;
}

/** Favorites leave the phone with the pairing; `keep` is the computer being paired now. */
export function forgetFavorites(keep?: string): void {
  shown = null;
  const all = folder();
  if (all.exists)
    for (const entry of all.list()) if (!keep || entry.name !== `${keep}.json`) entry.delete();
  publish();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useFavorites(computer: string | null): ReadonlySet<string> {
  const read = () => favorites(computer);
  return useSyncExternalStore(subscribe, read, read);
}
