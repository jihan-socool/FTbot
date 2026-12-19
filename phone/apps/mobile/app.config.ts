import type { ConfigContext, ExpoConfig } from "expo/config";

const BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const APPLE_TEAM_ID = /^[A-Z0-9]{10}$/;

/**
 * FTbot for iPhone pairs with a computer, so a build needs no server address or account service. Two optional
 * variables sign it as someone else's app: FTBOT_IOS_BUNDLE_ID (the share extension's app group follows it) and
 * FTBOT_APPLE_TEAM_ID.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  let result = config as ExpoConfig;

  const ownBundleId = env("FTBOT_IOS_BUNDLE_ID");
  if (ownBundleId && !BUNDLE_ID.test(ownBundleId)) {
    throw new Error("FTBOT_IOS_BUNDLE_ID must be a reverse-DNS bundle identifier.");
  }
  const ownTeamId = env("FTBOT_APPLE_TEAM_ID");
  if (ownTeamId && !APPLE_TEAM_ID.test(ownTeamId)) {
    throw new Error("FTBOT_APPLE_TEAM_ID must be a 10-character Apple Developer Team ID.");
  }

  if (ownBundleId || ownTeamId) {
    const appGroup = ownBundleId ? `group.${ownBundleId}` : undefined;
    result = {
      ...result,
      ios: {
        ...result.ios,
        ...(ownBundleId ? { bundleIdentifier: ownBundleId } : {}),
        ...(ownTeamId ? { appleTeamId: ownTeamId } : {}),
      },
      ...(appGroup && result.plugins
        ? {
            plugins: result.plugins.map((plugin) =>
              Array.isArray(plugin) && plugin[0] === "expo-sharing"
                ? [plugin[0], { ...plugin[1], ios: { ...plugin[1]?.ios, appGroupId: appGroup } }]
                : plugin,
            ),
          }
        : {}),
      ...(appGroup ? { extra: { ...result.extra, iosAppGroup: appGroup } } : {}),
    };
  }

  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  if (googleServicesFile) {
    result = { ...result, android: { ...result.android, googleServicesFile } };
  }

  // Native crash handling autolinks; upload build hooks are optional and require credentials.
  if (process.env.SENTRY_AUTH_TOKEN) {
    result = {
      ...result,
      plugins: [
        ...(result.plugins ?? []),
        [
          "@sentry/react-native/expo",
          {
            organization: process.env.SENTRY_ORG,
            project: process.env.SENTRY_PROJECT,
            url: process.env.SENTRY_URL,
            // R8 obfuscates release Java and Kotlin, so upload its mapping to read native stacks.
            experimental_android: {
              enableAndroidGradlePlugin: true,
              autoUploadProguardMapping: true,
              uploadNativeSymbols: false,
              includeNativeSources: false,
            },
          },
        ],
      ],
    };
  }
  return result;
};

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value || undefined;
}
