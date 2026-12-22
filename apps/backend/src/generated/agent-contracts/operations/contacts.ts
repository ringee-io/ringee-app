// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/contacts.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import {
  ListContactListsShape,
  ContactListIdShape,
  ListContactListEntriesShape,
} from "../schemas/index";
import {
  AddContactNoteShape,
  CreateContactShape,
  DeleteContactShape,
  FindContactsByOutcomeShape,
  GetContactShape,
  SearchContactsShape,
  UpdateContactShape,
  UpsertContactShape,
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
          "contactId before editing a contact, creating a callback, or " +
          "scheduling a meeting.",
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
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action:
      "Public defaults to 20 (max 100); MCP and CLI default to 10 (max 50)",
  },
});

export const getContact = defineOperation({
  id: "contacts.get",
  matrixId: "CT-2",
  resource: "Contacts",
  name: "Get contact",
  title: "Get contact",
  summary: "Read the public contact fields for one workspace contact.",
  service: "ContactService.getContactById",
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
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/contacts/:contactId" }],
    },
    mcp: {
      status: "excluded",
      reason: "get_contact serves the existing activity view (CT-12)",
    },
    cli: {
      status: "excluded",
      reason: "contacts get serves the existing activity view (CT-12)",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "Preserve the flat public projection used by n8n",
  },
});

export const getContactActivity = defineOperation({
  id: "contacts.getActivity",
  matrixId: "CT-12",
  resource: "Contacts",
  name: "Get contact activity",
  title: "Get contact",
  summary: "Full record for one contact, including recent activity.",
  service: "ContactService.getContactActivities",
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
      status: "excluded",
      reason: "Public integrations use the flat contact projection (CT-2)",
    },
    mcp: {
      status: "available",
      consistent: true,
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
      consistent: true,
      commands: ["contacts get"],
      example: "ringee contacts get <contactId>",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "Use the member's call history for organization member requests",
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
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const deleteContact = defineOperation({
  id: "contacts.delete",
  matrixId: "CT-6",
  resource: "Contacts",
  name: "Delete (double-confirmed)",
  title: "Delete contact",
  summary:
    "Soft-delete a contact after confirming its stored phone number. MCP and CLI also require explicit user confirmation.",
  service: "ContactService.deleteConfirmed",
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
    status: "Aligned",
    oneImplementation: true,
    sensitive: true,
    action: "None",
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
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "upsert_contact",
        title: "Create or update contact",
        description:
          "Find or create a contact by E.164 phone number in the current workspace. " +
          "On an existing contact, omitted fields and blank text keep their stored values. " +
          "An initial note is saved only on creation. Returns the contact and whether it was created.",
        input: UpsertContactShape,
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
      commands: ["contacts upsert"],
      example: 'ringee contacts upsert --phone +14155552671 --name "Jane Doe"',
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const addContactNote = defineOperation({
  id: "contacts.addNote",
  matrixId: "CT-8",
  resource: "Contacts",
  name: "Add note",
  title: "Add note",
  summary: "Append a note to a workspace contact and emit `note.created`.",
  service: "ContactService.addNoteForOwner",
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
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "POST", path: "/v1/contacts/:contactId/notes" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "add_contact_note",
        title: "Add contact note",
        description:
          "Append a note to an existing contact in the current workspace. " +
          "Resolve the contact with search_contacts or get_contact first. " +
          "Returns the note's id, contactId, content and createdAt. Each successful call adds a note.",
        input: AddContactNoteShape,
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
      commands: ["contacts note"],
      example: 'ringee contacts note <contactId> --content "Follow up Friday"',
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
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
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/tags" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_tags",
        title: "List tags",
        description:
          "List the workspace tags and their ids for filtering and contact updates.",
        input: {},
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
      commands: ["tags list"],
      example: "ringee tags list",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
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

  serviceNote:
    "ContactListService.get and listContacts use the same LIST-001 visibility checks.",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [
        { method: "GET", path: "/v1/contact-lists" },
        { method: "GET", path: "/v1/contact-lists/:listId" },
        { method: "GET", path: "/v1/contact-lists/:listId/contacts" },
      ],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_contact_lists",
        title: "List contact lists",
        description:
          "List contact lists visible to the current workspace principal.",
        input: ListContactListsShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      additionalTools: [
        {
          name: "get_contact_list",
          action: "lists.get",
          cliExample: "ringee lists get <listId>",
          title: "Get contact list",
          description: "Read the metadata of one contact list using its id.",
          input: ContactListIdShape,
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        },
        {
          name: "list_contact_list_entries",
          action: "lists.entries",
          cliExample: "ringee lists contacts <listId>",
          title: "List contact list entries",
          description:
            "List the contacts and their dispositions in an accessible contact list.",
          input: ListContactListEntriesShape,
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        },
      ],
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["lists list", "lists get", "lists contacts"],
      example: "ringee lists list",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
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
