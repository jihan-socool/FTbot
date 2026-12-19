import { Directory, File, Paths } from "expo-file-system";
import { currentComputer } from "./computer";

const FOLDER = "ftbot-avatars";
let pictures = new Map<string, Promise<string>>();

function pictureFile(url: string): File {
  const folder = new Directory(Paths.cache, FOLDER);
  folder.create({ intermediates: true, idempotent: true });
  return new File(folder, url.split("/").pop() ?? "avatar");
}

/** A bot's uploaded picture, fetched once from the paired computer into the app's cache folder. */
export function pairedAvatarPicture(url: string): Promise<string> {
  const known = pictures.get(url);
  if (known) return known;
  const load = (async () => {
    const file = pictureFile(url);
    if (!file.exists) {
      const client = currentComputer();
      if (!client) throw new Error("No computer is paired.");
      const { bytes } = await client.bytes(url);
      await file.write(bytes);
    }
    return file.uri;
  })();
  pictures.set(url, load);
  load.catch(() => {
    if (pictures.get(url) === load) pictures.delete(url);
  });
  return load;
}

/** A picture that did not load is fetched again next time. */
export function dropAvatarPicture(url: string): void {
  pictures.delete(url);
  const file = pictureFile(url);
  if (file.exists) file.delete();
}

/** The computer's pictures leave the phone with its pairing. */
export function forgetAvatarPictures(): void {
  pictures = new Map();
  const folder = new Directory(Paths.cache, FOLDER);
  if (folder.exists) folder.delete();
}
