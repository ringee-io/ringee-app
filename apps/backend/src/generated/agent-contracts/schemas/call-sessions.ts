// GENERATED FILE — do not edit.
// Source: packages/agent/src/schemas/call-sessions.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { z } from "zod";
import { limitField, boundedPageField } from "./common";

export const ListCallSessionsShape = {
  status: z
    .enum([
      "draft",
      "ready",
      "active",
      "paused",
      "completed",
      "expired",
      "revoked",
    ])
    .optional(),
  page: boundedPageField,
  limit: limitField,
};

/**
 * Call session (magic-link dialing) tool inputs.
 *
 * Each `…Shape` is the input the MCP server registers for one tool (DP-203):
 * the backend compiles a generated copy of this file, so the JSON Schema MCP
 * clients receive comes from here. The CLI and the ChatGPT app validate with
 * the `…Schema` object built from the same shape. Changing a shape changes the
 * published MCP contract: add, never rename or tighten
 * (docs/developer-platform/COMPATIBILITY.md).
 */

/** One entry of a session queue: an existing contact, or a number to dial. */
export const CallSessionContactSchema = z.object({
  contactId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "Existing Ringee contact UUID. If provided, name/phone are looked up server-side.",
    ),
  phoneNumber: z
    .string()
    .min(3)
    .max(20)
    .optional()
    .describe(
      "Destination phone number, E.164 (e.g. +14155552671). Required when contactId is absent.",
    ),
  name: z
    .string()
    .max(200)
    .optional()
    .describe("Display name shown in the dialer UI."),
  company: z
    .string()
    .max(200)
    .optional()
    .describe("Company shown in the dialer UI."),
  jobTitle: z.string().max(100).optional(),
  state: z.string().max(100).optional(),
  website: z.string().max(255).optional(),
  revenue: z.string().max(100).optional(),
  companySize: z.string().max(100).optional(),
});

export const CreateCallSessionShape = {
  title: z
    .string()
    .max(200)
    .optional()
    .describe(
      "Human-readable title for the session (visible to the magic-link recipient).",
    ),
  campaignId: z
    .string()
    .uuid()
    .optional()
    .describe("Optional campaign UUID to attribute the session against."),
  contacts: z
    .array(CallSessionContactSchema)
    .min(1)
    .max(500)
    .describe("Ordered queue of contacts/numbers to dial."),
  expiresInMinutes: z
    .number()
    .int()
    .min(1)
    .max(60 * 24 * 30)
    .optional()
    .describe("How long the magic link stays valid. Default 60 minutes."),
  maxCalls: z
    .number()
    .int()
    .min(1)
    .max(500)
    .optional()
    .describe(
      "Optional cap on the number of calls placed before the session auto-completes.",
    ),
  metadata: z
    .record(z.string(), z.any())
    .optional()
    .describe(
      "Free-form JSON metadata persisted with the session (not exposed to the magic-link UI).",
    ),
};

export const UpdateCallSessionShape = {
  callSessionId: z
    .string()
    .uuid()
    .describe("UUID of the call session to update."),
  title: z.string().max(200).optional(),
  campaignId: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .describe("Pass null to detach the session from its current campaign."),
  expiresInMinutes: z
    .number()
    .int()
    .min(1)
    .max(60 * 24 * 30)
    .optional(),
  metadata: z.record(z.string(), z.any()).optional(),
  contacts: z
    .array(CallSessionContactSchema)
    .min(1)
    .max(500)
    .optional()
    .describe(
      "Replace the queue. Only allowed before the session has started any calls.",
    ),
};

export const GetCallSessionShape = {
  callSessionId: z
    .string()
    .uuid()
    .describe("UUID of the call session to fetch."),
};

export const DeleteCallSessionShape = {
  callSessionId: z
    .string()
    .uuid()
    .describe("UUID of the call session to revoke."),
};

export const CreateCallSessionSchema = z.object(CreateCallSessionShape);
export const UpdateCallSessionSchema = z.object(UpdateCallSessionShape);
export const GetCallSessionSchema = z.object(GetCallSessionShape);
/** Revoke (not hard delete): history is kept, magic link stops working. */
export const DeleteCallSessionSchema = z.object(DeleteCallSessionShape);

export type CallSessionContactInput = z.infer<typeof CallSessionContactSchema>;
export type CreateCallSessionInput = z.infer<typeof CreateCallSessionSchema>;
export type UpdateCallSessionInput = z.infer<typeof UpdateCallSessionSchema>;
export type GetCallSessionInput = z.infer<typeof GetCallSessionSchema>;
export type DeleteCallSessionInput = z.infer<typeof DeleteCallSessionSchema>;

export const ListCallSessionsSchema = z.object(ListCallSessionsShape);
