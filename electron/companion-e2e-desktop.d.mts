// Types for companion-e2e-desktop.mjs as its tests use it. Keep in step with the implementation.
export function createDesktopCompanionE2E(options: {
  isPackaged: boolean;
  appVersion: string;
  dataDir?: () => string;
  readCredentials: () => Record<string, unknown> | null | undefined;
  updateCredentials: (derive: (credentials: Record<string, unknown>) => Record<string, unknown>) => Promise<void>;
  powerMonitor?: { on: (event: "resume", listener: () => void) => void } | null;
  log?: (line: string) => void;
  onState?: (state: unknown) => void;
}): {
  readonly enabled: boolean;
  message(): unknown;
  start(): Promise<void>;
  stop(): void;
  reconcile(): Promise<void>;
  prime(): Promise<void>;
  relayOff(): Promise<void>;
  tokenRejected(): void;
  resumed(): void;
};
