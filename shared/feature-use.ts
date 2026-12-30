/** What Settings → Features → Feature use counts. These ids are stored in the data folder's `feature-use.json`, so a
 * renamed one starts again from zero. */
export const PERSON_FEATURES = [
  "sendMessage", "sendRoomMessage", "newThread", "chooseModel", "stopTurn", "steerTurn", "editMessage", "forkThread", "answerCard", "decideApproval", "call", "searchPalette",
  "newBot", "duplicateBot", "newRoom", "newProject", "botPanel", "computerPanel", "activityPanel", "inspectorPanel",
  "automations", "createAutomation", "runAutomation", "files", "business", "messages", "customers", "teamMap", "publishedApps", "skillBurgers", "webPanel", "apps", "mcpServers", "notifications", "shortcuts",
  "settings.overview", "settings.devices", "settings.phone", "settings.ai", "settings.bots", "settings.desktops", "settings.vault", "settings.usage", "settings.transfer", "settings.storage",
  "settings.data", "settings.people", "settings.installations", "settings.features", "settings.account", "settings.plan", "settings.app", "settings.general", "settings.appearance",
] as const;
export type PersonFeature = (typeof PERSON_FEATURES)[number];

/** What a bot's tool calls are counted under, read from the conversations' event logs. */
export const BOT_ABILITIES = [
  "browser", "computer", "files", "commands", "web", "data", "apps", "teammates", "automations", "customers", "memory", "skills", "pages", "images", "phone",
] as const;
export type BotAbility = (typeof BOT_ABILITIES)[number];

export interface FeatureCount {
  count: number;
  /** Milliseconds since the epoch. */
  lastAt: number;
}

export interface BotAbilityCount extends FeatureCount {
  /** Calls the tool reported as failed. */
  failed: number;
}

export type PersonFeatureCounts = Partial<Record<PersonFeature, FeatureCount>>;

/** GET and PUT /api/feature-use. `here` is false for anyone but the desktop app on the server's own computer. */
export type FeatureUseReport =
  | { here: false; on: false }
  | { here: true; on: boolean; person: PersonFeatureCounts; bots: Partial<Record<BotAbility, BotAbilityCount>> };
