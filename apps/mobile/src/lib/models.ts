// The computer's AI engines as the phone offers them: a chat runs on the computer, with the computer's sign-ins and
// keys, and the phone only chooses which of its models. Plain functions, so they are tested in Node.
import type { InstancesResponse, WireInstance, WireModelOption } from "../../../../packages/phone-protocol/src/responses.ts";
import type { ModelSelection, WireBot } from "../../../../packages/phone-protocol/src/wire.ts";

export type { InstancesResponse, ModelSelection, WireInstance, WireModelOption };

/** One engine the computer can run a chat on now, with the models it offers. */
export interface EngineChoice {
  instanceId: string;
  name: string;
  /** What the engine's own sign-in or key pays with, when the computer says. */
  access?: WireInstance["access"];
  models: WireModelOption[];
}

/** The engines a chat can move to: available, signed in, with at least one model. */
export function engineChoices(instances: readonly WireInstance[]): EngineChoice[] {
  return instances
    .filter((instance) => instance.snapshot.state === "available" && instance.snapshot.authenticated !== false && instance.models.options.length > 0)
    .map((instance) => ({
      instanceId: instance.instanceId,
      name: instance.displayName || instance.driverKind,
      ...(instance.access ? { access: instance.access } : {}),
      models: instance.models.options,
    }));
}

/** The model a conversation runs on: its own when a person picked one in it, else its bot's. */
export function threadModel(bot: WireBot, threadId: string | undefined): ModelSelection {
  return bot.tasks?.find((task) => task.threadId === threadId)?.modelSelection ?? bot.modelSelection;
}

/** "Claude · Sonnet 4.5"; the bare model id when the computer's list does not have it. */
export function modelLabel(instances: readonly WireInstance[] | null, selection: ModelSelection): string {
  const instance = instances?.find((item) => item.instanceId === selection.instanceId);
  const model = instance?.models.options.find((option) => option.id === selection.model);
  if (!instance) return selection.model;
  return `${instance.displayName || instance.driverKind} · ${model?.label ?? selection.model}`;
}

export const sameModel = (a: ModelSelection, b: ModelSelection): boolean => a.instanceId === b.instanceId && a.model === b.model;

/** The selection for `model` on `instance`, keeping the current effort only where the new model takes it. */
export function choose(instance: WireInstance, model: WireModelOption, current: ModelSelection): ModelSelection {
  const efforts = model.effortLevels ?? instance.capabilities?.effortLevels;
  const keepEffort = current.effort !== undefined && efforts?.includes(current.effort) === true;
  return { instanceId: instance.instanceId, model: model.id, ...(keepEffort ? { effort: current.effort } : {}) };
}

/** PATCH the conversation's model, as the desktop's picker does. `forBot` also makes it the bot's model, which its other
 * conversations without a model of their own follow; the computer allows that only to a device paired as an owner. */
export function modelChangeRequest(botId: string, threadId: string, selection: ModelSelection, forBot: boolean) {
  return {
    method: "PATCH" as const,
    path: `/api/bots/${encodeURIComponent(botId)}/tasks/${encodeURIComponent(threadId)}`,
    json: { modelSelection: selection, ...(forBot ? { updateBotDefault: true } : {}) },
  };
}
