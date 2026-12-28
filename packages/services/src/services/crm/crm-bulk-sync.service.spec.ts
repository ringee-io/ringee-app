import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CrmBulkSyncService } from "./crm-bulk-sync.service";

type AnyRecord = Record<string, unknown>;

/** A noCRM account with leads 1 and 2 on the first page and 3 on the second. */
function harness(opts: { queueFails?: boolean } = {}) {
  const state = {
    cursor: null as string | null,
    pagesRead: [] as (string | null)[],
    queued: [] as AnyRecord[],
    lastSyncTouched: false,
  };
  const connection = {
    id: "conn-1",
    provider: "nocrm",
    externalAccountId: "acme.nocrm.io",
    contactImportCursor: null,
    userId: "user-1",
    organizationId: "org-1",
  };
  const person = (externalId: string) => ({ contact: { externalId } });
  const service = new CrmBulkSyncService(
    {
      get: () => ({
        capabilities: { rateLimit: { requestsPerMinute: 60_000 } },
        listPersons: async (_creds: unknown, token: string | null) => {
          state.pagesRead.push(token);
          return token
            ? { data: [person("3")], nextPageToken: null }
            : { data: [person("1"), person("2")], nextPageToken: "2" };
        },
      }),
    } as never,
    {
      advanceContactImportCursor: async (
        _connection: unknown,
        expected: string | null,
        next: string | null,
      ) => {
        assert.equal(expected, state.cursor);
        state.cursor = next;
        return true;
      },
    } as never,
    {
      getValidCredentials: async () => ({ connection, accessToken: "key" }),
      touchLastSync: async () => {
        state.lastSyncTouched = true;
      },
    } as never,
    {
      upsertContact: async (
        _connection: unknown,
        { contact }: { contact: { externalId: string } },
      ) => {
        if (contact.externalId === "2") throw new Error("write failed");
        return { contactId: contact.externalId, created: true };
      },
    } as never,
    {} as never,
    {
      enqueueOnce: async (events: AnyRecord[]) => {
        if (opts.queueFails) throw new Error("db down");
        state.queued.push(...events);
      },
    } as never,
  );
  return { state, run: () => service.syncConnection(connection as never) };
}

describe("CrmBulkSyncService noCRM import checkpoint", () => {
  it("leaves a retry behind for a person it could not save", async () => {
    const { state, run } = harness();
    const { contacts } = await run();

    assert.deepEqual([contacts.synced, contacts.errors], [2, 1]);
    assert.deepEqual(state.pagesRead, [null, "2"]);
    assert.equal(state.queued.length, 1);
    const [{ connectionId, provider, kind, payload }] = state.queued;
    assert.deepEqual(
      { connectionId, provider, kind, payload },
      {
        connectionId: "conn-1",
        provider: "nocrm",
        kind: "record.refresh",
        payload: {
          externalId: "2",
          accountId: "acme.nocrm.io",
          recordType: "person",
        },
      },
    );
  });

  it("keeps the checkpoint when that retry cannot be queued", async () => {
    const { state, run } = harness({ queueFails: true });
    await run();

    assert.equal(state.cursor, null);
    assert.deepEqual(state.pagesRead, [null]);
    assert.equal(state.lastSyncTouched, false);
  });
});
