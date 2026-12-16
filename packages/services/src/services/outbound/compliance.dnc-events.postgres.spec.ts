import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { DNCEntryRepository, PrismaClient } from "@ringee/database";
import { ComplianceService } from "./compliance.service";

const url = process.env.RINGEE_FOLLOWUP_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (
    !["postgres:", "postgresql:"].includes(target.protocol) ||
    !["localhost", "127.0.0.1"].includes(target.hostname) ||
    target.pathname !== "/ringee_followup_test"
  ) {
    throw new Error("Use a local ringee_followup_test database");
  }
}
describe("bulk DNC events on PostgreSQL (DP-106)", { skip: !url }, () => {
  const prisma = new PrismaClient({ datasourceUrl: url });
  const userId = randomUUID();
  const organizationId = randomUUID();
  const events: Array<{ subjectId: string; ctx: unknown }> = [];
  const service = Object.assign(Object.create(ComplianceService.prototype), {
    dncRepo: new DNCEntryRepository(prisma as never),
    customIntegrationOutbound: {
      enqueueBatch: async (
        batch: Array<{ subjectId: string; ctx: unknown }>,
      ) => {
        events.push(...batch);
      },
    },
  }) as ComplianceService;
  before(async () => {
    await prisma.user.create({ data: { id: userId } });
    await prisma.organization.create({
      data: {
        id: organizationId,
        clerkId: organizationId,
        name: "DNC phase 1",
      },
    });
  });
  after(async () => {
    try {
      await prisma.dNCEntry.deleteMany({ where: { userId } });
      await prisma.organization.deleteMany({ where: { id: organizationId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    } finally {
      await prisma.$disconnect();
    }
  });
  it("concurrent bulk adds emit once per newly suppressed number in each workspace", async () => {
    const entries = ["+12125550181", "+12125550182", "+12125550181"].map(
      (phoneNumber) => ({ userId, organizationId, phoneNumber, source: "mcp" }),
    );
    const results = await Promise.all(
      Array.from({ length: 8 }, () => service.bulkAddToDNC(entries)),
    );
    assert.equal(
      results.reduce((a, b) => a + b, 0),
      2,
    );
    assert.equal(events.length, 2);
    assert.equal(new Set(events.map((event) => event.subjectId)).size, 2);
    assert.equal(await service.bulkAddToDNC(entries), 0);
    const personal = entries.map((entry) => ({
      ...entry,
      organizationId: null,
    }));
    const personalResults = await Promise.all([
      service.bulkAddToDNC(personal),
      service.bulkAddToDNC(personal),
    ]);
    assert.equal(
      personalResults.reduce((a, b) => a + b, 0),
      2,
    );
    assert.equal(events.length, 4);
    assert.deepEqual(events.at(-1)?.ctx, { userId, organizationId: null });
  });
});
