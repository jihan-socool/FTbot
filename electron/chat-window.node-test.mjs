import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { CHAT_WINDOW_BOUNDS, MAX_CHAT_WINDOWS, chatWindowUrl, createChatWindows } from "./chat-window.mjs";

const PAGE = "http://127.0.0.1:8799/?desktop-settings=phone";

function harness({ page = PAGE, allowed = (url) => url.startsWith("http://127.0.0.1:8799/") } = {}) {
  const made = [];
  const secured = [];
  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.destroyed = false;
      this.focused = 0;
      this.loaded = null;
      made.push(this);
    }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    restore() {}
    show() { this.shown = true; }
    focus() { this.focused += 1; }
    loadURL(url) { this.loaded = url; return Promise.resolve(); }
  }
  const mainFrame = {};
  const main = { webContents: { mainFrame, getURL: () => page }, isDestroyed: () => false };
  const chats = createChatWindows({
    BrowserWindow: FakeWindow,
    owner: () => main,
    windowOptions: () => ({ webPreferences: { contextIsolation: true, preload: "/app/preload.cjs" } }),
    secure: (win) => secured.push(win),
    navigationAllowed: allowed,
  });
  const fromMain = { sender: main.webContents, senderFrame: mainFrame };
  return { chats, made, secured, fromMain, main };
}

test("a chat window opens on the main window's own page, for one bot, with the app's preload and navigation policy", () => {
  const { chats, made, secured, fromMain } = harness();
  assert.deepEqual(chats.open(fromMain, { botId: "b_123-x" }), { opened: true });
  assert.equal(made.length, 1);
  const [win] = made;
  assert.equal(win.loaded, "http://127.0.0.1:8799/?chat-window=b_123-x");
  assert.deepEqual(secured, [win]);
  assert.equal(win.options.webPreferences.contextIsolation, true);
  assert.equal(win.options.minWidth, CHAT_WINDOW_BOUNDS.minWidth);
  assert.equal(win.options.show, false);
  win.emit("ready-to-show");
  assert.equal(win.shown, true);
});

test("the same bot's window is brought forward, not opened twice; a closed one opens again", () => {
  const { chats, made, fromMain } = harness();
  chats.open(fromMain, { botId: "b1" });
  assert.deepEqual(chats.open(fromMain, { botId: "b1" }), { opened: false });
  assert.equal(made.length, 1);
  assert.equal(made[0].focused, 1);
  chats.open(fromMain, { botId: "b2" });
  assert.equal(chats.windows().length, 2);
  made[0].destroyed = true;
  made[0].emit("closed");
  chats.open(fromMain, { botId: "b1" });
  assert.equal(made.length, 3);
});

test("only the main window's top frame opens one, for a well-formed bot id and an allowed page", () => {
  const { chats, made, fromMain, main } = harness();
  assert.throws(() => chats.open({ sender: {}, senderFrame: {} }, { botId: "b1" }), /main app window/);
  assert.throws(() => chats.open({ sender: main.webContents, senderFrame: {} }, { botId: "b1" }), /main app window/);
  for (const botId of ["", "../x", "a b", "x".repeat(65), 7, null]) {
    assert.throws(() => chats.open(fromMain, { botId }), /needs a bot/, String(botId));
  }
  const blocked = harness({ allowed: () => false });
  assert.throws(() => blocked.chats.open(blocked.fromMain, { botId: "b1" }), /cannot open/);
  assert.equal(made.length, 0);
});

test("the chat window address keeps the page's origin and drops its path and query", () => {
  assert.equal(chatWindowUrl("https://vps.example.com/settings?x=1#y", "b9"), "https://vps.example.com/?chat-window=b9");
});

test("a page can never open more than MAX_CHAT_WINDOWS at once", () => {
  const { chats, made, fromMain } = harness();
  for (let n = 0; n < MAX_CHAT_WINDOWS; n += 1) chats.open(fromMain, { botId: `b${n}` });
  assert.throws(() => chats.open(fromMain, { botId: "one-more" }), /Too many chat windows/);
  made[0].destroyed = true;
  assert.deepEqual(chats.open(fromMain, { botId: "one-more" }), { opened: true });
});
