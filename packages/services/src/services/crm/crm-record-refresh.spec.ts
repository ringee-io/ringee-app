import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CrmSyncService } from "./crm-sync.service";

describe("CRM record refresh delivery", () => {
  it("queues a board event only for that account and the connections that selected its board", async () => {
    const deliveries = new Map<string, unknown>();
    const service = new CrmSyncService(
      {} as never,
      {
        listActiveForAccounts: async (provider: string, ids: string[]) => {
          assert.equal(provider, "monday");
          assert.deepEqual(ids, ["1"]);
          return [
            {
              id: "c1",
              externalAccountId: "1",
              providerMetadata: { contactBoardId: "100" },
            },
            {
              id: "c2",
              externalAccountId: "2",
              providerMetadata: { contactBoardId: "100" },
            },
            {
              id: "c3",
              externalAccountId: "1",
              providerMetadata: { contactBoardId: "200" },
            },
          ];
        },
      } as never,
      {
        enqueueOnce: async (events: Array<{ dedupeKey: string }>) => {
          for (const event of events) deliveries.set(event.dedupeKey, event);
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const refresh = {
      externalAccountId: "1",
      externalId: "42",
      boardId: "100",
      eventId: "webhook-1",
    };
    await service.enqueueRecordRefreshes("monday", [refresh]);
    await service.enqueueRecordRefreshes("monday", [refresh]);
    assert.deepEqual(
      [...deliveries.values()],
      [
        {
          connectionId: "c1",
          provider: "monday",
          kind: "record.refresh",
          payload: { externalId: "42", accountId: "1", recordType: "person" },
          dedupeKey: "record.refresh:monday:c1:webhook-1:person:42",
        },
      ],
    );
  });
});
