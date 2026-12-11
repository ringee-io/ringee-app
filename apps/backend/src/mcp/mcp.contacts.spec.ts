/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { fromPersonalKey, toOwnershipContext } from "@ringee/platform";
import {
  ContactDeleteConfirmationError,
  type ContactService,
} from "@ringee/services";
import { McpFunc } from "./mcp.func";
import { McpSettings } from "./mcp.settings";
import { McpToolsRepository } from "./mcp.tools.repository";

const execution = fromPersonalKey({
  userId: "member-1",
  organizationId: "org-1",
  role: "org:member",
  apiKeyId: "key-1",
  clientName: "ringee-cli",
});
const summary = {
  id: "33333333-3333-4333-8333-333333333333",
  phoneNumber: "+14155550100",
  name: "Ada",
};
const contact = {
  ...summary,
  userId: "creator-1",
  organizationId: "org-1",
  lastCallAt: null,
};
const activity = { ...contact, calls: [{ id: "call-1" }], notes: [] };
const note = {
  id: "44444444-4444-4444-8444-444444444444",
  contactId: contact.id,
  content: "Follow up Friday",
  createdAt: "2026-12-10T12:00:00.000Z",
};

const calls: unknown[][] = [];
const record =
  (method: string, value: unknown) =>
  async (...args: unknown[]) => {
    calls.push([method, ...args]);
    return value;
  };
const contactService = {
  listContacts: record("search", {
    data: [contact],
    meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
  }),
  getContactActivities: record("activity", activity),
  createContact: record("create", contact),
  upsertContact: record("upsert", { contact, created: false }),
  updateContact: record("update", contact),
  addNoteForOwner: record("note", {
    ...note,
    userId: execution.userId,
    createdAt: new Date(note.createdAt),
  }),
  deleteConfirmed: async (
    ctx: unknown,
    id: string,
    phone: string,
    confirm: boolean,
  ) => {
    calls.push(["delete", ctx, id, phone, confirm]);
    if (phone !== contact.phoneNumber)
      throw new ContactDeleteConfirmationError("phone", "Phone mismatch");
    return contact;
  },
} as unknown as ContactService;

const func = Object.assign(Object.create(McpFunc.prototype), {
  contactService,
}) as McpFunc;
const server = McpSettings.build(
  toOwnershipContext(execution),
  func,
  new McpToolsRepository(func),
  undefined,
  () => execution,
);
const client = new Client({ name: "contacts-test", version: "1" });

before(async () => {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
});
after(async () => {
  await client.close();
  await server.close();
});

async function call(name: string, args: Record<string, unknown>) {
  const response = await client.callTool({ name, arguments: args });
  const content = response.content as Array<{ type: string; text: string }>;
  if (response.structuredContent) {
    assert.deepEqual(JSON.parse(content[0]!.text), response.structuredContent);
  }
  return response;
}

it("uses the authenticated execution context and retains the MCP read shapes", async () => {
  const search = await call("search_contacts", { query: "*" });
  assert.deepEqual(search.structuredContent, {
    total: 1,
    page: 1,
    totalPages: 1,
    limit: 10,
    query: "*",
    contacts: [{ ...summary, lastCallAt: null }],
  });
  assert.deepEqual(calls.at(-1), ["search", execution, "*", undefined, 1, 10]);
  const get = await call("get_contact", { contactId: contact.id });
  assert.deepEqual(get.structuredContent, activity);
  assert.deepEqual(calls.at(-1), ["activity", execution, contact.id]);
});

it("delegates create, update and upsert with the contact projection", async () => {
  const create = { phoneNumber: contact.phoneNumber, name: contact.name };
  const patch = { name: "Ada Lovelace" };
  const cases = [
    {
      tool: "create_contact",
      input: create,
      args: ["create", execution, create],
      flag: { created: true },
    },
    {
      tool: "update_contact",
      input: { contactId: contact.id, ...patch },
      args: ["update", execution, contact.id, patch],
      flag: { updated: true },
    },
    {
      tool: "upsert_contact",
      input: create,
      args: ["upsert", execution, create],
      flag: { created: false },
    },
  ];
  for (const { tool, input, args, flag } of cases) {
    assert.deepEqual((await call(tool, input)).structuredContent, {
      ok: true,
      ...flag,
      contact: summary,
    });
    assert.deepEqual(calls.at(-1), args);
  }
});

it("treats blank upsert emails as omitted and validates nonblank emails", async () => {
  const { phoneNumber } = contact;
  for (const email of ["", " \t "]) {
    const result = await call("upsert_contact", { phoneNumber, email });
    assert.equal(result.structuredContent?.ok, true);
    assert.deepEqual(calls.at(-1), [
      "upsert",
      execution,
      { phoneNumber, email: undefined },
    ]);
  }
  const count = calls.length;
  assert.equal(
    (await call("upsert_contact", { phoneNumber, email: "invalid" })).isError,
    true,
  );
  assert.equal(
    (await call("create_contact", { phoneNumber, email: "" })).isError,
    true,
  );
  assert.equal(calls.length, count);
});

it("appends via the scoped service and rejects invalid note content", async () => {
  const result = await call("add_contact_note", {
    contactId: contact.id,
    content: note.content,
  });
  assert.deepEqual(result.structuredContent, { ok: true, note });
  assert.deepEqual(calls.at(-1), [
    "note",
    execution,
    contact.id,
    { content: note.content },
  ]);
  const count = calls.length;
  for (const content of [" \n ", "x".repeat(2001)]) {
    assert.equal(
      (await call("add_contact_note", { contactId: contact.id, content }))
        .isError,
      true,
    );
  }
  assert.equal(calls.length, count);
});

it("delegates confirmed deletion and preserves the published response shapes", async () => {
  const count = calls.length;
  const args = {
    contactId: contact.id,
    confirmPhoneNumber: contact.phoneNumber,
  };
  assert.equal(
    (await call("delete_contact", { ...args, confirm: false })).isError,
    true,
  );
  assert.equal(calls.length, count);

  const mismatch = "+14155550199";
  const rejected = await call("delete_contact", {
    ...args,
    confirm: true,
    confirmPhoneNumber: mismatch,
  });
  assert.equal(rejected.isError, true);
  assert.deepEqual(rejected.structuredContent, {
    ok: false,
    deleted: false,
    error:
      "confirmPhoneNumber does not match the contact's stored phoneNumber. Re-fetch with get_contact and ask the user to confirm before retrying.",
  });
  assert.deepEqual(calls.at(-1), [
    "delete",
    execution,
    contact.id,
    mismatch,
    true,
  ]);
  const deleted = await call("delete_contact", { ...args, confirm: true });
  assert.deepEqual(deleted.structuredContent, {
    ok: true,
    deleted: true,
    contactId: contact.id,
    phoneNumber: contact.phoneNumber,
  });
});
