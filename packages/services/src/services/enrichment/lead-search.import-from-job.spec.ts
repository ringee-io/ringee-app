/// <reference types="node" />

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { OwnershipContext } from "@ringee/platform";
import { LeadSearchService } from "./lead-search.service";

/**
 * DP-205: importing search results picks the candidates from the caller's own
 * job snapshot (moved from the MCP adapter), never from data the caller sends.
 */
const ctx: OwnershipContext = { userId: "user-1", organizationId: null };

function build(results: Array<{ externalId: string }>) {
  const service = Object.create(
    LeadSearchService.prototype,
  ) as LeadSearchService;
  const imported: unknown[][] = [];
  Object.assign(service, {
    getJob: async (id: string, owner: OwnershipContext) => {
      assert.equal(owner, ctx);
      return { id, resultSnapshot: { results } };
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
});
