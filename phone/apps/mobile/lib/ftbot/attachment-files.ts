import { Directory, File, Paths } from "expo-file-system";
import { artifactCacheFileName } from "../artifacts/artifact-file";
import { storedAttachment } from "./attachments";
import { currentComputer } from "./computer";

const FOLDER = "ftbot-files";
let files = new Map<string, Promise<File>>();
let written = 0;

/** A picture or file of a message, fetched once from the paired computer into the app's cache folder. */
export function pairedAttachmentFile(artifactId: string, mimeType: string): Promise<File> {
  const cached = files.get(artifactId);
  if (cached) return cached.then((file) => (file.exists ? file : refetch(artifactId, mimeType, cached)));
  return fetchInto(files, artifactId, mimeType);
}

function refetch(artifactId: string, mimeType: string, stale: Promise<File>): Promise<File> {
  if (files.get(artifactId) === stale) files.delete(artifactId);
  return pairedAttachmentFile(artifactId, mimeType);
}

function fetchInto(batch: Map<string, Promise<File>>, artifactId: string, mimeType: string): Promise<File> {
  const load = (async () => {
    const attachment = storedAttachment(artifactId);
    const client = currentComputer();
    if (!attachment?.threadId || !attachment.messageId || !client) throw new Error("This file is not on the computer.");
    const { bytes } = await client.bytes(
      `/api/threads/${encodeURIComponent(attachment.threadId)}/messages/${encodeURIComponent(attachment.messageId)}/file`,
      { path: attachment.path },
    );
    if (currentComputer() !== client) throw new Error("This file is from a computer this iPhone no longer uses.");
    const folder = new Directory(Paths.cache, FOLDER);
    folder.create({ intermediates: true, idempotent: true });
    written += 1;
    const file = new File(folder, artifactCacheFileName(`${Date.now()}-${written}`, mimeType));
    await file.write(bytes);
    return file;
  })();
  batch.set(artifactId, load);
  load.catch(() => {
    if (batch.get(artifactId) === load) batch.delete(artifactId);
  });
  return load;
}

/** The computer's files leave the phone with its pairing. */
export function forgetAttachmentFiles(): void {
  files = new Map();
  const folder = new Directory(Paths.cache, FOLDER);
  if (folder.exists) folder.delete();
}
