import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { CallbackAgentKind, PrismaClient } from "@prisma/client";
import { CallRepository } from "./call.repository";
import {
  agentFilterExceptions,
  CallbackTaskRepository,
  type CountedCallbacks,
} from "./callback-task.repository";
import { DashboardRepository } from "./dashboard.repository";

/**
 * The history screens' AI voice agent filter on a real PostgreSQL (CALL-016):
 * which calls and callbacks are an agent's, every agent's, or only people's.
 * The `schedule_callback` callbacks name no agent and are told from a
 * person's callback on the same call by comparing ids in SQL, so only a real
 * database shows the attribution right. Opt in with
 * RINGEE_HISTORY_TEST_DATABASE_URL pointing at a local database whose name
 * ends in `_test`, built from the schema (`prisma db push` is enough).
 */
const url = process.env.RINGEE_HISTORY_TEST_DATABASE_URL;

describe(
  "history agent filter on disposable PostgreSQL",
  { skip: !url, timeout: 60_000 },
  () => {
    const prisma = new PrismaClient({ datasourceUrl: url });
    const calls = new CallRepository(prisma as never);
    const callbacks = new CallbackTaskRepository(prisma as never);
    const dashboard = new DashboardRepository(prisma as never);
    const adminId = randomUUID();
    const memberId = randomUUID();
    const outsiderId = randomUUID();
    const organizationId = randomUUID();
    const otherOrganizationId = randomUUID();
    const ctx = { userId: adminId, organizationId };
    // Ana's own personal workspace: the same person, another workspace.
    const personalCtx = { userId: adminId, organizationId: null };
    const pedro = randomUUID();
    const lucia = randomUUID();
    const contactId = randomUUID();
    const ids = {
      personCall: randomUUID(),
      webCall: randomUUID(),
      pedroCall: randomUUID(),
      unboundAgentCall: randomUUID(),
      pedroAgentCall: randomUUID(),
      personCallback: randomUUID(),
      personCallbackOnAgentCall: randomUUID(),
      memberCallbackOnAgentCall: randomUUID(),
      luciaCallback: randomUUID(),
      standaloneCallback: randomUUID(),
    };
    let accepted = false;

    const call = (
      id: string,
      userId: string,
      source: string | null,
      createdAt: string,
    ) => ({
      id,
      userId,
      organizationId,
      source,
      fromNumber: "+14155550142",
      toNumber: "+16175550133",
      direction: "outbound",
      createdAt: new Date(createdAt),
    });

    const callback = (
      id: string,
      userId: string,
      extra: Record<string, unknown> = {},
    ) => ({
      id,
      userId,
      organizationId,
      contactId,
      scheduledAt: new Date("2026-12-10T15:00:00Z"),
      ...extra,
    });

    before(async () => {
      const parsed = new URL(url!);
      assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname));
      assert.match(parsed.pathname, /_test$/);
      accepted = true;

      await prisma.user.createMany({
        data: [
          { id: adminId, firstName: "Ana" },
          { id: memberId, firstName: "Juan" },
          { id: outsiderId, firstName: "Olga" },
        ],
      });
      await prisma.organization.create({
        data: {
          id: organizationId,
          clerkId: `org_${organizationId}`,
          name: "Northwind Sales",
        },
      });
      await prisma.contact.create({
        data: {
          id: contactId,
          userId: adminId,
          organizationId,
          phoneNumber: "+16175550133",
        },
      });
      await prisma.aiVoiceAgent.createMany({
        data: [
          {
            id: pedro,
            userId: adminId,
            organizationId,
            name: "Pedro",
            type: "appointment_booking",
          },
          {
            id: lucia,
            userId: adminId,
            organizationId,
            name: "Lucía",
            type: "appointment_booking",
          },
        ],
      });
      await prisma.call.createMany({
        data: [
          // A person's call from before calls had a source.
          call(ids.personCall, memberId, null, "2026-12-08T10:00:00Z"),
          call(ids.webCall, memberId, "web", "2026-12-08T11:00:00Z"),
          call(
            ids.pedroCall,
            adminId,
            "ai_voice_agent",
            "2026-12-08T12:00:00Z",
          ),
          // Routed to an agent that never took it: an agent's call, nobody's.
          call(
            ids.unboundAgentCall,
            adminId,
            "ai_voice_agent",
            "2026-12-08T13:00:00Z",
          ),
        ],
      });
      await prisma.aiVoiceAgentCall.create({
        data: {
          id: ids.pedroAgentCall,
          agentId: pedro,
          userId: adminId,
          organizationId,
          callId: ids.pedroCall,
          contactId,
          fromNumber: "+14155550142",
          toNumber: "+16175550133",
        },
      });
      await prisma.callbackTask.createMany({
        data: [
          callback(ids.personCallback, memberId, { callId: ids.personCall }),
          // Pedro's own `schedule_callback`: its agent call's id (AGENT-014).
          callback(ids.pedroAgentCall, adminId, { callId: ids.pedroCall }),
          // Ana scheduled this one herself from Pedro's call.
          callback(ids.personCallbackOnAgentCall, adminId, {
            callId: ids.pedroCall,
          }),
          // And Juan this one, from the same call.
          callback(ids.memberCallbackOnAgentCall, memberId, {
            callId: ids.pedroCall,
          }),
          callback(ids.luciaCallback, adminId, {
            agentId: lucia,
            agentCallbackKind: CallbackAgentKind.agreed,
          }),
          callback(ids.standaloneCallback, memberId),
        ],
      });

      await prisma.organization.create({
        data: {
          id: otherOrganizationId,
          clerkId: `org_${otherOrganizationId}`,
          name: "Other Co",
        },
      });
      foreign.other = await seedWorkspace(
        { userId: outsiderId, organizationId: otherOrganizationId },
        "Otto",
      );
      foreign.personal = await seedWorkspace(
        { userId: adminId, organizationId: null },
        "Pía",
      );
      foreign.outsider = await seedWorkspace(
        { userId: outsiderId, organizationId: null },
        "Olga",
      );
    });

    type Seeded = Awaited<ReturnType<typeof seedWorkspace>>;
    const foreign = {} as Record<"other" | "personal" | "outsider", Seeded>;

    /**
     * Every organization call answered on 8 December as a sale. Each
     * analytics test sets it itself, so none depends on running after another.
     */
    const organizationCallsAnsweredAsSales = () =>
      prisma.call.updateMany({
        where: { organizationId },
        data: {
          startedAt: new Date("2026-12-08T12:00:00Z"),
          answeredAt: new Date("2026-12-08T12:00:01Z"),
          outcome: "sale",
        },
      });

    /**
     * Another workspace's agent, with an agent call, the agent's own
     * callback, a person's callback on that call, and a person's call.
     */
    async function seedWorkspace(
      owner: { userId: string; organizationId: string | null },
      agentName: string,
    ) {
      const seeded = {
        agent: randomUUID(),
        contact: randomUUID(),
        agentCall: randomUUID(),
        call: randomUUID(),
        personCall: randomUUID(),
        personCallback: randomUUID(),
      };
      await prisma.contact.create({
        data: { id: seeded.contact, ...owner, phoneNumber: "+16175550199" },
      });
      await prisma.aiVoiceAgent.create({
        data: {
          id: seeded.agent,
          ...owner,
          name: agentName,
          type: "appointment_booking",
        },
      });
      await prisma.call.createMany({
        data: [
          {
            id: seeded.call,
            ...owner,
            source: "ai_voice_agent",
            fromNumber: "+14155550142",
            toNumber: "+16175550199",
            direction: "outbound",
            createdAt: new Date("2026-12-08T14:00:00Z"),
          },
          {
            id: seeded.personCall,
            ...owner,
            source: "web",
            fromNumber: "+14155550142",
            toNumber: "+16175550199",
            direction: "outbound",
            createdAt: new Date("2026-12-08T15:00:00Z"),
          },
        ],
      });
      await prisma.aiVoiceAgentCall.create({
        data: {
          id: seeded.agentCall,
          agentId: seeded.agent,
          ...owner,
          callId: seeded.call,
          contactId: seeded.contact,
          fromNumber: "+14155550142",
          toNumber: "+16175550199",
        },
      });
      const at = new Date("2026-12-10T15:00:00Z");
      await prisma.callbackTask.createMany({
        data: [
          {
            id: seeded.agentCall,
            ...owner,
            contactId: seeded.contact,
            callId: seeded.call,
            scheduledAt: at,
          },
          {
            id: seeded.personCallback,
            ...owner,
            contactId: seeded.contact,
            callId: seeded.call,
            scheduledAt: at,
          },
        ],
      });
      return seeded;
    }

    after(async () => {
      if (accepted) {
        const people = { userId: { in: [adminId, memberId, outsiderId] } };
        await prisma.meeting.deleteMany({ where: people });
        await prisma.callbackTask.deleteMany({ where: people });
        await prisma.aiVoiceAgentCall.deleteMany({ where: people });
        await prisma.call.deleteMany({ where: people });
        await prisma.aiVoiceAgent.deleteMany({ where: people });
        await prisma.contact.deleteMany({ where: people });
        await prisma.organization.deleteMany({
          where: { id: { in: [organizationId, otherOrganizationId] } },
        });
        await prisma.user.deleteMany({
          where: { id: { in: [adminId, memberId, outsiderId] } },
        });
      }
      await prisma.$disconnect();
    });

    const callIds = async (aiAgent: Parameters<typeof agentFilter>[0]) =>
      (
        await calls.listByOwnerPaginated(ctx, {
          aiAgent: agentFilter(aiAgent),
          limit: 50,
        })
      ).data
        .map((row) => row.id)
        .sort();

    const callbackIds = async (aiAgent: Parameters<typeof agentFilter>[0]) =>
      (
        await callbacks.listForOwner(ctx, {
          aiAgent: agentFilter(aiAgent),
          limit: 50,
        })
      ).data
        .map((row) => row.id)
        .sort();

    function agentFilter(value: string) {
      return value === "any"
        ? ({ kind: "any" } as const)
        : value === "none"
          ? ({ kind: "none" } as const)
          : ({ kind: "agent", agentId: value } as const);
    }

    it("gives an agent its calls, every agent the ones they handled, and people the rest", async () => {
      assert.deepEqual(await callIds(pedro), [ids.pedroCall]);
      assert.deepEqual(await callIds(lucia), []);
      assert.deepEqual(
        await callIds("any"),
        [ids.pedroCall, ids.unboundAgentCall].sort(),
      );
      assert.deepEqual(
        await callIds("none"),
        [ids.personCall, ids.webCall].sort(),
      );
    });

    it("counts an agent's calls like a person's", async () => {
      const summary = await calls.summarizeHistory(ctx, {
        aiAgent: { kind: "agent", agentId: pedro },
      });
      assert.equal(summary.total, 1);
      assert.equal(summary.tabs.outbound, 1);
    });

    it("offers the agents in the calls the viewer may see", async () => {
      const options = await calls.historyFilterOptions(
        ctx,
        {},
        { includeUsers: true },
      );
      assert.deepEqual(options.agents, [{ id: pedro, name: "Pedro" }]);
      assert.deepEqual(
        await calls.historyAgentOptions(ctx, { userId: memberId }),
        [],
      );
    });

    it("walks the call detail within the agent filter", async () => {
      const navigation = await calls.findNavigationForOwner(ctx, ids.webCall, {
        aiAgent: { kind: "none" },
      });
      assert.deepEqual(navigation, {
        previousId: null,
        nextId: ids.personCall,
        position: 1,
        total: 2,
      });
      assert.equal(
        await calls.findNavigationForOwner(ctx, ids.webCall, {
          aiAgent: { kind: "agent", agentId: pedro },
        }),
        null,
      );
    });

    it("gives an agent the callbacks it places, and people the ones they owe", async () => {
      assert.deepEqual(await callbackIds(pedro), [ids.pedroAgentCall]);
      assert.deepEqual(await callbackIds(lucia), [ids.luciaCallback]);
      assert.deepEqual(
        await callbackIds("any"),
        [ids.pedroAgentCall, ids.luciaCallback].sort(),
      );
      assert.deepEqual(
        await callbackIds("none"),
        [
          ids.personCallback,
          ids.personCallbackOnAgentCall,
          ids.memberCallbackOnAgentCall,
          ids.standaloneCallback,
        ].sort(),
      );
    });

    it("keeps a member's callback on an agent's call theirs when narrowed to them", async () => {
      const juan = (aiAgent: Parameters<typeof agentFilter>[0]) =>
        callbacks.listForOwner(ctx, {
          userId: memberId,
          aiAgent: agentFilter(aiAgent),
          limit: 50,
        });
      assert.deepEqual(
        (await juan("none")).data.map((row) => row.id).sort(),
        [
          ids.personCallback,
          ids.memberCallbackOnAgentCall,
          ids.standaloneCallback,
        ].sort(),
      );
      assert.deepEqual((await juan(pedro)).data, []);
      const summary = await callbacks.summarizeHistory(ctx, {
        userId: memberId,
        aiAgent: { kind: "agent", agentId: pedro },
      });
      assert.equal(summary.total, 0);
    });

    it("tells a person's callback from the agent's within a period too", async () => {
      const day = {
        scheduledFrom: new Date("2026-12-10T00:00:00Z"),
        scheduledTo: new Date("2026-12-10T23:59:59.999Z"),
      };
      const people = await callbacks.summarizeHistory(ctx, {
        ...day,
        aiAgent: { kind: "none" },
      });
      assert.equal(people.total, 4);
      const mine = await callbacks.listForOwner(ctx, {
        ...day,
        aiAgent: { kind: "agent", agentId: pedro },
      });
      assert.deepEqual(
        mine.data.map((row) => row.id),
        [ids.pedroAgentCall],
      );
      const later = await callbacks.summarizeHistory(ctx, {
        scheduledFrom: new Date("2026-12-11T00:00:00Z"),
        aiAgent: { kind: "none" },
      });
      assert.equal(later.total, 0);
    });

    it("counts and offers callbacks by the agent that places them", async () => {
      const summary = await callbacks.summarizeHistory(ctx, {
        aiAgent: { kind: "none" },
      });
      assert.equal(summary.total, 4);
      const options = await callbacks.historyFilterOptions(
        ctx,
        {},
        { includeUsers: true },
      );
      assert.deepEqual(options.agents, [
        { id: lucia, name: "Lucía" },
        { id: pedro, name: "Pedro" },
      ]);
      const mine = await callbacks.historyFilterOptions(
        ctx,
        { userId: memberId },
        { includeUsers: false },
      );
      assert.deepEqual(mine.agents, []);
    });

    it("never lets another workspace in — not another organization, not the same person's own", async () => {
      const outside = Object.values(foreign);
      const theirCalls: string[] = outside.flatMap((w) => [
        w.call,
        w.personCall,
      ]);
      const theirCallbacks: string[] = outside.flatMap((w) => [
        w.agentCall,
        w.personCallback,
      ]);
      for (const filter of ["any", "none", pedro]) {
        for (const id of await callIds(filter))
          assert.ok(!theirCalls.includes(id), `call ${id} under ${filter}`);
        for (const id of await callbackIds(filter))
          assert.ok(
            !theirCallbacks.includes(id),
            `callback ${id} under ${filter}`,
          );
      }
      // Another workspace's agent matches nothing here.
      assert.deepEqual(await callIds(foreign.other.agent), []);
      assert.deepEqual(await callbackIds(foreign.personal.agent), []);
      const callOptions = await calls.historyFilterOptions(
        ctx,
        {},
        { includeUsers: true },
      );
      assert.deepEqual(
        callOptions.agents.map((agent) => agent.name),
        ["Pedro"],
      );
      const callbackOptions = await callbacks.historyFilterOptions(
        ctx,
        {},
        { includeUsers: true },
      );
      assert.deepEqual(
        callbackOptions.agents.map((agent) => agent.name),
        ["Lucía", "Pedro"],
      );
      assert.equal(
        (await callbacks.summarizeHistory(ctx, { aiAgent: { kind: "any" } }))
          .total,
        2,
      );
    });

    it("gives the personal workspace only its own records", async () => {
      const mine = foreign.personal;
      assert.deepEqual(
        (
          await calls.listByOwnerPaginated(personalCtx, {
            aiAgent: { kind: "any" },
          })
        ).data.map((row) => row.id),
        [mine.call],
      );
      assert.deepEqual(
        (
          await callbacks.listForOwner(personalCtx, {
            aiAgent: { kind: "agent", agentId: mine.agent },
          })
        ).data.map((row) => row.id),
        [mine.agentCall],
      );
      assert.deepEqual(
        (
          await callbacks.listForOwner(personalCtx, {
            aiAgent: { kind: "none" },
          })
        ).data.map((row) => row.id),
        [mine.personCallback],
      );
      assert.deepEqual(
        (
          await callbacks.historyFilterOptions(
            personalCtx,
            {},
            { includeUsers: false },
          )
        ).agents.map((agent) => agent.name),
        ["Pía"],
      );
    });

    it("applies the same AI agent filter to KPI, trend and hour queries", async () => {
      await organizationCallsAnsweredAsSales();
      const analytics = {
        ...ctx,
        scope: "organization" as const,
        isOrgAdmin: true,
        dateRange: {
          start: new Date("2026-12-08T00:00:00Z"),
          end: new Date("2026-12-09T00:00:00Z"),
        },
      };
      for (const [agent, count] of [
        ["any", 2],
        ["none", 2],
        [pedro, 1],
        [foreign.other.agent, 0],
      ] as const) {
        const filter = { ...analytics, aiAgent: agentFilter(agent) };
        const [kpis, trend, hours] = await Promise.all([
          dashboard.getKpis(filter),
          dashboard.getOutcomesOverTime(filter),
          dashboard.getBestTimeOfDay(filter),
        ]);
        assert.equal(kpis.totalCalls, count);
        assert.equal(kpis.answeredCalls, count);
        assert.equal(kpis.answerRate, count ? 100 : 0);
        assert.equal(
          trend.data.reduce((total, bucket) => total + bucket.sales, 0),
          count,
        );
        assert.equal(
          hours.reduce((total, hour) => total + hour.total, 0),
          count,
        );
      }
      const memberFilter = {
        ...analytics,
        userId: memberId,
        isOrgAdmin: false,
        aiAgent: agentFilter("any"),
      };
      assert.equal((await dashboard.getKpis(memberFilter)).totalCalls, 0);
      assert.deepEqual(
        (await dashboard.getOutcomesOverTime(memberFilter)).data,
        [],
      );
    });

    it("counts the KPIs' callbacks by who places them, like the Callbacks screen", async () => {
      const analytics = {
        ...ctx,
        scope: "organization" as const,
        isOrgAdmin: true,
        dateRange: {
          start: new Date("2026-12-10T00:00:00Z"),
          end: new Date("2026-12-10T23:59:59.999Z"),
        },
      };
      for (const [agent, count] of [
        [pedro, 1],
        [lucia, 1],
        ["any", 2],
        ["none", 4],
      ] as const) {
        const kpis = await dashboard.getKpis({
          ...analytics,
          aiAgent: agentFilter(agent),
        });
        assert.equal(kpis.callbacksScheduled, count, agent);
      }
      // Juan's own view: his callback on Pedro's call stays his.
      const juan = { ...analytics, userId: memberId, isOrgAdmin: false };
      for (const [agent, count] of [
        ["none", 3],
        [pedro, 0],
      ] as const) {
        const kpis = await dashboard.getKpis({
          ...juan,
          aiAgent: agentFilter(agent),
        });
        assert.equal(kpis.callbacksScheduled, count, agent);
      }
    });

    it("counts a callback from the same snapshot as its attribution exceptions", async () => {
      const lateId = randomUUID();
      const writer = new PrismaClient({ datasourceUrl: url });
      const instrumented = prisma.$extends({
        query: {
          async $queryRaw({ args, query }) {
            const rows = await query(args);
            await writer.callbackTask.create({
              data: callback(lateId, memberId, { callId: ids.pedroCall }),
            });
            return rows;
          },
        },
      });
      try {
        const kpis = await new DashboardRepository(
          instrumented as never,
        ).getKpis({
          ...ctx,
          isOrgAdmin: true,
          aiAgent: agentFilter(pedro),
          dateRange: {
            start: new Date("2026-12-10T00:00:00Z"),
            end: new Date("2026-12-10T23:59:59.999Z"),
          },
        });
        assert.ok(
          await writer.callbackTask.findUnique({ where: { id: lateId } }),
        );
        assert.equal(kpis.callbacksScheduled, 1);
      } finally {
        await writer.callbackTask.deleteMany({ where: { id: lateId } });
        await writer.$disconnect();
      }
    });

    it("compares both date bounds in UTC even when the PostgreSQL session does not", async () => {
      await organizationCallsAnsweredAsSales();
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL TIME ZONE 'America/New_York'`;
        const utcAnalytics = new DashboardRepository(tx as never);
        const filtered = {
          ...ctx,
          isOrgAdmin: true,
          dateRange: {
            start: new Date("2026-12-08T12:00:00Z"),
            end: new Date("2026-12-08T12:00:00Z"),
          },
        };
        const [trend, hours, agents] = await Promise.all([
          utcAnalytics.getOutcomesOverTime(filtered),
          utcAnalytics.getBestTimeOfDay(filtered),
          utcAnalytics.getAgentPerformance(filtered),
        ]);
        assert.equal(trend.data[0]?.sales, 4);
        assert.equal(hours[12]?.total, 4);
        assert.equal(
          agents.reduce((sum, row) => sum + row.totalCalls, 0),
          4,
        );
      });
    });

    it("restricts every block to one outcome", async () => {
      await organizationCallsAnsweredAsSales();
      const analytics = {
        ...ctx,
        scope: "organization" as const,
        isOrgAdmin: true,
        dateRange: {
          start: new Date("2026-12-08T00:00:00Z"),
          end: new Date("2026-12-09T00:00:00Z"),
        },
      };
      for (const [outcome, count] of [
        ["sale", 4],
        ["interested", 0],
      ] as const) {
        const filtered = { ...analytics, outcome };
        const [kpis, byOutcome, trend, hours, agents] = await Promise.all([
          dashboard.getKpis(filtered),
          dashboard.getCallsByOutcome(filtered),
          dashboard.getOutcomesOverTime(filtered),
          dashboard.getBestTimeOfDay(filtered),
          dashboard.getAgentPerformance(filtered),
        ]);
        assert.equal(kpis.totalCalls, count, outcome);
        assert.equal(kpis.sales, count, outcome);
        assert.equal(kpis.interested, 0, outcome);
        assert.equal(
          byOutcome.reduce((total, row) => total + row.count, 0),
          count,
          outcome,
        );
        assert.equal(
          trend.data.reduce((total, bucket) => total + bucket.sales, 0),
          count,
          outcome,
        );
        assert.equal(
          hours.reduce((total, hour) => total + hour.total, 0),
          count,
          outcome,
        );
        assert.equal(
          agents.reduce((total, row) => total + row.totalCalls, 0),
          count,
          outcome,
        );
      }
    });

    it("holds only the caller's own row in a personal view of the per-member table", async () => {
      await organizationCallsAnsweredAsSales();
      await prisma.call.updateMany({
        where: {
          id: { in: [foreign.personal.call, foreign.personal.personCall] },
        },
        data: { startedAt: new Date("2026-12-08T14:00:00Z") },
      });
      const analytics = {
        ...ctx,
        isOrgAdmin: true,
        dateRange: {
          start: new Date("2026-12-08T00:00:00Z"),
          end: new Date("2026-12-09T00:00:00Z"),
        },
      };
      const personal = await dashboard.getAgentPerformance({
        ...analytics,
        scope: "personal",
      });
      assert.deepEqual(
        personal.map((row) => [row.userId, row.totalCalls]),
        [[adminId, 2]],
      );
      const organization = await dashboard.getAgentPerformance({
        ...analytics,
        scope: "organization",
      });
      assert.deepEqual(
        organization.map((row) => [row.userId, row.totalCalls]).sort(),
        [
          [adminId, 2],
          [memberId, 2],
        ].sort(),
      );
    });

    it("limits linked meetings and callbacks in a member's call detail", async () => {
      const linked = {
        organizationId,
        contactId,
        callId: ids.personCall,
        scheduledAt: new Date("2026-12-10T15:00:00Z"),
      };
      const myMeetingId = randomUUID();
      await prisma.callbackTask.create({
        data: { ...linked, userId: adminId },
      });
      await prisma.meeting.createMany({
        data: [
          { ...linked, id: myMeetingId, userId: memberId, duration: 30 },
          { ...linked, userId: adminId, duration: 30 },
        ],
      });

      const mine = await calls.findEventDetailForOwner(
        { userId: memberId, organizationId },
        linked.callId,
        memberId,
      );
      assert.deepEqual(
        mine?.callbacks.map(({ id }) => id),
        [ids.personCallback],
      );
      assert.deepEqual(
        mine?.meetings.map(({ id }) => id),
        [myMeetingId],
      );

      const workspace = await calls.findEventDetailForOwner(ctx, linked.callId);
      assert.equal(workspace?.callbacks.length, 2);
      assert.equal(workspace?.meetings.length, 2);

      // A teammate's call reads as missing to the member, not to an admin.
      assert.equal(
        await calls.findEventDetailForOwner(
          { userId: memberId, organizationId },
          ids.pedroCall,
          memberId,
        ),
        null,
      );
      assert.ok(await calls.findEventDetailForOwner(ctx, ids.pedroCall));
    });

    it("keeps callbacks a count leaves out from using up the exception limit", async () => {
      await organizationCallsAnsweredAsSales();
      const cancelled = randomUUID();
      const open = randomUUID();
      const onPedroCall = {
        callId: ids.pedroCall,
        scheduledAt: new Date("2026-12-12T15:00:00Z"),
      };
      await prisma.callbackTask.createMany({
        data: [
          callback(cancelled, adminId, {
            ...onPedroCall,
            status: "cancelled",
          }),
          callback(open, adminId, onPedroCall),
        ],
      });
      try {
        const exceptions = async (counted: CountedCallbacks) =>
          (
            await agentFilterExceptions(
              prisma as never,
              ctx,
              {
                aiAgent: agentFilter(pedro),
                scheduledFrom: new Date("2026-12-12T00:00:00Z"),
                scheduledTo: new Date("2026-12-12T23:59:59.999Z"),
              },
              counted,
            )
          ).sort();
        assert.deepEqual(await exceptions({}), [cancelled, open].sort());
        assert.deepEqual(await exceptions({ notCancelled: true }), [open]);
        assert.deepEqual(await exceptions({ campaignId: randomUUID() }), []);
        assert.deepEqual(
          await exceptions({ campaignId: null }),
          [cancelled, open].sort(),
        );
        assert.deepEqual(
          await exceptions({ callOutcome: "sale" }),
          [cancelled, open].sort(),
        );
        assert.deepEqual(await exceptions({ callOutcome: "interested" }), []);
      } finally {
        await prisma.callbackTask.deleteMany({
          where: { id: { in: [cancelled, open] } },
        });
      }
    });
  },
);
