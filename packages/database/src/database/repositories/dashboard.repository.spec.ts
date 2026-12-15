/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import {
  AgentFilterTooBroadError,
  callbackAgentWhere,
} from "./callback-task.repository";
import { DashboardRepository } from "./dashboard.repository";

const range = {
  start: new Date("2026-10-01T00:00:00Z"),
  end: new Date("2026-10-21T23:59:59Z"),
};
const admin = {
  userId: "u1",
  organizationId: "o1",
  isOrgAdmin: true,
  scope: "organization" as const,
  dateRange: range,
};

/**
 * A Prisma stand-in that records every query a dashboard block issues. The
 * exception query of an agent filter answers `exceptionIds`.
 */
function recorder(exceptionIds: string[] = []) {
  const queries: { model: string; args: any }[] = [];
  const raw: Prisma.Sql[] = [];
  const transactions: {
    isolationLevel: Prisma.TransactionIsolationLevel;
    reads: string[];
  }[] = [];
  const record = (model: string, result: unknown) => async (args: any) => {
    queries.push({ model, args });
    return result;
  };
  const callbackCount = record("callbackTask.count", 0);
  const queryRaw = async (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => {
    const sql = Prisma.sql(strings, ...values);
    raw.push(sql);
    return sql.sql.includes('FROM "CallbackTask" cb')
      ? exceptionIds.map((id) => ({ id }))
      : [];
  };
  const prisma = {
    call: {
      count: record("call.count", 0),
      aggregate: record("call.aggregate", { _avg: { durationSeconds: null } }),
      groupBy: record("call.groupBy", []),
    },
    meeting: { count: record("meeting.count", 0) },
    callbackTask: { count: callbackCount },
    $queryRaw: queryRaw,
    $transaction: async (
      run: (tx: {
        $queryRaw: typeof queryRaw;
        callbackTask: { count: typeof callbackCount };
      }) => Promise<unknown>,
      { isolationLevel }: { isolationLevel: Prisma.TransactionIsolationLevel },
    ) => {
      const reads: string[] = [];
      transactions.push({ isolationLevel, reads });
      return run({
        $queryRaw: (...args) => {
          reads.push("exceptions");
          return queryRaw(...args);
        },
        callbackTask: {
          count: (args) => {
            reads.push("count");
            return callbackCount(args);
          },
        },
      });
    },
  };
  return {
    repo: new DashboardRepository(prisma as never),
    queries,
    raw,
    transactions,
  };
}

const countsOfOneOutcome = (queries: { model: string; args: any }[]) =>
  queries.filter(
    (q) => q.model === "call.count" && q.args.where.AND?.[1]?.outcome,
  );

describe("dashboard blocks under an outcome filter", () => {
  it("keeps the outcome on every KPI count, meetings and callbacks included", async () => {
    const { repo, queries } = recorder();
    await repo.getKpis({ ...admin, outcome: "interested" });

    // Each outcome's count keeps the filter: the other outcomes count zero.
    const perOutcome = countsOfOneOutcome(queries);
    assert.equal(perOutcome.length, 10);
    for (const q of perOutcome) {
      assert.equal(q.args.where.AND[0].outcome, "interested");
    }
    // Meetings and callbacks count when scheduled from such a call.
    for (const model of ["meeting.count", "callbackTask.count"]) {
      assert.deepEqual(
        queries.find((q) => q.model === model)!.args.where.AND,
        [{ call: { is: { outcome: "interested" } } }],
        model,
      );
    }
  });

  it("leaves every KPI count whole without an outcome", async () => {
    const { repo, queries, raw, transactions } = recorder();
    await repo.getKpis(admin);
    for (const q of countsOfOneOutcome(queries)) {
      assert.equal(q.args.where.AND[0].outcome, undefined);
    }
    for (const model of ["meeting.count", "callbackTask.count"]) {
      assert.equal(
        queries.find((q) => q.model === model)!.args.where.AND,
        undefined,
        model,
      );
    }
    assert.equal(raw.length, 0, "no agent filter, no exception query");
    assert.deepEqual(transactions, [], "the unfiltered count is a single read");
  });

  it("restricts the breakdown, the trend, the hours and the table to it", async () => {
    const read = async (ctx: typeof admin & { outcome?: string }) => {
      const recorded = recorder();
      await recorded.repo.getCallsByOutcome(ctx);
      await recorded.repo.getOutcomesOverTime(ctx);
      await recorded.repo.getBestTimeOfDay(ctx);
      await recorded.repo.getAgentPerformance(ctx);
      return recorded;
    };

    const filtered = await read({ ...admin, outcome: "sale" });
    assert.equal(
      filtered.queries.find((q) => q.model === "call.groupBy")!.args.where
        .outcome,
      "sale",
    );
    assert.equal(filtered.raw.length, 3);
    for (const sql of filtered.raw) {
      assert.match(sql.sql, /outcome = \?::"CallOutcome"/);
      assert.ok(sql.values.includes("sale"));
    }

    const whole = await read(admin);
    assert.deepEqual(
      whole.queries.find((q) => q.model === "call.groupBy")!.args.where.outcome,
      { not: null },
    );
    for (const sql of whole.raw) {
      assert.doesNotMatch(sql.sql, /"CallOutcome"/);
    }
  });
});

describe("the per-member table follows the scope", () => {
  it("holds a personal view's own row, an administrator's included", async () => {
    for (const ctx of [
      { ...admin, scope: "personal" as const },
      {
        userId: "u1",
        organizationId: null,
        isOrgAdmin: false,
        scope: "personal" as const,
        dateRange: range,
      },
    ]) {
      const { repo, raw } = recorder();
      await repo.getAgentPerformance(ctx);
      assert.equal(raw.length, 1);
      assert.match(raw[0]!.sql, /c\."userId" = \?::uuid/);
      assert.match(raw[0]!.sql, /c\."organizationId" IS NULL/);
      assert.ok(raw[0]!.values.includes("u1"));
      assert.ok(!raw[0]!.values.includes("o1"));
    }
  });

  it("gives an organization's table to its administrators only", async () => {
    const whole = recorder();
    await whole.repo.getAgentPerformance(admin);
    assert.match(whole.raw[0]!.sql, /c\."organizationId" = \?::uuid/);
    assert.ok(whole.raw[0]!.values.includes("o1"));
    assert.doesNotMatch(whole.raw[0]!.sql, /c\."userId" = /);

    const narrowed = recorder();
    await narrowed.repo.getAgentPerformance({ ...admin, filterMemberId: "m1" });
    assert.match(narrowed.raw[0]!.sql, /c\."userId" = \?::uuid/);
    assert.ok(narrowed.raw[0]!.values.includes("m1"));

    const member = recorder();
    assert.deepEqual(
      await member.repo.getAgentPerformance({ ...admin, isOrgAdmin: false }),
      [],
    );
    assert.equal(member.raw.length, 0);
  });
});

describe("the KPIs' callbacks under an AI voice agent filter (CALL-016)", () => {
  it("counts the callbacks the agent places, never a person's on its call", async () => {
    const aiAgent = { kind: "agent", agentId: "a1" } as const;
    const { repo, queries, raw, transactions } = recorder(["cb-person"]);
    await repo.getKpis({
      ...admin,
      isOrgAdmin: false,
      aiAgent,
      outcome: "interested",
    });

    assert.deepEqual(
      queries.find((q) => q.model === "callbackTask.count")!.args.where.AND,
      [
        callbackAgentWhere(aiAgent, ["cb-person"]),
        { call: { is: { outcome: "interested" } } },
      ],
    );
    assert.deepEqual(transactions, [
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        reads: ["exceptions", "count"],
      },
    ]);
    // Told apart within the count's own workspace, member, agent and period.
    const exceptions = raw.find((sql) =>
      sql.sql.includes('FROM "CallbackTask" cb'),
    )!;
    assert.match(exceptions.sql, /cb\."organizationId" = \?::uuid/);
    assert.match(exceptions.sql, /cb\."userId" = \?::uuid/);
    assert.match(exceptions.sql, /ac\."agentId" = \?::uuid/);
    for (const value of ["o1", "u1", "a1", range.start, range.end]) {
      assert.ok(exceptions.values.includes(value), String(value));
    }
    // And only among the callbacks it counts: none cancelled, the outcome's.
    assert.match(exceptions.sql, /cb\."status" <> \?::"CallbackStatus"/);
    assert.match(exceptions.sql, /c\."outcome" = \?::"CallOutcome"/);
    for (const value of ["cancelled", "interested"]) {
      assert.ok(exceptions.values.includes(value), value);
    }
  });

  it("tells apart only the callbacks of the campaign the KPIs count", async () => {
    const aiAgent = { kind: "any" } as const;
    const campaignSql = async (campaignId: string) => {
      const { repo, raw } = recorder();
      await repo.getKpis({ ...admin, aiAgent, campaignId });
      return raw.find((sql) => sql.sql.includes('FROM "CallbackTask" cb'))!;
    };
    const one = await campaignSql("c1");
    assert.match(one.sql, /cl\."campaignId" = \?::uuid/);
    assert.ok(one.values.includes("c1"));
    const none = await campaignSql("none");
    assert.match(none.sql, /cb\."campaignLeadId" IS NULL/);
    assert.doesNotMatch(none.sql, /cl\."campaignId"/);
  });

  it("counts a person's callback on an agent's call as a person's", async () => {
    const { repo, queries } = recorder(["cb-person"]);
    await repo.getKpis({ ...admin, aiAgent: { kind: "none" } });
    assert.deepEqual(
      queries.find((q) => q.model === "callbackTask.count")!.args.where.AND,
      [callbackAgentWhere({ kind: "none" }, ["cb-person"])],
    );
  });

  it("refuses a period with more such callbacks than it tells apart", async () => {
    const { repo, queries, transactions } = recorder(
      Array.from({ length: 20_001 }, (_, i) => `cb-${i}`),
    );
    await assert.rejects(
      repo.getKpis({ ...admin, aiAgent: { kind: "any" } }),
      AgentFilterTooBroadError,
    );
    assert.equal(queries.length, 0, "nothing is counted on a guess");
    assert.deepEqual(transactions, [
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        reads: ["exceptions"],
      },
    ]);
  });
});
