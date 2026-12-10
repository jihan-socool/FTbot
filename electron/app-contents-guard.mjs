import { appFrameNavigationAllowed } from "./app-frame-guard.mjs";
import { externalLinkUrl } from "./app-permissions.mjs";

/** The navigation policy of every window that loads the app page with its preload: links open outside, the page
 * navigates only where `navigationAllowed` says, and no page may embed the local server or a saved server. */
export function guardAppContents(win, { shell, navigationAllowed, appServer, log }) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      void shell.openExternal(externalLinkUrl(url)).catch(() => {
        console.warn("The external web link could not be opened");
      });
    } catch {
    }
    return { action: "deny" };
  });
  const guardNavigation = (event, url) => {
    let origin = null;
    try {
      origin = new URL(url).origin;
    } catch {}
    if (navigationAllowed(url)) return;
    event.preventDefault();
    log(`blocked navigation to ${origin ?? "an invalid address"}`);
  };
  win.webContents.on("will-navigate", guardNavigation);
  win.webContents.on("will-redirect", guardNavigation);
  win.webContents.on("will-frame-navigate", (details) => {
    if (details.isMainFrame) return;
    if (!appFrameNavigationAllowed(details)) return void details.preventDefault();
    let target = null;
    let page = null;
    try {
      target = new URL(details.url).origin;
      page = new URL(win.webContents.getURL()).origin;
    } catch {}
    if (!target || !page || target === page) return;
    if (appServer(target)) {
      details.preventDefault();
      log(`blocked subframe navigation to ${details.url}`);
    }
  });
}
