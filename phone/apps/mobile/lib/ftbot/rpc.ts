import { t } from "@lingui/core/macro";
import type { ListedBot, Me, RpcPath, SpaceNavigation } from "@rakazo/contracts";
import type { FtbotClient } from "./client";

export const FTBOT_SPACE_ID = "ftbot";
const OWNER_ID = "ftbot-owner";

/** The fields of the computer's `WireBot` (packages/phone-protocol) this app reads. */
type FtbotBot = {
  id: string;
  threadId: string;
  name: string;
  description: string;
  soul?: string;
  color: string;
  unread: boolean;
  notifications: boolean;
  pinned?: boolean;
  hidden?: boolean;
  activity?: string;
  messages?: Array<{ text?: string; createdAt?: number; at?: number }>;
};

const BOT_COLORS: Record<string, string> = {
  green: "#009957",
  blue: "#377FE6",
  red: "#D94B52",
  orange: "#E78531",
  purple: "#8057C8",
  cyan: "#0EA5C6",
  pink: "#D84F8B",
  yellow: "#D8A729",
  teal: "#01A492",
  coral: "#E5634E",
  silver: "#A8ADB4",
  chrome: "#B3BAC4",
};

export class FtbotUnavailable extends Error {
  constructor(readonly procedure: string) {
    super(t`This isn’t available with FTbot yet.`);
    this.name = "FtbotUnavailable";
  }
}

function iso(ms: number | undefined): string {
  return new Date(typeof ms === "number" && ms > 0 ? ms : 0).toISOString();
}

export function listedBot(bot: FtbotBot): ListedBot {
  const last = bot.messages?.at(-1);
  const lastAt = iso(last?.createdAt ?? last?.at);
  return {
    id: bot.id,
    spaceId: FTBOT_SPACE_ID,
    name: bot.name,
    title: "",
    description: bot.description,
    instructions: bot.soul ?? "",
    color: BOT_COLORS[bot.color] ?? "#71717A",
    notifyOnFinish: bot.notifications,
    pinned: bot.pinned ?? false,
    sectionId: null,
    archivedAt: null,
    unread: bot.unread,
    parentBotId: null,
    memoryScope: null,
    threadId: bot.threadId,
    preview: last?.text ?? "",
    status: bot.activity === "working" ? "running" : "idle",
    runErrorId: null,
    computerMode: "dedicated",
    updatedAt: lastAt,
    createdAt: lastAt,
    voiceId: null,
    autoSpeak: false,
    modelProvider: null,
    modelId: null,
    thinkingLevel: null,
    teamChatAmbientEnabled: false,
    teamChatRules: "",
    fleetManagement: false,
    replyMode: "chat",
    conversationMode: "shared",
    canEdit: true,
    canManageAccess: true,
    disabledBuiltinTools: [],
    webhookConfigured: false,
    spawnKey: null,
  };
}

function me(client: FtbotClient): Me {
  return {
    labs: [],
    labsAvailable: [],
    ticketBoardEnabled: false,
    phoneCallsEnabled: false,
    navLinks: [],
    userId: OWNER_ID,
    email: "owner@ftbot.invalid",
    name: client.pairing.name,
    spaceId: FTBOT_SPACE_ID,
    isDeploymentOwner: true,
    isAdmin: true,
    needsModel: false,
    defaultProvider: null,
    defaultModel: null,
    hostCredentialProvider: null,
    hostCredentialSource: null,
    computerHost: "this-mac",
    canChooseHostComputer: false,
    sandboxProvider: "ftbot",
    mcpStdioEnabled: false,
    avatarStyle: "organic",
    billingEnabled: false,
  };
}

async function bots(client: FtbotClient): Promise<ListedBot[]> {
  const fleet = await client.api<{ bots: FtbotBot[] }>("GET", "/api/bots?messages=1");
  return fleet.bots.filter((bot) => !bot.hidden).map(listedBot);
}

async function navigation(client: FtbotClient): Promise<SpaceNavigation> {
  const listed = await bots(client);
  return {
    current: {
      id: FTBOT_SPACE_ID,
      name: client.pairing.name,
      bots: listed,
      groups: [],
      externalConversations: [],
      botSections: [],
    },
    spaces: [
      {
        id: FTBOT_SPACE_ID,
        name: client.pairing.name,
        isDefault: true,
        hasContent: listed.length > 0,
        bots: [],
        groups: [],
        externalConversations: [],
        botSections: [],
      },
    ],
    firstBotDue: false,
  };
}

/** Answers a Rakazo procedure from the paired FTbot computer. */
export async function ftbotRpc(client: FtbotClient, procedure: RpcPath): Promise<unknown> {
  switch (procedure) {
    case "me":
      return me(client);
    case "spaces/list":
      return navigation(client);
    case "bots/list":
      return bots(client);
    case "groups/list":
    case "botSections/list":
      return [];
    default:
      throw new FtbotUnavailable(procedure);
  }
}
