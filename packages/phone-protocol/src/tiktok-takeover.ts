/** The main bot offering to look after a TikTok account someone just signed in to. `name` is the account's, or the bot's when
 * only its browser is signed in. */
export interface TikTokTakeoverOffer {
  kind: "tiktokTakeover";
  signedIn: "account" | "browser";
  name: string;
  answer?: "working" | "done" | "notNow";
  /** Why connecting failed; the offer stands. */
  problem?: string;
}
