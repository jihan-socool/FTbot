const BOT_ID = /^[\w-]{1,64}$/;
/** Security invariant: a saved server's page can ask without a click, so it can never open more than this many. */
export const MAX_CHAT_WINDOWS = 8;
export const CHAT_WINDOW_BOUNDS = Object.freeze({ width: 460, height: 760, minWidth: 380, minHeight: 520 });

export function chatWindowUrl(page, botId) {
  const url = new URL("/", page);
  url.searchParams.set("chat-window", botId);
  return url.href;
}

/** A bot's chat in its own window. Only the main window's top frame opens one, for a page its navigation policy
 * allows; each window gets the main window's preload, isolation and navigation policy (`secure`). */
export function createChatWindows({ BrowserWindow, owner, windowOptions, secure, navigationAllowed }) {
  const open = new Map();
  const live = () => [...open.values()].filter((win) => !win.isDestroyed());
  return {
    windows: live,
    open(event, input) {
      const main = owner();
      if (!main || main.isDestroyed() || event?.sender !== main.webContents || event.senderFrame !== event.sender.mainFrame) {
        throw new Error("A chat window opens from the main app window");
      }
      const botId = typeof input?.botId === "string" && BOT_ID.test(input.botId) ? input.botId : null;
      if (!botId) throw new Error("A chat window needs a bot");
      const page = main.webContents.getURL();
      if (!navigationAllowed(page)) throw new Error("This page cannot open a chat window");
      const target = chatWindowUrl(page, botId);
      const existing = open.get(target);
      if (existing && !existing.isDestroyed()) {
        if (existing.isMinimized()) existing.restore();
        existing.show();
        existing.focus();
        return { opened: false };
      }
      if (live().length >= MAX_CHAT_WINDOWS) throw new Error("Too many chat windows are open");
      const win = new BrowserWindow({ ...windowOptions(), ...CHAT_WINDOW_BOUNDS, show: false });
      open.set(target, win);
      secure(win);
      win.once("ready-to-show", () => { if (!win.isDestroyed()) win.show(); });
      win.once("closed", () => { if (open.get(target) === win) open.delete(target); });
      void win.loadURL(target).catch(() => {});
      return { opened: true };
    },
  };
}
