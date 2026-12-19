import type { ConfigContext, ExpoConfig } from "expo/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import appConfig from "../../../app.config";

beforeEach(() => {
  vi.stubEnv("FTBOT_IOS_BUNDLE_ID", undefined);
  vi.stubEnv("FTBOT_APPLE_TEAM_ID", undefined);
  vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);
  vi.stubEnv("SENTRY_AUTH_TOKEN", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const config: ExpoConfig = {
  name: "FTbot",
  slug: "ftbot",
  ios: { bundleIdentifier: "com.ftbot.mobile" },
  plugins: ["expo-router", ["expo-sharing", { ios: { enabled: true, appGroupId: "group.com.ftbot.mobile" } }]],
  extra: { router: {} },
};

const context = (config: ExpoConfig): ConfigContext => ({
  config,
  projectRoot: "/project",
  staticConfigPath: null,
  packageJsonPath: null,
});

describe("FTbot iPhone app config", () => {
  it("builds a release for a device without any server address", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "production");
    vi.stubEnv("CONFIGURATION", "Release");
    vi.stubEnv("PLATFORM_NAME", "iphoneos");
    vi.stubEnv("EXPO_PUBLIC_API_URL", undefined);
    expect(appConfig(context(config))).toBe(config);
  });

  it("has no passkey domain to associate, whatever server address is set", () => {
    vi.stubEnv("EXPO_PUBLIC_API_URL", "https://app.example.com");
    const built = appConfig(context(config));
    expect(built.ios?.associatedDomains).toBeUndefined();
    expect(built.extra).not.toHaveProperty("passkeyRpIds");
  });

  it("signs as another team's app, and the share extension's app group follows the bundle id", () => {
    vi.stubEnv("FTBOT_IOS_BUNDLE_ID", "dev.example.ftbot");
    vi.stubEnv("FTBOT_APPLE_TEAM_ID", "ABCDE12345");
    const built = appConfig(context(config));
    expect(built.ios).toEqual({ bundleIdentifier: "dev.example.ftbot", appleTeamId: "ABCDE12345" });
    expect(built.plugins).toEqual([
      "expo-router",
      ["expo-sharing", { ios: { enabled: true, appGroupId: "group.dev.example.ftbot" } }],
    ]);
    expect(built.extra).toEqual({ router: {}, iosAppGroup: "group.dev.example.ftbot" });
  });

  it("refuses a malformed bundle id or team id", () => {
    vi.stubEnv("FTBOT_IOS_BUNDLE_ID", "not a bundle");
    expect(() => appConfig(context(config))).toThrow("FTBOT_IOS_BUNDLE_ID");
    vi.stubEnv("FTBOT_IOS_BUNDLE_ID", undefined);
    vi.stubEnv("FTBOT_APPLE_TEAM_ID", "short");
    expect(() => appConfig(context(config))).toThrow("FTBOT_APPLE_TEAM_ID");
  });

  it("adds Sentry's build hooks only with an upload token", () => {
    vi.stubEnv("SENTRY_AUTH_TOKEN", "token");
    expect(appConfig(context(config)).plugins?.at(-1)).toEqual(expect.arrayContaining(["@sentry/react-native/expo"]));
  });
});
