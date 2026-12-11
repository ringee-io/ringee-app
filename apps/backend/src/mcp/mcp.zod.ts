import { z } from "zod";
import type * as shapes from "../generated/agent-contracts/schemas";

/**
 * The MCP tool inputs are declared once, in packages/agent/src/schemas, and
 * registered from the operation catalog with `catalogTool` (mcp.tools.ts,
 * DP-203); the backend compiles their generated copy in
 * src/generated/agent-contracts. Only the handlers' input types are left here,
 * written as they always were: every key of the shape, optional ones as
 * `T | undefined`.
 */
type ShapeInput<S extends z.ZodRawShape> = { [K in keyof S]: z.infer<S[K]> };

export type AddCampaignLeadsInput = ShapeInput<
  typeof shapes.AddCampaignLeadsShape
>;
export type AddContactNoteInput = ShapeInput<typeof shapes.AddContactNoteShape>;
export type AddToDncInput = ShapeInput<typeof shapes.AddToDncShape>;
export type CancelAiVoiceAgentCallInput = ShapeInput<
  typeof shapes.CancelAiVoiceAgentCallShape
>;
export type CreateCallbackInput = ShapeInput<typeof shapes.CreateCallbackShape>;
export type CreateCallSessionInput = ShapeInput<
  typeof shapes.CreateCallSessionShape
>;
export type CreateContactInput = ShapeInput<typeof shapes.CreateContactShape>;
export type CreateLeadQualificationAgentInput = z.infer<
  z.ZodObject<typeof shapes.CreateLeadQualificationAgentShape>
>;
export type DeleteCallSessionInput = ShapeInput<
  typeof shapes.DeleteCallSessionShape
>;
export type DeleteCampaignLeadInput = ShapeInput<
  typeof shapes.DeleteCampaignLeadShape
>;
export type DeleteContactInput = ShapeInput<typeof shapes.DeleteContactShape>;
export type FindContactsByOutcomeInput = ShapeInput<
  typeof shapes.FindContactsByOutcomeShape
>;
export type GetAiPipelineResultsInput = ShapeInput<
  typeof shapes.GetAiPipelineResultsShape
>;
export type GetAiVoiceAgentCallInput = ShapeInput<
  typeof shapes.GetAiVoiceAgentCallShape
>;
export type GetCallAnalyticsInput = ShapeInput<
  typeof shapes.GetCallAnalyticsShape
>;
export type GetCallSessionInput = ShapeInput<typeof shapes.GetCallSessionShape>;
export type GetCampaignInput = ShapeInput<typeof shapes.GetCampaignShape>;
export type GetCampaignAnalyticsInput = ShapeInput<
  typeof shapes.GetCampaignAnalyticsShape
>;
export type GetContactInput = ShapeInput<typeof shapes.GetContactShape>;
export type GetDayActivityInput = ShapeInput<typeof shapes.GetDayActivityShape>;
export type ImportLeadsInput = ShapeInput<typeof shapes.ImportLeadsShape>;
export type ListAiPipelinesInput = Record<string, never>;
export type ListAiVoiceAgentsInput = ShapeInput<
  typeof shapes.ListAiVoiceAgentsShape
>;
export type ListCallbacksInput = ShapeInput<typeof shapes.ListCallbacksShape>;
export type ListCallsInput = ShapeInput<typeof shapes.ListCallsShape>;
export type ListCampaignLeadsInput = ShapeInput<
  typeof shapes.ListCampaignLeadsShape
>;
export type ListCampaignsInput = ShapeInput<typeof shapes.ListCampaignsShape>;
export type ListDncInput = ShapeInput<typeof shapes.ListDncShape>;
export type ListLeadQualificationsInput = z.infer<
  z.ZodObject<typeof shapes.ListLeadQualificationsShape>
>;
export type ListWorkspacesInput = Record<string, never>;
export type LogCallOutcomeInput = ShapeInput<typeof shapes.LogCallOutcomeShape>;
export type RemoveFromDncInput = ShapeInput<typeof shapes.RemoveFromDncShape>;
export type RevealLeadInput = ShapeInput<typeof shapes.RevealLeadShape>;
export type ScheduleMeetingInput = ShapeInput<
  typeof shapes.ScheduleMeetingShape
>;
export type SearchContactsInput = ShapeInput<typeof shapes.SearchContactsShape>;
export type SearchLeadsInput = ShapeInput<typeof shapes.SearchLeadsShape>;
export type StartAiVoiceAgentCallInput = z.infer<
  z.ZodObject<typeof shapes.StartAiVoiceAgentCallShape>
>;
export type SwitchWorkspaceInput = ShapeInput<
  typeof shapes.SwitchWorkspaceShape
>;
export type UpdateCallSessionInput = ShapeInput<
  typeof shapes.UpdateCallSessionShape
>;
export type UpdateCampaignStatusInput = ShapeInput<
  typeof shapes.UpdateCampaignStatusShape
>;
export type UpdateContactInput = ShapeInput<typeof shapes.UpdateContactShape>;
export type UpsertContactInput = ShapeInput<typeof shapes.UpsertContactShape>;
export type UpdateLeadQualificationAgentInput = z.infer<
  z.ZodObject<typeof shapes.UpdateLeadQualificationAgentShape>
>;

// ── Retired: start_call ────────────────────────────────────────
// Not registered and not in the catalog: the dialer-link operation on MCP and
// the CLI waits for decision D-10 (PARITY-MATRIX.md, CL-6). Kept for the
// commented-out handler in mcp.func.ts.

export const StartCallSchema = {
  contactId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "UUID of the contact to dial. Either contactId or phoneNumber is required.",
    ),
  phoneNumber: z
    .string()
    .min(3)
    .max(20)
    .optional()
    .describe(
      "Destination phone number in E.164 format (e.g. +14155552671). " +
        "Used when the destination is not yet a saved contact.",
    ),
  note: z
    .string()
    .max(500)
    .optional()
    .describe(
      "Optional context about why the call is being placed — surfaced as a notification on the user's device.",
    ),
};

export type StartCallInput = ShapeInput<typeof StartCallSchema>;
