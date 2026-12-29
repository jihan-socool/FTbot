// message_decision: how the main bot records what it decided about a message from outside. Shown only in the
// conversations such a message opened; the internal route (server/inbound/routes.ts) refuses every other turn regardless.
import { INBOUND_SENTIMENTS, INBOUND_TOPICS } from "../../shared/inbound-events.ts";
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const INBOUND_TOOL_NAME = "message_decision";

export async function callInboundTool(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const { ok, body } = await context.client.apiResponse("/api/internal/inbound/decision", { method: "POST", body: JSON.stringify(args ?? {}) });
  return ok ? { text: String(body.text ?? "Recorded.") } : { text: String(body.error ?? "That could not be recorded. Try again shortly."), isError: true };
}

export const INBOUND_TOOL_DEFINITION = {
  name: INBOUND_TOOL_NAME,
  description: "Record what you decided about the messages this conversation was opened for. Sends nothing.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: { type: "string", enum: ["review", "archive"], description: "review: a person should look; archive: needs nothing." },
      summary: { type: "string", description: "One line for the person: who wants what." },
      topic: { type: "string", enum: [...INBOUND_TOPICS] },
      sentiment: { type: "string", enum: [...INBOUND_SENTIMENTS] },
      draft: { type: "string", description: "The reply to review, when an answer is due." },
    },
    required: ["action", "summary", "topic", "sentiment"],
  },
};
