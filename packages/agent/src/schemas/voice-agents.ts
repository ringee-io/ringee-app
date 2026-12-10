import { z } from "zod";
import { phoneNumber, uuid } from "./common.js";

export const ListAiVoiceAgentsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
});

export const StartAiVoiceAgentCallSchema = z.object({
  idempotencyKey: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[A-Za-z0-9._:@/+=~-]+$/)
    .optional(),
  agentId: uuid,
  to: phoneNumber,
  fromNumberId: uuid.optional(),
  /**
   * The agent type decides which names are accepted; list_ai_voice_agents
   * reports them. Unknown names are rejected server-side rather than silently
   * dropped, so a typo surfaces instead of leaving a hole in what is said.
   */
  variables: z.record(z.string(), z.string()).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const GetAiVoiceAgentCallSchema = z.object({
  callId: uuid,
});

export const CancelAiVoiceAgentCallSchema = z.object({
  callId: uuid,
  confirm: z.literal(true),
});

export type CancelAiVoiceAgentCallInput = z.infer<
  typeof CancelAiVoiceAgentCallSchema
>;

export type ListAiVoiceAgentsInput = z.infer<typeof ListAiVoiceAgentsSchema>;
export type StartAiVoiceAgentCallInput = z.infer<
  typeof StartAiVoiceAgentCallSchema
>;
export type GetAiVoiceAgentCallInput = z.infer<
  typeof GetAiVoiceAgentCallSchema
>;

export const CreateLeadQualificationAgentSchema = z.object({
  name: z.string().trim().min(1).max(60),
  templateId: z
    .enum(["bant", "basic", "b2b", "real_estate", "agency", "saas", "custom"])
    .optional(),
  companyName: z.string().max(120).optional(),
  companyDescription: z.string().max(4000).optional(),
  voiceId: z.string().max(200).optional(),
  qualificationConfig: z.record(z.string(), z.unknown()).optional(),
});
export const UpdateLeadQualificationAgentSchema = z.object({
  agentId: uuid,
  qualificationConfig: z.record(z.string(), z.unknown()),
});
export const ListLeadQualificationsSchema = z.object({
  agentId: uuid.optional(),
  classification: z.string().max(80).optional(),
  status: z
    .enum(["completed", "incomplete", "disqualified", "in_progress"])
    .optional(),
  minScore: z.number().int().min(0).max(100).optional(),
  maxScore: z.number().int().min(0).max(100).optional(),
  page: z.number().int().min(1).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type CreateLeadQualificationAgentInput = z.infer<
  typeof CreateLeadQualificationAgentSchema
>;
export type UpdateLeadQualificationAgentInput = z.infer<
  typeof UpdateLeadQualificationAgentSchema
>;
export type ListLeadQualificationsInput = z.infer<
  typeof ListLeadQualificationsSchema
>;
