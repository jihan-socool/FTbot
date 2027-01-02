// Where inbound messages come from. A source only reports what arrived and how its connection stands: it is handed no way
// to reply, to pick a bot or to start work.
import type { InboundAccount, InboundConnection, InboundEvent, InboundReceipt, InboundSourceId } from "../../shared/inbound-events.ts";

export interface InboundSourceContext {
  account: InboundAccount;
  accept(event: InboundEvent): InboundReceipt;
  /** Replaces the fields given; the rest stay as they were. */
  connection(change: Partial<Omit<InboundConnection, "gaps">> & { gap?: InboundConnection["gaps"][number] }): void;
  /** What it needs to pick up where it stopped, kept across restarts. */
  recall<T>(name: string): T | undefined;
  remember(name: string, value: unknown): void;
}

export interface InboundSource {
  /** How people know it, on runs and in what the bot reads. */
  readonly label: string;
  /** Why this account cannot be watched as asked; null when it can. */
  refusal?(account: InboundAccount, tokenGiven: boolean): string | null;
  /** Keeps what the source signs in with. It is never read back out. */
  keepToken?(account: string, token: string): void;
  /** Lets go of whatever this account was signed in with. */
  forget?(account: InboundAccount): void;
  /** Returns the way to stop. Nothing may reach the context after that has been called. */
  start(context: InboundSourceContext): () => void;
}

export type InboundSources = Record<InboundSourceId, InboundSource>;

/** Contacts nothing: a test hands its events in through POST /api/inbound/accounts/:id/events. */
export const simulatedSource: InboundSource = {
  label: "Simulated account",
  start({ connection }) {
    connection({ state: "connected" });
    return () => {};
  },
};
