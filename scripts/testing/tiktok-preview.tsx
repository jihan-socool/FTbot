// The Apps panel (?view=apps) or the main bot's private chat, connected only to the disposable server.
import { createRoot } from "react-dom/client";
import { ChatView } from "../../src/components/ChatView";
import { DesktopCapabilitiesProvider } from "../../src/components/DesktopCapabilities";
import { PluginsPanel } from "../../src/components/PluginsPanel";
import { loadLocale, setLocale } from "../../src/lib/i18n";
import { applySkin, type SkinId } from "../../src/lib/skins";
import { StoreProvider, useStore } from "../../src/state/store";
import "../../src/styles.css";

const asked = new URLSearchParams(location.search);

function Fixture() {
  const { state } = useStore();
  const bot = state.bots.find((candidate) => candidate.id === asked.get("bot"));
  if (asked.get("view") === "apps") return <PluginsPanel />;
  return <main className="flex h-screen flex-col bg-app text-ink">{bot && <div className="min-h-0 flex-1"><ChatView bot={bot} /></div>}</main>;
}

applySkin((asked.get("skin") ?? "midnight") as SkinId);
const language = asked.get("lang") ?? "en";
await loadLocale(language);
setLocale(language);
createRoot(document.getElementById("root")!).render(<DesktopCapabilitiesProvider><StoreProvider><Fixture /></StoreProvider></DesktopCapabilitiesProvider>);
