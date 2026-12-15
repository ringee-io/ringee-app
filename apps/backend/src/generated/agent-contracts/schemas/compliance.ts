// GENERATED FILE — do not edit.
// Source: packages/agent/src/schemas/compliance.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { z } from "zod";
import { limitField, pageField, phoneNumber } from "./common";

/**
 * Do-not-call (DNC) tool inputs.
 *
 * Each `…Shape` is the input the MCP server registers for one tool (DP-203):
 * the backend compiles a generated copy of this file, so the JSON Schema MCP
 * clients receive comes from here. The CLI and the ChatGPT app validate with
 * the `…Schema` object built from the same shape. Changing a shape changes the
 * published MCP contract: add, never rename or tighten
 * (docs/developer-platform/COMPATIBILITY.md).
 */

export const ListDncShape = {
  search: z
    .string()
    .min(1)
    .max(50)
    .optional()
    .describe("Filter by phone-number fragment."),
  page: pageField,
  limit: limitField,
};

export const AddToDncShape = {
  phoneNumbers: z
    .array(phoneNumber)
    .min(1)
    .max(500)
    .describe(
      "Phone numbers to suppress, E.164. Every future dial to these numbers is " +
        "blocked for this workspace.",
    ),
  reason: z
    .string()
    .max(500)
    .optional()
    .describe("Why they were suppressed (e.g. 'requested removal')."),
};

export const CheckDncShape = { phoneNumber };

export const RemoveFromDncShape = {
  phoneNumber: phoneNumber.describe(
    "The suppressed number to release, E.164. Use list_dnc to confirm it first.",
  ),
  confirm: z
    .boolean()
    .describe(
      "Must be the literal boolean true. Releasing a number makes it callable " +
        "again — only do this when the user explicitly asked for it.",
    ),
};

export const ListDncSchema = z.object(ListDncShape);
export const AddToDncSchema = z.object(AddToDncShape);
export const RemoveFromDncSchema = z.object(RemoveFromDncShape);

export type ListDncInput = z.infer<typeof ListDncSchema>;
export type AddToDncInput = z.infer<typeof AddToDncSchema>;
export type RemoveFromDncInput = z.infer<typeof RemoveFromDncSchema>;

export const CheckDncSchema = z.object(CheckDncShape);
