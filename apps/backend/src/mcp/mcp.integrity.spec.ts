import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { DashboardService } from "@ringee/services";
import { McpFunc } from "./mcp.func";
import { isInWorkspace, type OwnershipContext } from "@ringee/platform";

const ctx = { userId: "caller", organizationId: "org" };
// Backend raw-shape input aliases still model optional keys as required keys
// whose value may be undefined. Protocol tests cover actually omitted keys.
const callbackFilters = {
  status: undefined,
  page: undefined,
  limit: undefined,
};
const dayFilters = {
  utcOffset: undefined,
  campaignId: undefined,
  outcome: undefined,
  includeCallbacks: undefined,
  includeMeetings: undefined,
  limit: undefined,
};
const callFilters = {
  contactId: undefined,
  outcome: undefined,
  status: undefined,
  dateFrom: undefined,
  dateTo: undefined,
  campaignId: undefined,
  page: undefined,
  limit: undefined,
};
function fixture(admin: boolean) {
  const reads: Array<{
    kind: string;
    owner: unknown;
    options: Record<string, unknown>;
  }> = [];
  const calls: unknown[] = [];
  const callbackRows = [
    {
      id: "own-callback",
      userId: ctx.userId,
      organizationId: ctx.organizationId,
    },
    {
      id: "teammate-callback",
      userId: "teammate",
      organizationId: ctx.organizationId,
    },
    { id: "personal-callback", userId: ctx.userId, organizationId: null },
  ].map((row) => ({
    ...row,
    scheduledAt: new Date("2026-12-10T12:00:00Z"),
    status: "scheduled",
    note: null,
    completedAt: null,
    callId: null,
    contact: null,
    campaignLead: null,
  }));
  const callbackService = {
    listForOwner: async (
      owner: OwnershipContext,
      options: Record<string, unknown>,
    ) => {
      reads.push({ kind: "callback", owner, options });
      const data = callbackRows.filter(
        (callback) =>
          isInWorkspace(owner, callback) &&
          (!options.userId || callback.userId === options.userId),
      );
      return {
        data,
        meta: { total: data.length, page: 1, limit: 10, totalPages: 1 },
      };
    },
  };
  const callService = {
    listByOwnerPaginated: async (
      owner: unknown,
      options: Record<string, unknown>,
    ) => {
      reads.push({ kind: "call", owner, options });
      return { data: calls, total: calls.length, page: 1, totalPages: 1 };
    },
  };
  const meetingService = {
    listMeetings: async () => ({ data: [], meta: { total: 0 } }),
  };
  const func = Object.assign(Object.create(McpFunc.prototype), {
    organizationService: {
      listMembershipsForUser: async () => [
        { id: "org", role: admin ? "org:admin" : "org:member" },
      ],
    },
    callbackService,
    callService,
    meetingService,
    // Day activity is composed in the service since DP-205; it reads through
    // the same stubs.
    dashboardService: new DashboardService(
      {} as never,
      callService as never,
      callbackService as never,
      meetingService as never,
    ),
    contactService: {
      findContactsByCallOutcome: async (
        owner: unknown,
        options: Record<string, unknown>,
      ) => {
        reads.push({ kind: "contact", owner, options });
        return {
          data: [],
          meta: { total: 0, page: 1, limit: 10, totalPages: 0 },
        };
      },
    },
  }) as McpFunc;
  return { func, reads, calls };
}

describe("MCP member callback reads match the dashboard (DP-101)", () => {
  for (const admin of [false, true]) {
    it(`${admin ? "admins" : "members"}: applies one member scope to callbacks and day activity`, async () => {
      const f = fixture(admin);
      const listed = JSON.parse(
        (await f.func.listCallbacks(ctx, callbackFilters))[0].text,
      );
      const day = JSON.parse(
        (
          await f.func.getDayActivity(ctx, {
            ...dayFilters,
            date: "2026-12-10",
          })
        )[0].text,
      );
      const expected = admin
        ? ["own-callback", "teammate-callback"]
        : ["own-callback"];
      assert.deepEqual(
        listed.callbacks.map(
          (callback: { callbackId: string }) => callback.callbackId,
        ),
        expected,
      );
      assert.deepEqual(
        day.callbacks.items.map(
          (callback: { callbackId: string }) => callback.callbackId,
        ),
        expected,
      );
      assert.equal(listed.total, expected.length);
      assert.equal(day.callbacks.total, expected.length);
      for (const read of f.reads) {
        assert.deepEqual(read.owner, ctx);
        assert.equal(read.options.userId, admin ? undefined : ctx.userId);
        if (read.kind === "callback")
          assert.equal(
            read.options.viewerMemberId,
            admin ? undefined : ctx.userId,
          );
      }
      await f.func.findContactsByOutcome(ctx, {
        outcomes: ["sale"],
        match: undefined,
        includeUnreachable: undefined,
        page: undefined,
        limit: undefined,
      });
      assert.equal(
        f.reads.at(-1)?.options.memberUserId,
        admin ? undefined : ctx.userId,
      );
    });
  }
  it("personal callbacks stay in the personal workspace", async () => {
    const f = fixture(false);
    const listed = JSON.parse(
      (await f.func.listCallbacks({ userId: ctx.userId }, callbackFilters))[0]
        .text,
    );
    assert.deepEqual(
      listed.callbacks.map(
        (callback: { callbackId: string }) => callback.callbackId,
      ),
      ["personal-callback"],
    );
    assert.deepEqual(f.reads[0].owner, {
      userId: ctx.userId,
      organizationId: null,
    });
    assert.equal(f.reads[0].options.userId, undefined);
  });
});

describe("MCP paid starts use client idempotency (DP-104 / D-09)", () => {
  it("derives user/workspace scope, preserves agent_mcp and exposes replay only with a key", async () => {
    const { func } = fixture(true);
    const starts: Array<{ owner: unknown; client: Record<string, unknown> }> =
      [];
    Object.assign(func, {
      voiceAgentCallService: {
        startCallForClient: async (
          owner: unknown,
          agentId: string,
          input: unknown,
          client: Record<string, unknown>,
        ) => {
          assert.equal(agentId, "agent");
          assert.deepEqual(input, {
            to: "+12125550100",
            fromNumberId: undefined,
            variables: undefined,
            metadata: undefined,
          });
          starts.push({ owner, client });
          return {
            id: "call",
            status: "queued",
            replayed: !!client.idempotencyKey,
          };
        },
      },
    });
    for (const owner of [
      ctx,
      { ...ctx, userId: "other" },
      { ...ctx, organizationId: "other-org" },
      { userId: ctx.userId },
    ]) {
      const result = JSON.parse(
        (
          await func.startAiVoiceAgentCall(owner, {
            agentId: "agent",
            to: "+12125550100",
            idempotencyKey: "same-key",
          })
        )[0].text,
      );
      assert.equal(result.idempotent_replayed, true);
      assert.equal(result.status, "queued");
    }
    assert.equal(new Set(starts.map((s) => s.client.scope)).size, 4);
    assert.equal(starts[0].client.scope, "personal:caller:org");
    for (const start of starts) {
      assert.equal(start.client.dispatchSource, "agent_mcp");
      assert.equal(start.client.idempotencyKey, "same-key");
    }
    const result = JSON.parse(
      (
        await func.startAiVoiceAgentCall(ctx, {
          agentId: "agent",
          to: "+12125550100",
        })
      )[0].text,
    );
    assert.equal("idempotent_replayed" in result, false);
  });
});

describe("MCP recording references use the event's shareable copy (DP-103)", () => {
  for (const shared of [true, false]) {
    it(`returns ${shared ? "the public mp3" : "no URL for an archive without a public copy"} on both reads`, async () => {
      const f = fixture(true);
      f.calls.push({
        id: "call",
        recordings: [
          { url: "https://archive.invalid/encrypted", transcript: "hello" },
        ],
        publicRecordings: shared
          ? [{ url: "https://recordings.invalid/public.mp3" }]
          : [],
      });
      const listed = JSON.parse(
        (await f.func.listCalls(ctx, callFilters))[0].text,
      );
      const day = JSON.parse(
        (
          await f.func.getDayActivity(ctx, {
            ...dayFilters,
            date: "2026-12-10",
            includeCallbacks: false,
            includeMeetings: false,
          })
        )[0].text,
      );
      for (const call of [listed.calls[0], day.calls.items[0]]) {
        assert.equal(
          call.recordingUrl,
          shared ? "https://recordings.invalid/public.mp3" : null,
        );
        assert.equal(call.hasRecording, shared);
        assert.equal(JSON.stringify(call).includes("encrypted"), false);
      }
      for (const read of f.reads)
        assert.equal(read.options.includePublicRecordings, true);
    });
  }
});

describe("MCP queued call cancellation (DP-105)", () => {
  for (const admin of [false, true]) {
    it(`delegates the authenticated ${admin ? "admin" : "member"} scope to cancelQueued`, async () => {
      const { func } = fixture(admin);
      Object.assign(func, {
        voiceAgentCallService: {
          cancelQueued: async (
            owner: unknown,
            id: string,
            options: unknown,
          ) => {
            assert.deepEqual(owner, ctx);
            assert.equal(id, "queued-call");
            assert.deepEqual(options, {
              memberUserId: admin ? undefined : ctx.userId,
            });
            return { id, status: "cancelled" };
          },
        },
      });
      const result = JSON.parse(
        (
          await func.cancelAiVoiceAgentCall(ctx, {
            callId: "queued-call",
            confirm: true,
          })
        )[0].text,
      );
      assert.deepEqual(result, {
        ok: true,
        callId: "queued-call",
        status: "cancelled",
      });
    });
  }
  it("refuses cancellation without explicit confirmation even without schema validation", async () => {
    const { func } = fixture(true);
    await assert.rejects(
      func.cancelAiVoiceAgentCall(ctx, {
        callId: "queued-call",
        confirm: false,
      } as never),
      BadRequestException,
    );
  });
});
