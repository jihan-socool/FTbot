import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lingui } from "@lingui/vite-plugin";
import { defineConfig } from "vitest/config";
import { isolatedTestFiles } from "./test/vitest-project-paths.ts";

const include = [
  "packages/*/src/**/*.test.{ts,tsx}",
  "apps/mobile/{lib,components}/**/*.test.{ts,tsx}",
  "apps/mobile/plugins/**/*.test.js",
];

// Package scripts run from their own folder, so paths resolve from the repo root, not the cwd.
const root = path.dirname(fileURLToPath(import.meta.url));
// The slowest files start processes (shell scripts, CLIs, servers). CI runs them in their own job
// beside the unit shards, so they never set a shard's finish time. List a new one in
// vitest.processes.json when it takes more than a few seconds.
const processes: string[] = [
  "packages/core/src/node/desktop-runtime.test.ts",
  "packages/core/src/node/shutdown-signals.test.ts",
  "packages/core/src/node/terminal-server.test.ts",
  "packages/logging/src/redaction.test.ts",
];

// Files that mock modules, assign globals, or change the environment by hand keep a fresh module
// graph; the rest share one per worker, which skips re-importing the same modules for every file.
// Spies, stubbed envs and globals, and fake timers are undone before each test (see `test` below
// and pin-test-env.ts), so files that only use those share too.
// Files that replace prototype methods or reference `@hono/node-server` directly keep a fresh
// graph too. By default, starting a Hono listener replaces the global Request and Response.
// The model catalog is built once per process from the model env vars, so files that stub them
// stay isolated too. Database runs give every file its own database, so they never share.
const mutatesSharedState =
  /vi\.(mock|doMock|resetModules)\(|globalThis\.\w+ *=[^=]|(globalThis|global|window)\[[^\]]+\] *=[^=]|process\.env(\.\w+|\[[^\]]+\]) *=[^=]|delete process\.env|defineProperty\((globalThis|global|window|document|navigator|process)|process\.chdir|@vitest-environment|\.prototype\.\w+ *=[^=]|stubEnv\(\s*["'`](RAKAZO_LOCAL_|RAKAZO_OPENAI_COMPATIBLE|PI_)|@hono\/node-server/;
// Opt-in database, canary, live-E2E, and backup suites skip every test unless their env flag is
// set. Excluding them up front avoids transforming and importing 250+ heavy suites during offline
// unit runs.
const skippedSuites = [
  ...(process.env.VERIFY_DATABASE === "1" || process.env.COPY_TEST_DATABASE === "1"
    ? []
    : [
        "**/*.postgres.test.*",
      ]),
  ...(process.env.VERIFY_PROVIDERS ? [] : ["**/*.canary.test.*"]),
  ...(process.env.RUN_COMPUTER_E2E === "1" ? [] : ["**/*.e2e.test.*"]),
  ...(process.env.VERIFY_COMPOSE_BACKUP === "1" ? [] : ["**/*.backup.test.*"]),
];

const isolated = isolatedTestFiles(
  include.flatMap((pattern) => globSync(pattern, { cwd: root, exclude: skippedSuites })),
  processes,
  (file) =>
    Boolean(process.env.COPY_TEST_DATABASE) ||
    mutatesSharedState.test(readFileSync(path.join(root, file), "utf8")),
);

export default defineConfig({
  // Mobile imports its translation catalogs as `.po` files.
  // Some runs start outside the repo, so the config is named rather than searched for.
  plugins: [lingui({ configPath: path.join(root, "lingui.config.ts") })],
  resolve: {
    alias: [
      {
        // The published dist keeps JSX inside .js files, which vite cannot parse;
        // tests load the package's shipped TypeScript source instead.
        find: /^@ronradtke\/react-native-markdown-display$/,
        replacement: fileURLToPath(
          new URL(
            "./packages/chat-ui/node_modules/@ronradtke/react-native-markdown-display/src/index.tsx",
            import.meta.url,
          ),
        ),
      },
      {
        find: /^@lingui\/core\/macro$/,
        replacement: fileURLToPath(
          new URL("./test/lingui-core-macro.ts", import.meta.url),
        ),
      },
      {
        find: /^@lingui\/react\/macro$/,
        replacement: fileURLToPath(
          new URL("./test/lingui-react-macro.ts", import.meta.url),
        ),
      },
      {
        // A native keychain; tests get an in-memory one.
        find: /^expo-secure-store$/,
        replacement: fileURLToPath(
          new URL("./test/expo-secure-store.ts", import.meta.url),
        ),
      },
      {
        // Native navigation; tests get a focused screen with fake router calls.
        find: /^expo-router$/,
        replacement: fileURLToPath(
          new URL("./apps/mobile/lib/navigation/expo-router-test-stub.tsx", import.meta.url),
        ),
      },
      {
        // A native view; tests see its Markdown as text.
        find: /^react-native-enriched-markdown$/,
        replacement: fileURLToPath(
          new URL("./packages/chat-ui/src/enriched-markdown-test-stub.tsx", import.meta.url),
        ),
      },
      // Native-only transitive deps of the renderer contain uncompiled Flow
      // source; stub them out in tests (they never render anyway).
      ...["react-native-fit-image", "@react-native-vector-icons/material-design-icons"].map(
        (dep) => ({
          find: new RegExp(`^${dep.replace(/[/]/g, "\\/")}$`),
          replacement: fileURLToPath(
            new URL("./packages/chat-ui/src/native-test-stubs.tsx", import.meta.url),
          ),
        }),
      ),
    ],
  },
  test: {
    // Load the markdown renderer's shipped TypeScript source through vite so
    // react-native can be mocked in node tests.
    server: { deps: { inline: [/react-native-markdown-display/] } },
    environment: "node",
    setupFiles: ["./test/pin-test-env.ts"],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    projects: [
      { extends: true, test: { name: "processes", include: processes } },
      { extends: true, test: { name: "isolated", include: isolated } },
      {
        extends: true,
        test: {
          name: "shared",
          include,
          exclude: [...processes, ...isolated, ...skippedSuites],
          isolate: false,
        },
      },
    ],
  },
});
