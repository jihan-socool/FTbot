const BOT_ID = /^[\w-]{1,64}$/;

export function chatWindowBotId(href: string = window.location.href): string | null {
  const id = new URL(href).searchParams.get("chat-window");
  return id && BOT_ID.test(id) ? id : null;
}

export const chatWindowOffered = (): boolean => Boolean(window.ogb?.chatWindow) && chatWindowBotId() === null;

export function openChatWindow(botId: string): void {
  void window.ogb?.chatWindow?.open({ botId }).catch(() => {});
}
