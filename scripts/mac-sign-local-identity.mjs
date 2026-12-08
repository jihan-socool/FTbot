import { createRequire } from "node:module";

const fromBuilder = createRequire(createRequire(import.meta.url).resolve("electron-builder"));
const { signAsync } = createRequire(fromBuilder.resolve("app-builder-lib"))("@electron/osx-sign");

export default async function sign(options) {
  const identity = process.env.FTBOT_MAC_SIGN_IDENTITY;
  if (!identity) throw new Error("FTBOT_MAC_SIGN_IDENTITY is not set");
  const optionsForFile = options.optionsForFile;
  await signAsync({
    ...options,
    identity,
    keychain: process.env.FTBOT_MAC_SIGN_KEYCHAIN || options.keychain,
    optionsForFile: (file) => ({
      ...optionsForFile?.(file),
      ...(process.env.FTBOT_MAC_SIGN_TIMESTAMP === "apple" ? {} : { timestamp: "none" }),
    }),
  });
}
