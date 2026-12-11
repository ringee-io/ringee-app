/// <reference types="node" />

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { OwnershipContext } from "@ringee/platform";
import { LeadSearchService } from "./lead-search.service";

/**
 * DP-205: importing search results picks the candidates from the caller's own
 * job snapshot (moved from the MCP adapter), never from data the caller sends.
 */
const ctx: OwnershipContext = { userId: "user-1", organizationId: null };

function build(results: Array<{ externalId: string }>, jobOwner = ctx) {
  const service = Object.create(
    LeadSearchService.prototype,
  ) as LeadSearchService;
  const job = {
    id: "job-1",
    userId: jobOwner.userId,
    organizationId: jobOwner.organizationId ?? null,
    resultSnapshot: { results },
  };
  const imported: unknown[][] = [];
  Object.assign(service, {
    leadJobs: {
      findById: async (id: string) => (id === job.id ? job : null),
    },
    importLeads: async (
      owner: unknown,
      candidates: unknown[],
      opts: unknown,
    ) => {
      imported.push([owner, candidates, opts]);
      return { importedContactIds: ["contact-1"], duplicates: 0, errors: 0 };
    },
  });
  return { service, imported };
}

describe("LeadSearchService.importFromJob", () => {
  it("imports only the snapshot candidates the ids name", async () => {
    const { service, imported } = build([
      { externalId: "a" },
      { externalId: "b" },
      { externalId: "c" },
    ]);
    const result = await service.importFromJob(ctx, "job-1", ["c", "a", "zz"], {
      tagIds: ["tag-1"],
    });
    assert.deepEqual(result?.importedContactIds, ["contact-1"]);
    assert.equal(imported[0]![0], ctx);
    assert.deepEqual(imported[0]![1], [
      { externalId: "a" },
      { externalId: "c" },
    ]);
    assert.deepEqual(imported[0]![2], { tagIds: ["tag-1"] });
  });

  it("is null, importing nothing, when no id is in the job", async () => {
    const { service, imported } = build([{ externalId: "a" }]);
    assert.equal(await service.importFromJob(ctx, "job-1", ["zz"]), null);
    assert.equal(imported.length, 0);
  });

  for (const { target, caller, owner } of [
    {
      target: "another user's personal job",
      caller: ctx,
      owner: { userId: "user-2", organizationId: null },
    },
    {
      target: "another organization's job",
      caller: { ...ctx, organizationId: "org-1" },
      owner: { ...ctx, organizationId: "org-2" },
    },
  ]) {
    it(`refuses to import from ${target}`, async () => {
      const { service, imported } = build([{ externalId: "a" }], owner);
      await assert.rejects(
        service.importFromJob(caller, "job-1", ["a"]),
        ForbiddenException,
      );
      assert.deepEqual(imported, []);
    });
  }

  it("propagates the missing-job error without importing", async () => {
    const { service, imported } = build([{ externalId: "a" }]);
    await assert.rejects(
      service.importFromJob(ctx, "missing-job", ["a"]),
      (error) =>
        error instanceof NotFoundException &&
        error.message === "Lead search job not found",
    );
    assert.deepEqual(imported, []);
  });
});
