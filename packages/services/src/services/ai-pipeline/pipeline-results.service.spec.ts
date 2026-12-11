/// <reference types="node" />

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { OwnershipContext } from "@ringee/platform";
import { PipelineActivationService } from "./pipeline-activation.service";
import { PipelineResultsService } from "./pipeline-results.service";

/**
 * DP-205: one pipeline's results for one context, composed in a service (it
 * was in the MCP adapter), with the administrator check in the service.
 */
const ctx: OwnershipContext = { userId: "user-1", organizationId: "org-1" };
const campaigns = [
  { id: "camp-1", userId: "user-1", organizationId: "org-1" },
  { id: "camp-2", userId: "user-1", organizationId: "org-2" },
];

function build(admin: boolean) {
  const calls: string[] = [];
  const activations = new PipelineActivationService(
    {} as never,
    {
      findById: async (id: string) => {
        calls.push(`campaign ${id}`);
        return campaigns.find((campaign) => campaign.id === id) ?? null;
      },
    } as never,
    {} as never,
  );
  Object.assign(activations, {
    getActivationSummary: async () => {
      calls.push("summary");
      return {
        pipeline: "objection_intelligence",
        campaigns: [{ contextKey: "campaign:camp-1", label: "Q4" }],
        organization: null,
        personal: null,
      };
    },
  });

  const service = new PipelineResultsService(
    activations,
    {
      list: async (
        _ctx: unknown,
        options: { contextKey: string; status: string },
      ) => {
        calls.push(`actions ${options.contextKey} ${options.status}`);
        return { data: [], meta: { total: 0 } };
      },
    } as never,
    {
      listForContext: async () => {
        calls.push("objections");
        return { objections: [] };
      },
    } as never,
    { isWorkspaceAdmin: async () => admin } as never,
  );
  return { service, calls };
}

describe("PipelineResultsService.getResults", () => {
  it("refuses a member before reading anything", async () => {
    const { service, calls } = build(false);
    await assert.rejects(
      service.getResults(ctx, {
        pipeline: "objection_intelligence",
        descriptor: { type: "campaign", campaignId: "camp-1" },
      }),
      ForbiddenException,
    );
    assert.deepEqual(calls, []);
  });

  it("refuses an administrator's request for another organization's campaign before reading results", async () => {
    const { service, calls } = build(true);
    await assert.rejects(
      service.getResults(ctx, {
        pipeline: "objection_intelligence",
        descriptor: { type: "campaign", campaignId: "camp-2" },
      }),
      ForbiddenException,
    );
    assert.deepEqual(calls, ["campaign camp-2"]);
  });

  it("reads the context's row, its pending actions and the objections", async () => {
    const { service, calls } = build(true);
    const result = await service.getResults(ctx, {
      pipeline: "objection_intelligence",
      descriptor: { type: "campaign", campaignId: "camp-1" },
    });
    assert.equal(result.key, "campaign:camp-1");
    assert.equal(result.row?.label, "Q4");
    assert.equal(result.status, "pending");
    assert.deepEqual(result.objections, { objections: [] });
    assert.deepEqual(calls, [
      "campaign camp-1",
      "summary",
      "actions campaign:camp-1 pending",
      "objections",
    ]);
  });

  it("reads objections only for objection intelligence", async () => {
    const { service, calls } = build(true);
    const result = await service.getResults(ctx, {
      pipeline: "script_optimization",
      descriptor: { type: "campaign", campaignId: "camp-1" },
    });
    assert.equal(result.objections, null);
    assert.ok(!calls.includes("objections"));
  });
});
