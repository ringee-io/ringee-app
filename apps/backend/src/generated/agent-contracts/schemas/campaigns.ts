// GENERATED FILE — do not edit.
// Source: packages/agent/src/schemas/campaigns.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { z } from "zod";
import {
  CAMPAIGN_LEAD_STATUS_VALUES,
  CAMPAIGN_STATUS_VALUES,
  limitField,
  pageField,
  phoneNumber,
} from "./common";

/**
 * Campaign tool inputs (organization workspaces only).
 *
 * Each `…Shape` is the input the MCP server registers for one tool (DP-203):
 * the backend compiles a generated copy of this file, so the JSON Schema MCP
 * clients receive comes from here. The CLI and the ChatGPT app validate with
 * the `…Schema` object built from the same shape. Changing a shape changes the
 * published MCP contract: add, never rename or tighten
 * (docs/developer-platform/COMPATIBILITY.md).
 */

export const ListCampaignsShape = {
  search: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Free-text filter over campaign name and description."),
  status: z
    .enum(CAMPAIGN_STATUS_VALUES)
    .optional()
    .describe("Only campaigns in this lifecycle state."),
  page: pageField,
  limit: limitField,
};

export const GetCampaignShape = {
  campaignId: z
    .string()
    .uuid()
    .describe("UUID of the campaign. Resolve it with list_campaigns first."),
};

export const UpdateCampaignStatusShape = {
  campaignId: z.string().uuid(),
  status: z
    .enum(CAMPAIGN_STATUS_VALUES)
    .describe(
      "New lifecycle state. Only these transitions are allowed: draft→active, " +
        "active→paused|completed, paused→active|completed. Activating requires " +
        "at least one lead, one disposition and a usable outbound number.",
    ),
};

export const ListCampaignLeadsShape = {
  campaignId: z.string().uuid(),
  status: z
    .enum(CAMPAIGN_LEAD_STATUS_VALUES)
    .optional()
    .describe(
      'Filter by lead status. "called" (any attempt, still alive) and "dead" ' +
        "are aggregate aliases; the rest are real CampaignLeadStatus values.",
    ),
  page: pageField,
  limit: limitField,
};

/** One lead of add_campaign_leads. */
export const CampaignLeadInputSchema = z.object({
  name: z.string().min(1).max(100),
  phone: phoneNumber.describe("E.164 phone number."),
  email: z.string().email().max(255).optional(),
  company: z.string().max(100).optional(),
  jobTitle: z.string().max(100).optional(),
  state: z.string().max(100).optional(),
  website: z.string().max(255).optional(),
  revenue: z.string().max(100).optional(),
  companySize: z.string().max(100).optional(),
});

export const AddCampaignLeadsShape = {
  campaignId: z.string().uuid(),
  leads: z
    .array(CampaignLeadInputSchema)
    .min(1)
    .max(200)
    .describe(
      "Leads to add. A Contact is created (or reused by phone number) for each " +
        "one, then attached to the campaign. Duplicates within the campaign are " +
        "skipped, never duplicated.",
    ),
};

export const DeleteCampaignLeadShape = {
  campaignId: z.string().uuid(),
  leadId: z
    .string()
    .uuid()
    .describe(
      "UUID of the CampaignLead row (NOT the contact id). Get it from " +
        "list_campaign_leads.",
    ),
  confirm: z
    .boolean()
    .describe(
      "Must be the literal boolean true. Removing a lead also deletes its call " +
        "attempts and callbacks for this campaign. The Contact itself is kept.",
    ),
};

export const GetCampaignAnalyticsShape = {
  campaignId: z.string().uuid(),
  startDate: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe("Start of the window (ISO-8601). Pair it with endDate."),
  endDate: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe("End of the window (ISO-8601). Pair it with startDate."),
  includeAgents: z
    .boolean()
    .optional()
    .describe("Include the per-agent performance breakdown. Default true."),
  includeHourly: z
    .boolean()
    .optional()
    .describe("Include the hourly call-volume histogram. Default false."),
};

export const ListCampaignsSchema = z.object(ListCampaignsShape);
export const GetCampaignSchema = z.object(GetCampaignShape);
export const UpdateCampaignStatusSchema = z.object(UpdateCampaignStatusShape);
export const ListCampaignLeadsSchema = z.object(ListCampaignLeadsShape);
export const AddCampaignLeadsSchema = z.object(AddCampaignLeadsShape);
export const DeleteCampaignLeadSchema = z.object(DeleteCampaignLeadShape);
export const GetCampaignAnalyticsSchema = z.object(GetCampaignAnalyticsShape);

export type ListCampaignsInput = z.infer<typeof ListCampaignsSchema>;
export type GetCampaignInput = z.infer<typeof GetCampaignSchema>;
export type UpdateCampaignStatusInput = z.infer<
  typeof UpdateCampaignStatusSchema
>;
export type ListCampaignLeadsInput = z.infer<typeof ListCampaignLeadsSchema>;
export type CampaignLeadInput = z.infer<typeof CampaignLeadInputSchema>;
export type AddCampaignLeadsInput = z.infer<typeof AddCampaignLeadsSchema>;
export type DeleteCampaignLeadInput = z.infer<typeof DeleteCampaignLeadSchema>;
export type GetCampaignAnalyticsInput = z.infer<
  typeof GetCampaignAnalyticsSchema
>;
