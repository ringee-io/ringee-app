// GENERATED FILE — do not edit.
// Source: packages/agent/src/schemas/voice-agents.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { z } from "zod";
import { E164_REGEX, boundedPageField } from "./common";

/**
 * AI voice agent and lead qualification tool inputs.
 *
 * Each `…Shape` is the input the MCP server registers for one tool (DP-203):
 * the backend compiles a generated copy of this file, so the JSON Schema MCP
 * clients receive comes from here. The CLI and the ChatGPT app validate with
 * the `…Schema` object built from the same shape. Changing a shape changes the
 * published MCP contract: add, never rename or tighten
 * (docs/developer-platform/COMPATIBILITY.md).
 */

export const ListAiVoiceAgentsShape = {
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("How many agents to return. Defaults to 20."),
};

export const StartAiVoiceAgentCallShape = {
  idempotencyKey: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[A-Za-z0-9._:@/+=~-]+$/)
    .optional()
    .describe(
      "Reuse this key when retrying the same call. Scoped to your user and active workspace; a new call needs a new key.",
    ),
  agentId: z
    .string()
    .uuid()
    .describe("UUID of the AI voice agent that should place the call."),
  to: z
    .string()
    .regex(E164_REGEX)
    .describe("Destination phone number in E.164 format, e.g. +13055550123."),
  fromNumberId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "UUID of the Ringee number to call from — list_ai_voice_agents returns the ones this workspace may use. Defaults to the number assigned to the agent; required when the agent has none and the workspace has more than one.",
    ),
  variables: z
    .record(z.string(), z.string())
    .optional()
    .describe(
      "Values for the agent type's own variables — list_ai_voice_agents reports which ones it accepts. Unknown names are rejected.",
    ),
  metadata: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      "Free-form values echoed back on the call result, e.g. a CRM record id.",
    ),
};

const voiceAgentPageSize = z.number().int().min(1).max(100).optional();

export const SearchAiVoiceAgentsShape = {
  page: boundedPageField,
  limit: voiceAgentPageSize,
  type: z
    .enum([
      "lead_qualification",
      "appointment_booking",
      "reminders_notifications",
      "receptionist",
    ])
    .optional(),
};

export const GetAiVoiceAgentShape = { agentId: z.uuid() };

export const ListAiVoiceAgentCallsShape = {
  ...GetAiVoiceAgentShape,
  page: boundedPageField,
  limit: voiceAgentPageSize,
};

export const GetAiVoiceAgentCallShape = {
  callId: z
    .string()
    .uuid()
    .describe("UUID returned by start_ai_voice_agent_call."),
};

export const CancelAiVoiceAgentCallShape = {
  callId: z
    .string()
    .uuid()
    .describe("UUID of the queued AI voice agent call to cancel."),
  confirm: z
    .literal(true)
    .describe(
      "Must be true: the user's explicit approval to cancel this queued call.",
    ),
};

export const CreateLeadQualificationAgentShape = {
  name: z.string().trim().min(1).max(60),
  templateId: z
    .enum(["bant", "basic", "b2b", "real_estate", "agency", "saas", "custom"])
    .optional(),
  companyName: z.string().max(120).optional(),
  companyDescription: z.string().max(4000).optional(),
  voiceId: z.string().max(200).optional(),
  qualificationConfig: z.record(z.string(), z.unknown()).optional(),
};

export const UpdateLeadQualificationAgentShape = {
  agentId: z.string().uuid(),
  qualificationConfig: z.record(z.string(), z.unknown()),
};

export const ListLeadQualificationsShape = {
  agentId: z.string().uuid().optional(),
  classification: z.string().max(80).optional(),
  status: z
    .enum(["completed", "incomplete", "disqualified", "in_progress"])
    .optional(),
  minScore: z.number().int().min(0).max(100).optional(),
  maxScore: z.number().int().min(0).max(100).optional(),
  page: z.number().int().min(1).optional(),
  limit: z.number().int().min(1).max(100).optional(),
};

export const ListAiVoiceAgentsSchema = z.object(ListAiVoiceAgentsShape);
export const StartAiVoiceAgentCallSchema = z.object(StartAiVoiceAgentCallShape);
export const GetAiVoiceAgentCallSchema = z.object(GetAiVoiceAgentCallShape);
export const CancelAiVoiceAgentCallSchema = z.object(
  CancelAiVoiceAgentCallShape,
);
export const CreateLeadQualificationAgentSchema = z.object(
  CreateLeadQualificationAgentShape,
);
export const UpdateLeadQualificationAgentSchema = z.object(
  UpdateLeadQualificationAgentShape,
);
export const ListLeadQualificationsSchema = z.object(
  ListLeadQualificationsShape,
);

export type ListAiVoiceAgentsInput = z.infer<typeof ListAiVoiceAgentsSchema>;
export type StartAiVoiceAgentCallInput = z.infer<
  typeof StartAiVoiceAgentCallSchema
>;
export type GetAiVoiceAgentCallInput = z.infer<
  typeof GetAiVoiceAgentCallSchema
>;
export type CancelAiVoiceAgentCallInput = z.infer<
  typeof CancelAiVoiceAgentCallSchema
>;
export type CreateLeadQualificationAgentInput = z.infer<
  typeof CreateLeadQualificationAgentSchema
>;
export type UpdateLeadQualificationAgentInput = z.infer<
  typeof UpdateLeadQualificationAgentSchema
>;
export type ListLeadQualificationsInput = z.infer<
  typeof ListLeadQualificationsSchema
>;

export const SearchAiVoiceAgentsSchema = z.object(SearchAiVoiceAgentsShape);
export const GetAiVoiceAgentSchema = z.object(GetAiVoiceAgentShape);
export const ListAiVoiceAgentCallsSchema = z.object(ListAiVoiceAgentCallsShape);
