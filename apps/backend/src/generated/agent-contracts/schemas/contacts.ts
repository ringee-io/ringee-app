// GENERATED FILE — do not edit.
// Source: packages/agent/src/schemas/contacts.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { z } from "zod";
import {
  CALL_OUTCOME_VALUES,
  limitField,
  boundedPageField,
  phoneNumber,
} from "./common";

export const ListContactListsShape = {
  search: z.string().trim().max(100).optional(),
  page: boundedPageField,
  limit: limitField,
};

export const ContactListIdShape = { listId: z.uuid() };

export const ListContactListEntriesShape = {
  ...ContactListIdShape,
  ...ListContactListsShape,
};

/**
 * Contact tool inputs: search, get, find by outcome, create, update, delete.
 *
 * Each `…Shape` is the input the MCP server registers for one tool (DP-203):
 * the backend compiles a generated copy of this file, so the JSON Schema MCP
 * clients receive comes from here. The CLI and the ChatGPT app validate with
 * the `…Schema` object built from the same shape. Changing a shape changes the
 * published MCP contract: add, never rename or tighten
 * (docs/developer-platform/COMPATIBILITY.md).
 */

export const SearchContactsShape = {
  query: z
    .string()
    .min(1)
    .max(200)
    .describe(
      "Free-text search across contact name, phone number, email, and company. " +
        "Use to find existing contacts before placing a call or scheduling a meeting.",
    ),
  page: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("1-based page number. Defaults to 1."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe("Page size. Defaults to 10, max 50."),
};

export const GetContactShape = {
  contactId: z
    .string()
    .uuid()
    .describe(
      "UUID of the contact. Use search_contacts first if you only have a phone/name.",
    ),
};

export const FindContactsByOutcomeShape = {
  outcomes: z
    .array(z.enum(CALL_OUTCOME_VALUES))
    .min(1)
    .max(CALL_OUTCOME_VALUES.length)
    .describe(
      "Call outcomes that mark conversion or engagement, e.g. " +
        '["sale","interested","meeting_booked"]. A contact matches when one of ' +
        "its calls reached any of these outcomes. Use this to learn the real ICP " +
        "from who already bought or engaged.",
    ),
  match: z
    .enum(["any", "last"])
    .optional()
    .describe(
      '"any" (default): the contact had ANY call with one of these outcomes. ' +
        '"last": only the contact\'s most recent call is considered.',
    ),
  includeUnreachable: z
    .boolean()
    .optional()
    .describe(
      "By default contacts flagged doNotCall or unsubscribed are excluded. " +
        "Set true to include them.",
    ),
  page: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("1-based page number. Defaults to 1."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe("Page size. Defaults to 10, max 50."),
};

export const CreateContactShape = {
  phoneNumber: phoneNumber.describe(
    "Destination phone number in E.164 format (e.g. +14155552671). Must be unique within the user/organization.",
  ),
  name: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe("Display name. If omitted, firstName/lastName are used."),
  firstName: z.string().max(50).optional().describe("Given name."),
  lastName: z.string().max(50).optional().describe("Family name."),
  email: z.string().email().max(100).optional().describe("Primary email."),
  jobTitle: z.string().max(100).optional().describe("Role at the company."),
  state: z.string().max(100).optional().describe("State or region."),
  website: z.string().max(255).optional().describe("Company website."),
  revenue: z.string().max(100).optional().describe("Company revenue or range."),
  companySize: z
    .string()
    .max(100)
    .optional()
    .describe("Company size or range."),
  organization: z
    .string()
    .max(100)
    .optional()
    .describe("Company name (stored as contact.company)."),
  source: z
    .string()
    .max(50)
    .optional()
    .describe(
      "Where this contact came from (e.g. 'mcp', 'event', 'referral'). Defaults to 'mcp' when omitted.",
    ),
  note: z
    .string()
    .max(2000)
    .optional()
    .describe("Optional initial note attached to the contact."),
  tagIds: z
    .array(z.string().uuid())
    .max(20)
    .optional()
    .describe("Optional tag UUIDs to attach on creation."),
};

export const UpsertContactShape = {
  ...CreateContactShape,
  phoneNumber: phoneNumber.describe(
    "E.164 phone number, the key used to find or create this workspace's contact.",
  ),
  name: z.string().max(100).optional().describe("Display name."),
  email: CreateContactShape.email
    .unwrap()
    .or(
      z
        .string()
        .max(100)
        .regex(/^\s*$/)
        .transform(() => undefined),
    )
    .optional()
    .describe("Primary email. Blank text leaves the email unchanged."),
  note: CreateContactShape.note.describe(
    "Initial note saved only when the contact is created.",
  ),
  tagIds: CreateContactShape.tagIds.describe(
    "Replace the contact's tags with these workspace tag UUIDs. Omit to keep existing tags.",
  ),
};

export const AddContactNoteShape = {
  contactId: GetContactShape.contactId,
  content: z
    .string()
    .max(2000)
    .regex(/\S/, "Content must contain non-whitespace text")
    .describe("Note text to append to the contact."),
};

export const UpdateContactShape = {
  contactId: z
    .string()
    .uuid()
    .describe(
      "UUID of the contact to update. Must belong to the current user/organization.",
    ),
  phoneNumber: phoneNumber
    .optional()
    .describe(
      "New phone number, E.164. Must remain unique within the user/organization.",
    ),
  name: z.string().min(1).max(100).optional(),
  firstName: z.string().max(50).optional(),
  lastName: z.string().max(50).optional(),
  email: z.string().email().max(100).optional(),
  jobTitle: z.string().max(100).optional(),
  state: z.string().max(100).optional(),
  website: z.string().max(255).optional(),
  revenue: z.string().max(100).optional(),
  companySize: z.string().max(100).optional(),
  organization: z
    .string()
    .max(100)
    .optional()
    .describe("Company name (stored as contact.company)."),
  source: z.string().max(50).optional(),
  tagIds: z
    .array(z.string().uuid())
    .max(20)
    .optional()
    .describe(
      "Replace the contact's tags with this exact set (omit to leave tags unchanged).",
    ),
};

export const DeleteContactShape = {
  contactId: z
    .string()
    .uuid()
    .describe("UUID of the contact to delete (soft delete — sets deletedAt)."),
  confirm: z
    .literal(true)
    .describe(
      "Must be the literal boolean true. Forces the model to make deletion explicit; do not pass true unless the human user has unambiguously asked to delete this specific contact.",
    ),
  confirmPhoneNumber: phoneNumber.describe(
    "Must EXACTLY match the contact's stored phoneNumber (E.164). Fetch it with get_contact first — this guard prevents deleting the wrong contact.",
  ),
};

export const SearchContactsSchema = z.object(SearchContactsShape);
export const GetContactSchema = z.object(GetContactShape);
export const FindContactsByOutcomeSchema = z.object(FindContactsByOutcomeShape);
export const CreateContactSchema = z.object(CreateContactShape);
export const UpsertContactSchema = z.object(UpsertContactShape);
export const AddContactNoteSchema = z.object(AddContactNoteShape);
export const UpdateContactSchema = z.object(UpdateContactShape);
export const DeleteContactSchema = z.object(DeleteContactShape);

export type SearchContactsInput = z.infer<typeof SearchContactsSchema>;
export type GetContactInput = z.infer<typeof GetContactSchema>;
export type FindContactsByOutcomeInput = z.infer<
  typeof FindContactsByOutcomeSchema
>;
export type CreateContactInput = z.infer<typeof CreateContactSchema>;
export type UpsertContactInput = z.infer<typeof UpsertContactSchema>;
export type AddContactNoteInput = z.infer<typeof AddContactNoteSchema>;
export type UpdateContactInput = z.infer<typeof UpdateContactSchema>;
export type DeleteContactInput = z.infer<typeof DeleteContactSchema>;

export const ListContactListsSchema = z.object(ListContactListsShape);
export const ListContactListEntriesSchema = z.object(
  ListContactListEntriesShape,
);
export const ContactListIdSchema = z.object(ContactListIdShape);
