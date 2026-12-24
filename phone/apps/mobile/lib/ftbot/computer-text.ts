import { t } from "@lingui/core/macro";

export function computerText(text: string): string {
  switch (text) {
    case "FTbot did not respond":
      return t`FTbot on the computer did not respond. Try again.`;
    case "This page could not be opened. Check the address and try again.":
      return t`This page could not be opened. Check the address and try again.`;
    case "Browser control changed. Try again.":
    case "Browser control changed. Refresh the snapshot before trying again.":
      return t`This iPhone no longer has the browser, so that did not reach the page.`;
    case "The browser could not do that. Try again.":
      return t`The browser could not do that. Try again.`;
    case "The browser is busy with another action and did not answer in time. Try again shortly.":
      return t`The browser is busy with another action. Try again shortly.`;
    case "The bot is still using this browser. Reconnect when it has finished.":
      return t`The bot is still using this browser. Reconnect when it has finished.`;
    case "The browser was slow to take that. Check the page before you repeat it.":
      return t`The browser was slow to take that. Check the page before you repeat it.`;
    case "The browser stopped responding, so it is being restarted. The live view reconnects by itself.":
      return t`The browser stopped responding and is restarting. The view reconnects by itself.`;
    case "The browser could not complete this action. Check that the browser engine is installed, then reconnect.":
      return t`The browser could not do that. Check that the browser is installed on the computer, then reconnect.`;
    case "The browser could not start on this server. Reconnect to retry with a fresh browser session.":
      return t`The browser could not start on the computer. Reconnect to try again.`;
    case "This browser closed after it sat unused, to save memory. Reconnect to open it again.":
      return t`The browser closed after it sat unused. Reconnect to open it again.`;
    case "This browser view is no longer available.":
    case "This browser view is no longer available. Reopen the browser panel.":
    case "This browser view closed.":
    case "The browser connection closed. Reopen the browser panel.":
    case "The browser stream did not connect. Reopen the browser panel.":
    case "The browser stream could not start. Reopen the browser panel.":
      return t`The browser view closed. Reconnect to open it again.`;
    case "the linked file is unavailable":
      return t`This file is no longer on the computer.`;
    default:
      return text;
  }
}
