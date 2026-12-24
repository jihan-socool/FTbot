import { Fragment, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { CrmCustomerDetail, CrmMessagePage } from "../../../shared/crm";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { localDay } from "@/lib/transcript-derivations";
import { api } from "@/state/api";
import { bubbleJoins, joinedCorners, SIMPLE_BOT_BUBBLE, SIMPLE_BUBBLE_MAX, SIMPLE_USER_BUBBLE, STAMP_GAP_MS } from "../chat-bubble";
import { DaySeparator } from "../DaySeparator";
import { KIND_LABEL } from "./crm-labels";
import { chatLines, withLatest, withOlder, type ChatLine, type ReadChat } from "./customer-chat";

/** This near its end the conversation follows new messages. */
const FOLLOW_PX = 80;

const caption = (line: ChatLine) => [line.quotedIn && t(KIND_LABEL[line.quotedIn]), line.app, line.writer].filter(Boolean).join(" · ");
const stamped = (line: ChatLine, before: ChatLine | undefined) => !before || localDay(before.at) !== localDay(line.at) || line.at - before.at >= STAMP_GAP_MS;

/** What the customer and the shop wrote to each other: the customer on the left, us on the right. Bots record it; nobody
 * writes to a customer from here. */
export function CustomerChat({ detail }: { detail: CrmCustomerDetail }) {
  const { customer, reports } = detail;
  const [read, setRead] = useState<ReadChat>(() => withLatest(null, detail.chat));
  const [latest, setLatest] = useState(detail.chat);
  if (latest !== detail.chat) {
    setLatest(detail.chat);
    setRead(withLatest(read, detail.chat));
  }
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const lines = useMemo(() => chatLines(read, reports), [read, reports]);

  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const heightBefore = useRef<number | null>(null);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    if (heightBefore.current !== null) box.scrollTop += box.scrollHeight - heightBefore.current;
    else if (following.current) box.scrollTop = box.scrollHeight;
    heightBefore.current = null;
  }, [lines]);

  const loadOlder = useCallback(async () => {
    if (!read.olderCursor) return;
    setLoading(true);
    try {
      const page = await api<CrmMessagePage>(`/api/crm/customers/${customer.id}/messages?before=${encodeURIComponent(read.olderCursor)}`);
      heightBefore.current = scroller.current?.scrollHeight ?? null;
      setRead((current) => withOlder(current, page));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [customer.id, read.olderCursor]);

  const joins = bubbleJoins(lines.map((line, at) => {
    const before = lines[at - 1];
    return { group: line.from === "us" ? "user" : "bot", hidden: false, breakBefore: stamped(line, before) || caption(before!) !== caption(line), breakAfter: false };
  }));
  const today = localDay(Date.now());
  return (
    <section aria-label={t("crm.chat")} data-crm-chat={lines.length} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={scroller} tabIndex={0} onScroll={(event) => { const box = event.currentTarget; following.current = box.scrollHeight - box.scrollTop - box.clientHeight < FOLLOW_PX; }}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-6 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus @2xl:px-6">
        {read.olderCursor && (
          <div className="flex flex-col items-center gap-1 pt-4">
            <button type="button" className="ui-button ui-button-sm" disabled={loading} onClick={() => void loadOlder()}>{t("crm.chat.older")}</button>
            {failed && <p role="alert" className="text-[12px] text-danger">{t("crm.chat.olderFailed")}</p>}
          </div>
        )}
        {lines.length === 0 && (
          <div className="m-auto max-w-sm py-16 text-center">
            <h2 className="text-[17px] font-semibold text-ink">{t("crm.chat.empty")}</h2>
            <p className="mt-2 text-[13px] leading-[18px] text-ink-secondary">{t("crm.chat.emptyHint", { name: customer.name })}</p>
          </div>
        )}
        <ol className="flex flex-col">
          {lines.map((line, at) => {
            const ours = line.from === "us", join = joins[at]!, source = caption(line);
            return (
              <Fragment key={line.id}>
                {stamped(line, lines[at - 1]) && <li><DaySeparator at={line.at} today={today} simple /></li>}
                <li data-crm-line={line.from} className={cn("flex flex-col", ours ? "items-end" : "items-start", join.above ? "mt-1" : "mt-3")}>
                  <span className="sr-only">{ours ? t("crm.chat.us") : customer.name}</span>
                  <p dir="auto" className={cn("w-fit whitespace-pre-wrap [overflow-wrap:anywhere] text-ink", SIMPLE_BUBBLE_MAX, ours ? SIMPLE_USER_BUBBLE : SIMPLE_BOT_BUBBLE, joinedCorners(ours ? "end" : "start", join))}>{line.text}</p>
                  {!join.below && source && <span className="mt-1 px-1 text-[12px] leading-4 text-ink-tertiary">{source}</span>}
                </li>
              </Fragment>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
