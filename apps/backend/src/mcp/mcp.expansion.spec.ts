import "reflect-metadata";
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { fromPersonalKey, toOwnershipContext } from "@ringee/platform";
import { CallService } from "@ringee/services";
import { McpFunc } from "./mcp.func";
import { McpSettings } from "./mcp.settings";
import { McpToolsRepository } from "./mcp.tools.repository";

const id = "44444444-4444-4444-8444-444444444444";
const scheduledAt = new Date("2099-01-01T17:00:00Z");
const execution = fromPersonalKey({
  userId: "member",
  organizationId: "org",
  role: "org:member",
  apiKeyId: "key",
});
let caller = execution;
const teammateCallId = "55555555-5555-4555-8555-555555555555";
const workspaceCalls = [
  { id, userId: execution.userId, callTranscriptions: [{ text: "My call" }] },
  {
    id: teammateCallId,
    userId: "teammate",
    callTranscriptions: [{ text: "Their call" }],
  },
];
const invoked: unknown[][] = [];
const record =
  (method: string, response: unknown) =>
  async (...args: unknown[]) => {
    invoked.push([method, ...args]);
    return response;
  };

const func = Object.assign(Object.create(McpFunc.prototype), {
  callService: Object.assign(Object.create(CallService.prototype), {
    callRepository: {
      listByOwnerPaginated: async (
        _ctx: unknown,
        { userId }: { userId?: string },
      ) => {
        const data = workspaceCalls.filter(
          (row) => !userId || row.userId === userId,
        );
        return { data, total: data.length, page: 1, totalPages: 1 };
      },
    },
  }),
  callbackService: {
    reschedule: record("reschedule", { id, scheduledAt, status: "scheduled" }),
  },
  meetingService: {
    cancelConfirmed: record("cancelMeeting", {
      id,
      scheduledAt,
      status: "cancelled",
    }),
  },
  events: { getCallDetail: record("callDetail", { id, status: "completed" }) },
  callSessionService: {
    listForOwner: record("sessions", {
      data: [
        {
          id,
          status: "ready",
          metadata: { secret: "internal" },
          accessTokens: [{ secret: "internal" }],
        },
      ],
      total: 1,
      page: 1,
      limit: 10,
    }),
    getOwnedSessionWithItems: record("session", {
      session: { id, status: "ready", userId: execution.userId },
      items: [],
      hasActiveToken: false,
    }),
  },
  dashboardService: {
    getCallAnalytics: record("analytics", { scope: "organization" }),
  },
  organizationService: {
    listMembershipsForUser: async () => [{ id: "org", role: "org:member" }],
  },
}) as McpFunc;
const server = McpSettings.build(
  toOwnershipContext(execution),
  func,
  new McpToolsRepository(func),
  undefined,
  () => caller,
);
const client = new Client({ name: "expansion-test", version: "1" });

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

it("passes the authenticated member scope to call details and sessions", async () => {
  const call = await client.callTool({
    name: "get_call",
    arguments: { callId: id },
  });
  const sessions = await client.callTool({
    name: "list_call_sessions",
    arguments: { status: "ready" },
  });
  await client.callTool({
    name: "get_call_session",
    arguments: { callSessionId: id },
  });
  assert.deepEqual(invoked.slice(-3), [
    ["callDetail", execution, id],
    ["sessions", execution, { status: "ready", limit: 10 }],
    ["session", execution, id],
  ]);
  assert.deepEqual(call.structuredContent, { id, status: "completed" });
  assert.doesNotMatch(
    JSON.stringify(sessions),
    /metadata|accessTokens|internal/,
  );
});

it("reschedules with the same scope and uses the requested instant", async () => {
  const result = await client.callTool({
    name: "reschedule_callback",
    arguments: {
      callbackId: id,
      scheduledAt: "2099-01-01T13:00:00-04:00",
    },
  });
  assert.deepEqual(invoked.at(-1), ["reschedule", execution, id, scheduledAt]);
  assert.deepEqual(result.structuredContent, {
    ok: true,
    callbackId: id,
    scheduledAt: scheduledAt.toISOString(),
    status: "scheduled",
  });
});

it("lists only the member's calls through both MCP tools", async () => {
  for (const name of ["list_calls", "search_calls"]) {
    const restricted = await client.callTool({ name, arguments: {} });
    assert.deepEqual(
      (restricted.structuredContent?.calls as Array<{ id: string }>).map(
        (row) => row.id,
      ),
      [id],
    );
    assert.doesNotMatch(JSON.stringify(restricted), /Their call/);
  }

  caller = fromPersonalKey({
    userId: "member",
    organizationId: "org",
    role: "org:admin",
    apiKeyId: "key",
  });
  try {
    for (const name of ["list_calls", "search_calls"]) {
      const full = await client.callTool({ name, arguments: {} });
      assert.deepEqual(
        (full.structuredContent?.calls as Array<{ id: string }>).map(
          (row) => row.id,
        ),
        [id, teammateCallId],
      );
    }
  } finally {
    caller = execution;
  }
});

it("rejects an unconfirmed meeting cancellation before calling the service", async () => {
  const count = invoked.length;
  for (const args of [{ meetingId: id }, { meetingId: id, confirm: false }]) {
    const result = await client.callTool({
      name: "cancel_meeting",
      arguments: args,
    });
    assert.equal(result.isError, true);
  }
  assert.equal(invoked.length, count);
});

it("passes the AI agent filter and caller's offset to call analytics", async () => {
  const result = await client.callTool({
    name: "query_call_analytics",
    arguments: { range: "today", utcOffset: "-04:00", agentId: "any" },
  });
  assert.equal(result.isError, undefined);
  assert.deepEqual(invoked.at(-1), [
    "analytics",
    toOwnershipContext(execution),
    false,
    {
      range: "today",
      utcOffset: "-04:00",
      agentId: "any",
      aiAgent: { kind: "any" },
    },
  ]);
});
