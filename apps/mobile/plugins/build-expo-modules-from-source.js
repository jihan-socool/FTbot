// Expo SDK 58's precompiled ExpoModulesCore crashes at launch (SIGBUS in ExpoViewProps) against React Native 0.88.1's prebuilt core.
const { withPodfileProperties } = require("expo/config-plugins");

module.exports = (config) =>
  withPodfileProperties(config, (config) => {
    config.modResults.EXPO_USE_PRECOMPILED_MODULES = "false";
    return config;
  });
