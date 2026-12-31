import { DEFAULT_LIMITS, loadConfig } from "../src/config.ts";
import { startRelay } from "../src/server.ts";

/** The Node relay with the limits a test asks for. A Go relay built with `-tags relaytest` reads the same variable. */
await startRelay({ ...loadConfig(process.env), limits: { ...DEFAULT_LIMITS, ...JSON.parse(process.env.RELAY_TEST_LIMITS ?? "{}") } });
