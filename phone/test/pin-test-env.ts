import { afterAll, afterEach, beforeEach, vi } from "vitest";
import { pinLocalSecretStore } from "./pin-secret-store.js";

// Files that share loaded modules must not leave fake timers behind for the next file. Vitest
// undoes spies and stubs only before each test, so a file's last ones are undone here as well.
afterEach(() => {
  vi.useRealTimers();
});
// Stand-ins for native modules (aliased in vitest.config.ts) start each test from their defaults.
const stubResets = Symbol.for("rakazo.test-stub-resets");
beforeEach(() => {
  const resets = (globalThis as { [stubResets]?: Set<() => void> })[stubResets];
  for (const reset of resets ?? []) reset();
});
afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const dom = (
  globalThis as typeof globalThis & {
    jsdom?: { window: { localStorage: unknown } };
  }
).jsdom;

if (dom) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  // Vitest skips host globals even when their getters return undefined.
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: dom.window.localStorage,
  });
  afterAll(() => {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
}

/**
 * `pnpm test` must stay emulator-only even when a developer .env points at
 * Pi, Docker, Graphile, or live Composio. Opt-in canaries set VERIFY_PROVIDERS.
 */
if (!process.env.VERIFY_PROVIDERS) {
  process.env.RAKAZO_LIVE_MODEL_CATALOG = "off";
  process.env.AGENT_RUNTIME = "scripted";
  process.env.SANDBOX_PROVIDER = "fake";
  process.env.CLOUD_AGENT_PROVIDER = "emulator";
  process.env.MEDIA_GENERATION_PROVIDER = "disabled";
  delete process.env.MEDIA_GENERATION_API_KEY;
  process.env.PAID_SERVICES_PROVIDER = "disabled";
  delete process.env.PAID_SERVICES_API_KEY;
  process.env.CREDENTIAL_PROXY_PROVIDER = "disabled";
  delete process.env.CURSOR_API_KEY;
  process.env.WAKEUP_DRIVER = "memory";
  delete process.env.COMPOSIO_API_KEY;
  delete process.env.INTEGRATIONS_CATALOG_URL;
  delete process.env.EMAIL_PROVIDER;
  delete process.env.EMAIL_API_KEY;
  delete process.env.SMTP_URL;
  delete process.env.BOT_EMAIL_SMTP_URL;
  pinLocalSecretStore();
  if (!process.env.VERIFY_DATABASE) {
    delete process.env.DATABASE_URL;
    delete process.env.REALTIME_DATABASE_URL;
  }
}
delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
delete process.env.OTEL_EXPORTER_OTLP_HEADERS;
delete process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
delete process.env.OTEL_EXPORTER_OTLP_TRACES_HEADERS;
delete process.env.OTEL_EXPORTER_OTLP_PROTOCOL;
delete process.env.OTEL_EXPORTER_OTLP_TRACES_PROTOCOL;
delete process.env.OTEL_CAPTURE_CONTENT;
delete process.env.AXIOM_TOKEN;
delete process.env.AXIOM_DATASET;
delete process.env.SENTRY_DSN;
delete process.env.SENTRY_BROWSER_DSN;
if (!process.env.VERIFY_LOGGING) {
  process.env.LOG_LEVEL = "off";
}

// Tests must never export product analytics to a configured collector.
process.env.ANALYTICS_PROVIDER = "none";
