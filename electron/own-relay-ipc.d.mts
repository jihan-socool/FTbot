export function ownRelayHandlers(options: {
  dataDir: () => string;
  e2e: () => { prime: () => Promise<unknown>; relayOff: () => Promise<unknown> } | null | undefined;
  state: () => Promise<unknown>;
  check?: (host: string, key: unknown) => Promise<unknown>;
  report?: (options: unknown) => Promise<unknown>;
}): Record<string, (event?: unknown, ...args: unknown[]) => unknown>;
