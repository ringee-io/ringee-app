import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ComplianceService } from "./compliance.service";

describe("DNC bulk events (DP-106 / D-06)", () => {
  it("emits exactly one dnc.created for each inserted row and no event on replay", async () => {
    const emitted: any[] = [];
    const stored = new Map<string, unknown>();
    const service = Object.assign(Object.create(ComplianceService.prototype), {
      dncRepo: {
        createManyAndReturn: async (
          entries: Array<{
            phoneNumber: string;
            userId: string;
            organizationId?: string | null;
          }>,
        ) => {
          const added = [];
          for (const entry of entries) {
            const key = `${entry.organizationId ?? entry.userId}:${entry.phoneNumber}`;
            if (stored.has(key)) continue;
            const row = {
              ...entry,
              id: `dnc-${stored.size}`,
              createdAt: new Date("2026-12-10T12:00:00Z"),
              source: "mcp",
            };
            stored.set(key, row);
            added.push(row);
          }
          return added;
        },
      },
      customIntegrationOutbound: {
        enqueueBatch: async (events: unknown[]) => {
          emitted.push(...events);
        },
      },
    }) as ComplianceService;
    const entries = [
      { userId: "caller", organizationId: "org", phoneNumber: "+12125550100" },
      { userId: "caller", organizationId: "org", phoneNumber: "+12125550101" },
      { userId: "caller", organizationId: "org", phoneNumber: "+12125550100" },
    ];
    const counts = await Promise.all([
      service.bulkAddToDNC(entries),
      service.bulkAddToDNC(entries),
    ]);
    assert.equal(
      counts.reduce((a, b) => a + b, 0),
      2,
    );
    assert.equal(emitted.length, 2);
    assert.equal(new Set(emitted.map((e) => e.subjectId)).size, 2);
    for (const event of emitted) {
      assert.equal(event.eventEnum, "dnc_created");
      assert.deepEqual(event.ctx, { userId: "caller", organizationId: "org" });
      assert.ok(entries.some((e) => e.phoneNumber === event.data.phoneNumber));
    }
    assert.equal(await service.bulkAddToDNC(entries), 0);
    assert.equal(emitted.length, 2);
    assert.equal(
      await service.bulkAddToDNC([{ ...entries[0], organizationId: null }]),
      1,
    );
    assert.deepEqual(emitted[2].ctx, {
      userId: "caller",
      organizationId: null,
    });
  });
});
