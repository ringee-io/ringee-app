/// <reference types="node" />

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CallStatus, Prisma } from "@prisma/client";
import { CallRepository } from "./call.repository";

function build(initialStatus: CallStatus) {
  const updates: Array<{
    where: Record<string, unknown>;
    data: Record<string, unknown>;
  }> = [];
  const call = {
    id: "call-1",
    callControlId: "cc-1",
    status: initialStatus,
    direction: "outbound",
    startedAt: new Date("2026-09-07T13:58:00.000Z"),
    createdAt: new Date("2026-09-07T13:58:00.000Z"),
    answeredAt: null,
    outcome: null,
  };
  const db = {
    $queryRaw: async () => [],
    call: {
      findUnique: async () => call,
      findUniqueOrThrow: async () => call,
      update: async (input: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        updates.push(input);
        return { ...call, ...input.data };
      },
    },
  };
  const repository = new CallRepository({
    ...db,
    $transaction: (run: (tx: typeof db) => Promise<unknown>) => run(db),
  } as never);

  return { repository, updates };
}

describe("CallRepository.completeCall terminal status", () => {
  it("locks the contact before writing the call and advancing lastCallAt in one transaction", async () => {
    const operations: string[] = [];
    const date = new Date("2026-11-30T14:00:00Z");
    const call = {
      id: "call",
      contactId: "contact",
      userId: "user",
      organizationId: "org",
      createdAt: date,
      answeredAt: date,
      status: CallStatus.answered,
      direction: "outbound",
    };
    let summary: Record<string, any> | undefined;
    const tx = {
      $queryRaw: async (parts: TemplateStringsArray, id: string) => {
        assert.match(parts.join("?"), /FOR UPDATE/);
        const contact = parts.join("?").includes('FROM "Contact"');
        assert.equal(id, contact ? call.contactId : call.id);
        operations.push(contact ? "contact-lock" : "call-lock");
      },
      call: {
        findUniqueOrThrow: async () => {
          operations.push("call-read");
          return call;
        },
        update: async ({ data }: { data: Record<string, unknown> }) => {
          operations.push("call-write");
          return { ...call, ...data };
        },
      },
      contact: {
        updateMany: async (input: Record<string, any>) => {
          operations.push("contact-write");
          summary = input;
          return { count: 1 };
        },
      },
    };
    const repo = new CallRepository({
      call: { findUnique: async () => call },
      $transaction: async (run: (db: typeof tx) => Promise<unknown>) => {
        operations.push("begin");
        const result = await run(tx);
        operations.push("commit");
        return result;
      },
    } as never);
    await repo.completeCall("control", date, new Date(date.getTime() + 42_000));
    assert.deepEqual(operations, [
      "begin",
      "contact-lock",
      "call-lock",
      "call-read",
      "call-write",
      "contact-write",
      "commit",
    ]);
    assert.deepEqual(summary!.where, {
      id: "contact",
      organizationId: "org",
      deletedAt: null,
      OR: [{ lastCallAt: null }, { lastCallAt: { lt: date } }],
    });
    assert.deepEqual(summary!.data, { lastCallAt: date });
  });

  it("persists an explicit provider failure", async () => {
    const { repository, updates } = build(CallStatus.ringing);

    const result = await repository.completeCall(
      "cc-1",
      null,
      "2026-09-07T14:00:00.000Z",
      "normal_temporary_failure",
      CallStatus.failed,
    );

    assert.equal(updates[0]!.data.status, CallStatus.failed);
    assert.equal(result!.status, CallStatus.failed);
  });

  it("keeps successful terminal behavior completed by default", async () => {
    const { repository, updates } = build(CallStatus.answered);

    const result = await repository.completeCall(
      "cc-1",
      null,
      "2026-09-07T14:00:00.000Z",
    );

    assert.equal(updates[0]!.data.status, CallStatus.completed);
    assert.equal(result!.status, CallStatus.completed);
  });

  it("does not reopen an existing failure on a duplicate hangup", async () => {
    const { repository, updates } = build(CallStatus.failed);

    const result = await repository.completeCall(
      "cc-1",
      null,
      "2026-09-07T14:00:00.000Z",
    );

    assert.equal(updates[0]!.data.status, CallStatus.failed);
    assert.equal(result!.status, CallStatus.failed);
  });
});

describe("CallRepository carrier lifecycle persistence", () => {
  it("recovers only the inbound leg's own unique-key conflict", async () => {
    let target = ["callControlId"];
    const existing = { id: "call", callControlId: "leg" };
    const repo = new CallRepository({
      call: {
        create: async () => {
          throw new Prisma.PrismaClientKnownRequestError("duplicate", {
            code: "P2002",
            clientVersion: "test",
            meta: { target },
          });
        },
        findUnique: async () => existing,
      },
    } as never);
    const create = () =>
      repo.createInboundOnce(
        { userId: "user", organizationId: "org" },
        {
          callControlId: "leg",
          fromNumber: "+12125550100",
          toNumber: "+12125550101",
        },
      );
    assert.deepEqual(await create(), { call: existing, created: false });
    target = ["anotherUniqueKey"];
    await assert.rejects(create(), { code: "P2002" });
  });

  it("expires only unbound carrier pre-dials, atomically against adoption", async () => {
    let query: any;
    const repo = new CallRepository({
      call: {
        updateMany: async (args: unknown) => {
          query = args;
          return { count: 2 };
        },
      },
    } as never);
    const before = new Date("2026-09-17T12:00:00Z");
    assert.equal(await repo.expirePendingExternalCalls(before), 2);
    assert.deepEqual(query.where, {
      status: CallStatus.pending,
      callControlId: null,
      externalSipEndpointId: { not: null },
      createdAt: { lt: before },
    });
    assert.equal(query.data.status, CallStatus.failed);
  });

  it("does not let another member or workspace abandon a pre-dial", async () => {
    const queries: any[] = [];
    const repo = new CallRepository({
      call: {
        updateMany: async (args: unknown) => {
          queries.push(args);
          return { count: 0 };
        },
      },
    } as never);
    await repo.failPendingExternalCall(
      { userId: "member", organizationId: "org" },
      "call",
      "failed",
    );
    await repo.failPendingExternalCall({ userId: "member" }, "call", "failed");
    assert.equal(queries[0].where.userId, "member");
    assert.equal(queries[0].where.organizationId, "org");
    assert.equal(queries[1].where.userId, "member");
    assert.equal(queries[1].where.organizationId, null);
    assert.equal(queries[0].where.callControlId, null);
  });

  it("does not let an ended call or an abandoned pre-dial hold a number", async () => {
    let query: any;
    const repo = new CallRepository({
      call: {
        count: async (args: unknown) => {
          query = args;
          return 0;
        },
      },
    } as never);
    const before = Date.now();
    assert.equal(
      await repo.hasActiveWithNumber(
        { userId: "member", organizationId: "org" },
        "+13055550123",
      ),
      false,
    );
    assert.equal(query.where.endedAt, null);
    const [live, pending] = query.where.AND[0].OR;
    assert.deepEqual(live.status.in, [
      CallStatus.ringing,
      CallStatus.answered,
      CallStatus.recording,
    ]);
    assert.equal(live.createdAt, undefined);
    assert.equal(pending.status, CallStatus.pending);
    const age = before - pending.createdAt.gte.getTime();
    assert.ok(age <= 10 * 60_000 && age > 10 * 60_000 - 1_000);
  });
});

describe("CallRepository receptionist transfer concurrency", () => {
  it("preserves the AI answer and caller while atomically electing one human endpoint", async () => {
    let query: any;
    const answeredAt = new Date();
    const call = {
      id: "call",
      answeredAt,
      answeredByRingAttemptId: "browser",
      endedAt: null,
      inboundTransferState: "ringing",
    };
    const repo = new CallRepository({
      call: {
        updateMany: async (args: unknown) => {
          query = args;
          return { count: 1 };
        },
        findUnique: async () => call,
      },
    } as never);
    assert.equal(
      (await repo.claimInboundEndpoint("call", "browser", "member")).won,
      true,
    );
    assert.equal(query.where.answeredByRingAttemptId, null);
    assert.equal(query.where.endedAt, null);
    assert.equal(query.data.answeredAt, undefined);
    assert.equal(query.data.callControlId, undefined);
    assert.equal(
      (await repo.claimInboundEndpoint("call", "desk", "member")).won,
      false,
    );
    call.inboundTransferState = "failed";
    assert.equal(
      (await repo.claimInboundEndpoint("call", "browser", "member")).won,
      false,
    );
  });
  it("claims the transfer in the authenticated workspace without resetting its answer timestamp", async () => {
    let query: any;
    const repo = new CallRepository({
      call: {
        updateMany: async (args: unknown) => {
          query = args;
          return { count: 1 };
        },
        findFirst: async () => null,
      },
    } as never);
    await repo.beginInboundTransfer(
      { userId: "member", organizationId: "org" },
      "call",
      { type: "ring_group", id: "sales" },
    );
    assert.equal(query.where.organizationId, "org");
    assert.equal(query.where.inboundTransferState, null);
    assert.equal(query.where.endedAt, null);
    assert.equal(query.data.ringGroupId, "sales");
    assert.equal(query.data.answeredAt, undefined);
  });
  it("reports which request moved the handoff to ringing", async () => {
    const call = { id: "call", inboundTransferState: "preparing" };
    const repo = new CallRepository({
      call: {
        updateMany: async (args: any) => {
          if (call.inboundTransferState !== args.where.inboundTransferState)
            return { count: 0 };
          Object.assign(call, args.data);
          return { count: 1 };
        },
        findUnique: async () => ({ ...call }),
      },
    } as never);
    const [first, second] = await Promise.all([
      repo.markTransferRinging("caller"),
      repo.markTransferRinging("caller"),
    ]);
    assert.deepEqual([first.transitioned, second.transitioned].sort(), [
      false,
      true,
    ]);
    assert.equal(first.call?.inboundTransferState, "ringing");
    assert.equal(second.call?.inboundTransferState, "ringing");
  });
  it("does not time out a handoff that has already connected", async () => {
    let query: any;
    const repo = new CallRepository({
      call: {
        updateMany: async (args: unknown) => {
          query = args;
          return { count: 0 };
        },
      },
    } as never);
    assert.equal(
      await repo.failStalledInboundTransfer("call", new Date()),
      false,
    );
    assert.equal(
      query.where.inboundTransferState.in.includes("connected"),
      false,
    );
    assert.equal(query.where.endedAt, null);
    assert.equal(query.data.status, undefined);
  });
});

describe("CallRepository.attachContact", () => {
  function build(contactInWorkspace: boolean) {
    const lookups: Array<Record<string, unknown>> = [];
    const updates: Array<Record<string, unknown>> = [];
    const repository = new CallRepository({
      contact: {
        findFirst: async (input: { where: Record<string, unknown> }) => {
          lookups.push(input.where);
          return contactInWorkspace ? { id: "contact-1" } : null;
        },
      },
      call: {
        updateMany: async (input: Record<string, unknown>) => {
          updates.push(input);
          return { count: 1 };
        },
      },
    } as never);
    return { repository, lookups, updates };
  }

  it("links a contact of the call's workspace to a call with none", async () => {
    for (const [ctx, scope] of [
      [
        { userId: "user-1", organizationId: "org-1" },
        { organizationId: "org-1" },
      ],
      [
        { userId: "user-1", organizationId: null },
        { userId: "user-1", organizationId: null },
      ],
    ] as const) {
      const { repository, lookups, updates } = build(true);
      assert.equal(
        await repository.attachContact(ctx, "call-1", "contact-1"),
        true,
      );
      assert.deepEqual(lookups, [
        { id: "contact-1", deletedAt: null, ...scope },
      ]);
      assert.deepEqual(updates, [
        {
          where: { id: "call-1", contactId: null, ...scope },
          data: { contactId: "contact-1" },
        },
      ]);
    }
  });

  it("never links a contact from another workspace", async () => {
    const { repository, updates } = build(false);
    assert.equal(
      await repository.attachContact(
        { userId: "user-1", organizationId: "org-1" },
        "call-1",
        "contact-2",
      ),
      false,
    );
    assert.deepEqual(updates, []);
  });
});

describe("CallRepository.recordLegCost", () => {
  function build(initial: { totalCost: number | null; costMeta: unknown }) {
    const state: Record<string, unknown> = { ...initial };
    const ops: string[] = [];
    const tx = {
      $queryRaw: async () => {
        ops.push("lock");
        return [];
      },
      call: {
        findUniqueOrThrow: async () => {
          ops.push("read");
          return { totalCost: state.totalCost, costMeta: state.costMeta };
        },
        update: async ({ data }: { data: Record<string, unknown> }) => {
          ops.push("update");
          Object.assign(state, data);
          return state;
        },
      },
    };
    const repository = new CallRepository({
      $transaction: (run: (t: typeof tx) => Promise<unknown>) => run(tx),
    } as never);
    return { repository, state, ops };
  }

  it("locks the row, then adds each leg once to the total", async () => {
    const { repository, state, ops } = build({
      totalCost: null,
      costMeta: null,
    });

    assert.equal(
      await repository.recordLegCost("call-1", "phone", 0.0125, { a: 1 }),
      true,
    );
    assert.equal(
      await repository.recordLegCost("call-1", "bridge", 0.0175, { b: 2 }),
      true,
    );

    assert.deepEqual(ops.slice(0, 2), ["lock", "read"]);
    assert.ok(Math.abs((state.totalCost as number) - 0.03) < 1e-9);
    assert.deepEqual(state.costMeta, {
      legs: { phone: { a: 1 }, bridge: { b: 2 } },
    });
  });

  it("ignores a redelivered leg", async () => {
    const { repository, state } = build({
      totalCost: 0.0125,
      costMeta: { legs: { phone: { a: 1 } } },
    });

    assert.equal(
      await repository.recordLegCost("call-1", "phone", 0.0125, { a: 1 }),
      false,
    );
    assert.equal(state.totalCost, 0.0125);
  });

  it("treats a row priced before per-leg costs as holding the legacy leg", async () => {
    const legacy = { total_cost: "0.005", ringeeComputedTotalCost: 0.0125 };
    const { repository, state } = build({
      totalCost: 0.0125,
      costMeta: legacy,
    });

    assert.equal(
      await repository.recordLegCost("call-1", "phone", 0.0125, {}, "phone"),
      false,
    );
    assert.equal(
      await repository.recordLegCost("call-1", "bridge", 0.0175, {}, "phone"),
      true,
    );
    assert.ok(Math.abs((state.totalCost as number) - 0.03) < 1e-9);
    assert.deepEqual((state.costMeta as Record<string, unknown>).legs, {
      bridge: {},
    });
  });
});
