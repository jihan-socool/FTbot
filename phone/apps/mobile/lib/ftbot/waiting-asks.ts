import { ApiError, type FtbotClient } from "./client";

/** A question or approval from the computer's GET /api/needs-you (shared/today.ts). */
export type WaitingAsk = {
  threadId: string;
  text: string;
  at: number;
  /** Set on an approval: what it would allow. */
  approve?: string;
};

type NeedsYouItem = { kind: string; at: number; threadId?: string; text?: string; textCode?: string; textParams?: { what?: unknown } };

export async function waitingAsks(client: FtbotClient, signal?: AbortSignal): Promise<WaitingAsk[]> {
  try {
    const { items } = await client.api<{ items: NeedsYouItem[] }>("GET", "/api/needs-you?approvals=1", undefined, signal);
    return items.flatMap(({ kind, at, threadId, text, textCode, textParams }) => {
      if (kind !== "question" || !threadId || !text) return [];
      const approve = textCode === "chat.notice.approve" && typeof textParams?.what === "string" ? textParams.what : null;
      return [{ threadId, text, at, ...(approve ? { approve } : {}) }];
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return [];
    throw error;
  }
}
