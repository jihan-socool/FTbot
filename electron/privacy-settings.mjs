// macOS's own privacy permissions: asking for the microphone, and the System Settings pane for each permission.

/** macOS 13 and later: the Privacy & Security extension of System Settings. */
const PRIVACY_SECURITY_URL = "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension";

const PANES = Object.freeze({
  mic: "Privacy_Microphone",
  screen: "Privacy_ScreenCapture",
  speech: "Privacy_SpeechRecognition",
  accessibility: "Privacy_Accessibility",
});

/** A permission's pane in System Settings → Privacy & Security, or the section itself for any other name: macOS never
 * asks again for a permission that was denied, so its pane is the only way to grant it. False where there is none. */
export function openPrivacySettings(pane, { available, openExternal }) {
  if (!available) return false;
  // Own-property lookup: "__proto__" or "constructor" must not resolve up the prototype chain.
  const anchor = Object.hasOwn(PANES, pane) ? `?${PANES[pane]}` : "";
  return openExternal(`${PRIVACY_SECURITY_URL}${anchor}`);
}

/** Whether macOS lets this process control the computer now. Accessibility is read live; macOS 15 and later report a
 * new Screen Recording grant only to a process that started after it. Null where the Mac has no such permissions. */
export function macControlPermissions({ available, systemPreferences }) {
  if (!available) return null;
  try {
    return {
      accessibility: systemPreferences.isTrustedAccessibilityClient(false) === true,
      screen: systemPreferences.getMediaAccessStatus("screen") === "granted",
    };
  } catch {
    return null;
  }
}

/** macOS asks the person for the microphone; false where it can't be asked, or when they decline. */
export async function askForMicrophone({ available, systemPreferences }) {
  if (!available) return false;
  try {
    return await systemPreferences.askForMediaAccess("microphone");
  } catch {
    return false;
  }
}
