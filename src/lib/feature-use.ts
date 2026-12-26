import type { FeatureUseReport, PersonFeature, PersonFeatureCounts } from "../../shared/feature-use";
import type { Action, AppState } from "@/state/store";
import { serverFetch } from "./relay-server";

const PATH = "/api/feature-use";
const JSON_HEADERS = { "content-type": "application/json" };

/** Whether this place counts at all: unknown until it first answers. */
let counting: boolean | undefined;

async function answer(init?: RequestInit): Promise<FeatureUseReport> {
  const response = await serverFetch(PATH, init);
  if (response.status === 404) return { here: false, on: false };
  if (!response.ok) throw new Error(`${response.status}`);
  const report = await response.json() as FeatureUseReport;
  counting = report.on;
  return report;
}

export const readFeatureUse = (): Promise<FeatureUseReport> => answer();

export const saveFeatureUse = (change: { on?: boolean; person?: PersonFeatureCounts }): Promise<FeatureUseReport> =>
  answer({ method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(change) });

/** Counts one use, only while the person's own click or key press is what the page is answering: a panel the app puts
 * back when it starts, or one a bot opens, is not a use. */
export function noteFeatureUse(feature: PersonFeature): void {
  if (counting === false || !globalThis.navigator?.userActivation?.isActive) return;
  void serverFetch(PATH, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ feature }) })
    .then(async (response) => {
      if (response.ok) counting = (await response.json() as { on: boolean }).on;
      else if (response.status === 404) counting = false;
    })
    .catch(() => {});
}

const ALWAYS: Partial<Record<Action["type"], PersonFeature>> = {
  send: "sendMessage", sendGroup: "sendRoomMessage", newTask: "newThread", newGroupTask: "newThread", setModel: "chooseModel", interrupt: "stopTurn", interruptGroup: "stopTurn",
  steerQueued: "steerTurn", steerGroupQueued: "steerTurn", editMessage: "editMessage", forkMessage: "forkThread", answerCard: "answerCard", decideRequest: "decideApproval",
  newBot: "newBot", duplicateBot: "duplicateBot", createGroup: "newRoom", createProject: "newProject",
  showRoutines: "automations", createRoutine: "createAutomation", runRoutine: "runAutomation", showFiles: "files", showBusiness: "business", showCrm: "customers", showTeamMap: "teamMap",
  showPublishedApps: "publishedApps", showSkillBurgers: "skillBurgers", showWebPanel: "webPanel",
};

/** The feature an action uses, or null: closing a panel, or anything the app does by itself, uses none. */
export function featureOfAction(action: Action, state: Pick<AppState, "settingsOpen" | "computerOpen" | "activityOpen" | "inspectorOpen" | "pluginsOpen" | "notificationsOpen" | "shortcutsOpen">): PersonFeature | null {
  const opens = (open: boolean | undefined, shown: boolean, feature: PersonFeature) => ((open ?? !shown) && !shown ? feature : null);
  switch (action.type) {
    case "toggleSettings": return opens(action.open, state.settingsOpen, "botPanel");
    case "toggleComputer": return opens(action.open, state.computerOpen, "computerPanel");
    case "toggleActivity": return opens(action.open, state.activityOpen, "activityPanel");
    case "toggleInspector": return opens(action.open, state.inspectorOpen, "inspectorPanel");
    case "toggleNotifications": return opens(action.open, state.notificationsOpen, "notifications");
    case "toggleShortcuts": return opens(action.open, state.shortcutsOpen, "shortcuts");
    case "togglePlugins": return action.surface === "mcp" && action.open !== false ? "mcpServers" : opens(action.open, state.pluginsOpen, "apps");
    default: return ALWAYS[action.type] ?? null;
  }
}

export function noteAction(action: Action, state: Parameters<typeof featureOfAction>[1]): void {
  const feature = featureOfAction(action, state);
  if (feature) noteFeatureUse(feature);
}
