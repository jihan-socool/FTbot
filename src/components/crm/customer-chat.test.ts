import { describe, expect, it } from "vitest";

import type { CrmMessage } from "../../../shared/crm";
import type { CrmReport } from "../../../shared/crm-reports";
import { chatLines, withLatest, withOlder } from "./customer-chat";

const message = (at: number, over: Partial<CrmMessage> = {}): CrmMessage => ({ id: `m${at}`, from: "customer", text: `text ${at}`, at, app: "WhatsApp", by: { kind: "bot", name: "Nova" }, ...over });
const report = (over: Partial<CrmReport>): CrmReport => ({
  id: "r1", kind: "inquiry", stage: "open", customer: { id: "c", name: "Emily" }, what: "Caps", said: "How much for 200 caps?", quantity: "", amount: null, currency: null,
  at: 5, app: "TikTok", ref: "x", inquiryId: null, bot: { id: "b", name: "Nova" }, threadId: "t", excluded: false, createdAt: 5, updatedAt: 5, ...over,
});
const ids = (chat: { messages: CrmMessage[] }) => chat.messages.map((one) => one.id);

describe("what of a conversation has been read", () => {
  it("takes new messages in, keeps the earlier ones read, and still knows where the rest begins", () => {
    const first = withLatest(null, { messages: [message(3), message(4)], total: 4, olderCursor: "3.1" });
    const more = withOlder(first, { messages: [message(1), message(2)], total: 4, olderCursor: null });
    expect(ids(more)).toEqual(["m1", "m2", "m3", "m4"]);
    const after = withLatest(more, { messages: [message(4, { text: "edited" }), message(5)], total: 5, olderCursor: "4.2" });
    expect(ids(after)).toEqual(["m1", "m2", "m3", "m4", "m5"]);
    expect(after.messages[3]!.text).toBe("edited");
    expect(after.olderCursor, "the start was reached").toBeNull();
  });

  it("starts over from the latest when more arrived than one page holds, so no gap is hidden", () => {
    const read = withLatest(null, { messages: [message(1)], total: 1, olderCursor: null });
    expect(withLatest(read, { messages: [message(8), message(9)], total: 60, olderCursor: "8.8" })).toMatchObject({ olderCursor: "8.8", messages: [{ id: "m8" }, { id: "m9" }] });
  });
});

it("starts over when history arrives before what was read to its start, so it can be reached", () => {
  const start = withOlder(withLatest(null, { messages: [message(8), message(9)], total: 3, olderCursor: "8.1" }), { messages: [message(7)], total: 3, olderCursor: null });
  const latest = { messages: [message(8), message(9)], olderCursor: "8.1" };
  expect(withLatest(start, { ...latest, total: 3 }).olderCursor).toBeNull();
  expect(withLatest(start, { ...latest, total: 40 })).toMatchObject({ olderCursor: "8.1", older: false });
});

describe("the lines drawn", () => {
  it("puts words only an inquiry quotes in their place, and names the bot only on our side", () => {
    const lines = chatLines({ messages: [message(1), message(9, { from: "us" })], olderCursor: null }, [report({})]);
    expect(lines.map(({ text, from, writer, quotedIn }) => [text, from, writer, quotedIn])).toEqual([
      ["text 1", "customer", "", null], ["How much for 200 caps?", "customer", "", "inquiry"], ["text 9", "us", "Nova", null],
    ]);
  });

  it("quotes nothing the conversation already shows, or that belongs before what was read", () => {
    const said = message(5, { text: "Hi!  how much for 200 caps? Thanks", app: "tiktok" });
    expect(chatLines({ messages: [said], olderCursor: null }, [report({}), report({ id: "r2", kind: "spend", said: "" })])).toHaveLength(1);
    expect(chatLines({ messages: [message(8)], olderCursor: "8.1" }, [report({})])).toHaveLength(1);
  });

  it("keeps the same short words said in another app or on another day", () => {
    const yes = message(5, { text: "Yes, please", app: "WhatsApp" });
    for (const other of [{ app: "Email" }, { app: "WhatsApp", at: 5 + 3 * 86_400_000 }]) expect(chatLines({ messages: [yes], olderCursor: null }, [report({ said: "Yes, please", ...other })])).toHaveLength(2);
  });
});
