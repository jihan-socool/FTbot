// FTbot: who controls this computer.
//
// The main bot is the person's default bot (the built-in helper every install starts with) while it holds a Chief's
// powers. It controls this computer's desktop, apps and a shared computer's screen unless the person turns that off; every
// other bot does only once the person turns it on for that bot (`controlsThisComputer`). A bot without it keeps its own
// browser, tools and instructions, and hands a desktop step to the main bot with coordinate_bots; the main bot asks the
// person before it acts on work another bot handed it.
import { chiefLevel } from "./chief-level.ts";
import type { DefaultBotFields } from "../shared/default-bot.ts";

type MainBotCandidate = { id: string; name: string; chiefOfStaff?: boolean; movedTo?: unknown; controlsThisComputer?: boolean } & DefaultBotFields;

export const FTBOT_MAIN_ONLY_CODE = "ftbot_main_bot_only";

/** Test servers only: OpenMausBot's full-server tests drive this computer with ordinary bots, so they set
 * OMB_TEST_ANY_BOT_THIS_COMPUTER=1 to keep testing that machinery. The app never sets it. */
export function anyBotUsesThisComputerForTests(): boolean {
  return process.env.OMB_TEST_ANY_BOT_THIS_COMPUTER === "1";
}

/** Whether this bot is the main bot. */
export function isMainBot(bot: MainBotCandidate | null | undefined): boolean {
  return Boolean(bot?.defaultBot) && chiefLevel(bot);
}

/** The main bot among these bots, if one is set up. */
export function mainBotOf<T extends MainBotCandidate>(bots: readonly T[]): T | undefined {
  return bots.find((bot) => isMainBot(bot) && !bot.movedTo);
}

/** Whether the person lets this bot control this computer: the main bot unless turned off, any other bot once turned on. */
export function mayControlThisComputer(bot: MainBotCandidate): boolean {
  return bot.controlsThisComputer ?? isMainBot(bot);
}

/** Why this bot may not control this computer, in words for the bot; null when it may. */
export function hostComputerRefusal(bot: MainBotCandidate | null | undefined, bots: readonly MainBotCandidate[]): string | null {
  if (!bot || mayControlThisComputer(bot) || anyBotUsesThisComputerForTests()) return null;
  const why = `The person has not turned on "Control this computer" for ${bot.name}, so it cannot use this computer's desktop, apps or a shared computer's screen. ` +
    "Do website work in your own browser as usual. ";
  const main = mainBotOf(bots);
  if (!main || main.id === bot.id || !mayControlThisComputer(main)) {
    return why + `If a step really needs the desktop or another app, tell the person plainly that they can turn on "Control this computer" in ${bot.name}'s settings. Never try to get around this.`;
  }
  return why + `If a step really needs the desktop or another app, hand exactly that step to ${main.name}, the main bot, with coordinate_bots ` +
    `(bot_ids: ["${main.id}"]): say what to do, on which app or site, and put what counts as finished in done_when. ` +
    `${main.name} asks the person before it acts, and its result comes back to you. Never try to get around this.`;
}

/** The same rule as a turn note, so a bot that is not the main bot knows before it plans its work. */
export function hostComputerNote(bot: MainBotCandidate | null | undefined, bots: readonly MainBotCandidate[]): string {
  const refusal = hostComputerRefusal(bot, bots);
  return refusal ? ` ${refusal}` : "";
}

/** The main bot asks the person before using this computer for work another bot handed it, at every approval level. */
export function mainBotMustAsk(bot: MainBotCandidate | null | undefined, handedByAnotherBot: boolean): boolean {
  return handedByAnotherBot && isMainBot(bot);
}

export function hostComputerRefusalError(message: string): Error {
  return Object.assign(new Error(message), { status: 409, code: FTBOT_MAIN_ONLY_CODE });
}
