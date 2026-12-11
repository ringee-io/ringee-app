// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/contacts.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import {
  CreateContactShape,
  DeleteContactShape,
  FindContactsByOutcomeShape,
  GetContactShape,
  SearchContactsShape,
  UpdateContactShape,
} from "../schemas/index";
import { defineOperation } from "./types";

/** Contacts, notes, tags and contact lists. */

export const searchContacts = defineOperation({
  id: "contacts.search",
  matrixId: "CT-1",
  resource: "Contacts",
  name: "Search / list",
  title: "Search contacts",
  summary:
    'Find existing contacts by name, phone, email or company. Use "*" to list all.',
  service: "ContactService.listContacts",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  ui: { component: "ContactListCard" },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/contacts" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "search_contacts",
        title: "Search contacts",
        description:
          "Search the user's (or organization's) Ringee contact directory by " +
          "name, phone, email, company, job title, state, website, revenue, " +
          'or company size. Pass query "*" to list ALL contacts (paginated). ' +
          "Returns a paginated list of matching contacts with their id, " +
          "name, phone, email and lastCallAt. Use this to resolve a " +
          "contactId before calling start_call, create_callback, or " +
          "schedule_meeting.",
        input: SearchContactsShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["contacts search"],
      example: "ringee contacts search <query>",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: false,
    sensitive: false,
    action: "Shared projection; document defaults (20/100 vs 10/50) (P3 pilot)",
  },
});

export const getContactActivity = defineOperation({
  id: "contacts.get",
  matrixId: "CT-2",
  resource: "Contacts",
  name: "Get one",
  title: "Get contact",
  summary: "Full record for one contact, including recent activity.",
  service: "ContactService.getContactActivities",
  serviceNote: "getContactById (REST) vs getContactActivities (MCP)",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  ui: { component: "ContactCard" },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/contacts/:contactId" }],
    },
    mcp: {
      status: "available",
      consistent: false,
      gap: "Returns the contact with recent activity; REST returns the flat contact (AUDIT B-03)",
      tool: {
        name: "get_contact",
        title: "Get contact",
        description:
          "Fetch the full record for a single contact, including recent " +
          "calls, notes, meetings and tags. Call this when the user asks for " +
          "details or when you need history before placing a follow-up call.",
        input: GetContactShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: false,
      gap: "Follows get_contact: the contact with recent activity",
      commands: ["contacts get"],
      example: "ringee contacts get <contactId>",
    },
  },
  parity: {
    status: "Inconsistent",
    oneImplementation: false,
    sensitive: false,
    action:
      "Declare `contacts.get` and `contacts.getActivity` separately; keep both shapes (P3)",
  },
});

export const findContactsByOutcome = defineOperation({
  id: "contacts.byOutcome",
  matrixId: "CT-7",
  resource: "Contacts",
  name: "Find by call outcome",
  title: "Contacts by outcome",
  summary:
    "Find who converted/engaged by call outcome (sale, interested, …) to learn the ICP.",
  service: "ContactService.findContactsByCallOutcome",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  ui: { component: "OutcomeContactsCard" },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Read semantics for members, aligned in Phase 1 (DP-101), then exposure to integrations",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "find_contacts_by_outcome",
        title: "Find contacts by outcome",
        description:
          "Find the contacts whose calls reached a given set of outcomes — " +
          "e.g. who converted (sale), showed interest, or booked a meeting. " +
          "Use this to learn the real ICP from who already bought or " +
          "engaged. match='any' (default) matches a contact with ANY call in " +
          "those outcomes; match='last' considers only the most recent call. " +
          "Contacts flagged doNotCall/unsubscribed are excluded unless " +
          "includeUnreachable=true. Read-only, spends no credits. Returns " +
          "ICP-relevant fields (company, jobTitle, seniority, department, " +
          "country, score, lifecycleStage) plus lastOutcome and lastCallAt.",
        input: FindContactsByOutcomeShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["contacts by-outcome"],
      example: "ringee contacts by-outcome sale interested --match last",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: false,
    sensitive: true,
    action: "Member call scope aligned (DP-101); Public waits for D-10 (P4-C)",
  },
});

export const createContact = defineOperation({
  id: "contacts.create",
  matrixId: "CT-3",
  resource: "Contacts",
  name: "Create",
  title: "Create contact",
  summary: "Add a new contact (phone must be unique, E.164).",
  service: "ContactService.createContact",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  ui: { component: "ContactCard" },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "POST", path: "/v1/contacts" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "create_contact",
        title: "Create contact",
        description:
          "Create a new contact in the user's (or organization's) Ringee " +
          "directory. phoneNumber must be unique within the scope — the tool " +
          "fails fast if a contact with the same number already exists. " +
          "Returns the new contact id and a compact representation.",
        input: CreateContactShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["contacts create"],
      example: 'ringee contacts create --phone +14155552671 --name "Jane Doe"',
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None (source attribution differs by design)",
  },
});

export const updateContact = defineOperation({
  id: "contacts.update",
  matrixId: "CT-5",
  resource: "Contacts",
  name: "Update",
  title: "Update contact",
  summary: "Patch fields on an existing contact you own.",
  service: "ContactService.updateContact",
  serviceNote: "ContactService.updateContact (+ adapter re-check)",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "natural",
    billing: "none",
  },
  ui: { component: "ContactCard" },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "PATCH", path: "/v1/contacts/:contactId" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "update_contact",
        title: "Update contact",
        description:
          "Patch fields on an existing contact. Only provided fields are " +
          "changed. Verifies the contact belongs to the current " +
          "user/organization before writing. Pass tagIds to REPLACE the " +
          "contact's tag set (omit to leave tags untouched).",
        input: UpdateContactShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["contacts update"],
      example: "ringee contacts update <contactId> --email jane@acme.com",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: false,
    sensitive: false,
    action: "Drop duplicated adapter ownership check (P3)",
  },
});

export const deleteContact = defineOperation({
  id: "contacts.delete",
  matrixId: "CT-6",
  resource: "Contacts",
  name: "Delete (double-confirmed)",
  title: "Delete contact",
  summary: "Soft-delete a contact. Double-confirmation required.",
  service: "ContactService.deleteContact",
  serviceNote: "deleteConfirmed (REST) vs adapter check + deleteContact (MCP)",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "destructive",
    confirmation: "double",
    idempotency: "natural",
    billing: "none",
  },
  ui: { component: "ContactCard" },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "DELETE", path: "/v1/contacts/:contactId" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "delete_contact",
        title: "Delete contact",
        description:
          "Soft-delete a contact (sets deletedAt). DESTRUCTIVE — requires " +
          "strict double-confirmation: (1) confirm must be the literal " +
          "boolean true, and (2) confirmPhoneNumber must exactly match the " +
          "contact's stored phoneNumber in E.164. Always fetch the contact " +
          "with get_contact first and read the phoneNumber back to the human " +
          "user for explicit approval before calling this tool. Never " +
          "auto-confirm without a clear human ask.",
        input: DeleteContactShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["contacts delete"],
      example:
        "ringee contacts delete <contactId> --confirm-phone +14155552671 --yes",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: false,
    sensitive: true,
    action: "MCP calls `ContactService.deleteConfirmed` (P3)",
  },
});

export const upsertContact = defineOperation({
  id: "contacts.upsert",
  matrixId: "CT-4",
  resource: "Contacts",
  name: "Create or update by phone",
  title: "Create or update contact",
  summary: "Create a contact, or update the one with the same phone number.",
  service: "ContactService.upsertContact",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "natural",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "PUT", path: "/v1/contacts" }],
    },
    mcp: { status: "missing", plan: "P3 (Contacts pilot)" },
    cli: { status: "missing", plan: "P3 (Contacts pilot)" },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Add `upsert_contact` + `contacts upsert` (P3 pilot)",
  },
});

export const addContactNote = defineOperation({
  id: "contacts.addNote",
  matrixId: "CT-8",
  resource: "Contacts",
  name: "Add note",
  title: "Add note",
  summary: "Attach a note to a contact.",
  service: "ContactService.addNoteToContact",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  emits: ["note.created"],
  interfaces: {
    public: { status: "missing", plan: "P3 (Contacts pilot)" },
    mcp: { status: "missing", plan: "P3 (Contacts pilot)" },
    cli: { status: "missing", plan: "P3 (Contacts pilot)" },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Add to all three; emits `note.created` (P4-B)",
  },
});

export const listTags = defineOperation({
  id: "tags.list",
  matrixId: "CT-9",
  resource: "Tags",
  name: "List tags",
  title: "List tags",
  summary:
    "The workspace's tags, so tag ids can be discovered before they are sent.",
  service: "TagService.listTags",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: { status: "missing", plan: "P4-A" },
    mcp: { status: "missing", plan: "P4-A" },
    cli: { status: "missing", plan: "P4-A" },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action:
      "Add read op: `tagIds` are accepted today but cannot be discovered (P4-A)",
  },
});

export const manageTags = defineOperation({
  id: "tags.manage",
  matrixId: "CT-10",
  resource: "Tags",
  name: "Create / rename / delete / assign tags",
  title: "Manage tags",
  summary: "Create, rename, delete and assign tags.",
  service: "TagService.createTag",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
    mcp: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
    cli: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Owner decision (low priority)",
  },
});

export const importContactsCsv = defineOperation({
  id: "contacts.importCsv",
  matrixId: "CT-11",
  resource: "Contacts",
  name: "CSV import",
  title: "Import contacts from CSV",
  summary: "Upload a CSV file of contacts.",
  service: "ContactService.importContacts",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "natural",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "excluded",
      reason:
        "File upload flows stay in the dashboard; the CLI parses campaign CSVs locally and sends rows",
    },
    mcp: {
      status: "excluded",
      reason:
        "File upload flows stay in the dashboard; the CLI parses campaign CSVs locally and sends rows",
    },
    cli: {
      status: "excluded",
      reason:
        "File upload flows stay in the dashboard; the CLI parses campaign CSVs locally and sends rows",
    },
  },
  parity: {
    status: "Intentionally excluded",
    oneImplementation: true,
    sensitive: false,
    action: "None (campaign CSV import exists client-side in CLI)",
  },
});

export const readContactLists = defineOperation({
  id: "lists.read",
  matrixId: "LS-1",
  resource: "Contact lists",
  name: "List / get / entries",
  title: "Contact lists",
  summary: "List contact lists, one list and its entries.",
  service: "ContactListService.list",
  serviceNote: "LIST-001..006; ContactListService.get reads one list",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: { status: "missing", plan: "P4-A" },
    mcp: { status: "missing", plan: "P4-A" },
    cli: { status: "missing", plan: "P4-A" },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Add reads to all three (P4-A)",
  },
});

export const manageContactLists = defineOperation({
  id: "lists.manage",
  matrixId: "LS-2",
  resource: "Contact lists",
  name: "Create list / add / remove entries",
  title: "Manage contact lists",
  summary: "Create lists and add or remove entries.",
  service: "ContactListService.create",
  serviceNote: "LIST-002: the admin rule stays in the service",
  policy: {
    workspace: "any",
    authority: "admin",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
    mcp: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
    cli: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Owner decision (LIST-002 admin rule must stay in service)",
  },
});
