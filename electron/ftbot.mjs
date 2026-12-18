// FTbot: MausBot Cloud (its Starter, Pro and Max plans, checkout and billing), the online MausBot account, organizations
// and their online backups are not part of FTbot. With this off, the desktop app never offers or opens them, exactly as a
// development build already runs. Turn it back on only to bring those services back.
export const FTBOT_MAUSBOT_CLOUD = false;

// FTbot: in-app updates read FTbot's GitHub releases, which "Build FTbot for Mac" (release=true) publishes for Apple
// silicon Macs only. Windows, Linux and Intel Macs have no FTbot release to update to, so every check there would fail.
export const FTBOT_IN_APP_UPDATES = process.platform === "darwin" && process.arch === "arm64";

// FTbot: the original project's online services are not FTbot's: its account and phone relay service
// (accounts.openmausbot.com), its Composio connected-apps service, its bug-report inbox and its team library. With this
// off nothing is sent to them, exactly as a development build already runs: phones pair on the same Wi-Fi, over Tailscale
// or through the person's own relay, and connected apps use the person's own Composio key.
export const FTBOT_MAUSBOT_SERVICES = false;
