/// <reference types="node" />
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { performance } from "node:perf_hooks";
import { Prisma, PrismaClient, type CampaignLead } from "@prisma/client";
import { CampaignLeadRepository } from "./campaign-lead.repository";
import {
  CallAttemptRepository,
  type CampaignDialScheduleRead,
} from "./call-attempt.repository";

// Explicit local socket only. Never use DATABASE_URL or a shared database.
const socket = process.env.RINGEE_DIALER_TEST_PG_SOCKET;
const options = { skip: !socket };
const selection = {
  version: "test-data-v1",
  eligibleTimezones: ["America/Los_Angeles"],
};

function gate<T>() {
  let release!: (value: T) => void;
  const wait = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

async function waitForGate<T>(signal: Promise<T>, actor: Promise<unknown>) {
  let timer!: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([
      signal,
      actor.then(() => {
        throw new Error("Actor settled before signaling its gate");
      }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Gate timed out")), 2_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function waitForBlocker(
  prisma: PrismaClient,
  waiter: number,
  blocker: number,
) {
  const deadline = Date.now() + 2_000;
  while (true) {
    const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
      SELECT ${blocker}::int = ANY(pg_blocking_pids(${waiter}::int)) AS blocked`;
    if (state.blocked) return;
    assert.ok(
      Date.now() < deadline,
      `backend ${waiter} must wait for ${blocker}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function database(
  run: (fixture: Awaited<ReturnType<typeof setup>>) => Promise<void>,
  beforeMigration?: Parameters<typeof setup>[2],
) {
  assert.ok(
    socket &&
      (socket.startsWith("/private/tmp/") || socket.startsWith("/tmp/")),
  );
  const schema = `campaign_tz_${randomUUID().replace(/-/g, "")}`;
  const prisma = new PrismaClient({
    datasourceUrl: `postgresql://${userInfo().username}@localhost:55445/postgres?host=${encodeURIComponent(socket)}&schema=${schema}`,
  });
  try {
    await run(await setup(prisma, schema, beforeMigration));
  } finally {
    try {
      await prisma.$executeRawUnsafe(
        `DROP SCHEMA IF EXISTS "${schema}" CASCADE`,
      );
    } finally {
      await prisma.$disconnect();
    }
  }
}

async function setup(
  prisma: PrismaClient,
  schema: string,
  beforeMigration?: (
    prisma: PrismaClient,
    campaignId: string,
    organizationId: string,
  ) => Promise<void>,
) {
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const campaignId = randomUUID();
  const organizationId = randomUUID();
  for (const sql of [
    `CREATE TYPE "${schema}"."CampaignLeadStatus" AS ENUM ('pending','queued','locked','dialing','in_call','wrap_up','dispositioned','scheduled','completed','dnc','exhausted')`,
    `CREATE TYPE "${schema}"."CallAttemptStatus" AS ENUM ('created','dialing','ringing','answered','in_call','ended','dispositioned')`,
    `CREATE TABLE "${schema}"."Campaign" (id uuid PRIMARY KEY, status text NOT NULL DEFAULT 'active', "organizationId" uuid, timezone text NOT NULL DEFAULT 'America/New_York', "workStartMin" integer NOT NULL DEFAULT 540, "workEndMin" integer NOT NULL DEFAULT 1020, "workDays" integer[] NOT NULL DEFAULT ARRAY[1,2,3,4,5], "qualificationSettings" jsonb)`,
    `CREATE TABLE "${schema}"."Contact" (id uuid PRIMARY KEY, "phoneNumber" text NOT NULL, "organizationId" uuid, "deletedAt" timestamp(3))`,
    `CREATE TABLE "${schema}"."DNCEntry" (id uuid PRIMARY KEY, "phoneNumber" text, "organizationId" uuid)`,
    `CREATE TABLE "${schema}"."PendingAction" (id uuid PRIMARY KEY, "organizationId" uuid, "contactId" uuid)`,
    `CREATE TABLE "${schema}"."PendingActionFollowUp" (id uuid PRIMARY KEY, "pendingActionId" uuid, state text)`,
    `CREATE TABLE "${schema}"."AgentSession" (id uuid PRIMARY KEY, "campaignId" uuid, "organizationId" uuid, "userId" uuid, status text, "currentLeadId" uuid, "startedAt" timestamp(3), "reservedAt" timestamp(3))`,
    `CREATE TABLE "${schema}"."CallAttempt" (id uuid PRIMARY KEY, "campaignId" uuid, "campaignLeadId" uuid, "agentSessionId" uuid, "agentUserId" uuid, status "${schema}"."CallAttemptStatus", "callId" uuid, "sessionStartedAt" timestamp(3), "sessionReservedAt" timestamp(3), "initiatedAt" timestamp(3), "updatedAt" timestamp(3))`,
    `CREATE TABLE "${schema}"."CampaignLead" (id uuid PRIMARY KEY, "campaignId" uuid NOT NULL, "contactId" uuid NOT NULL, "listId" uuid, "userId" uuid, status "${schema}"."CampaignLeadStatus" NOT NULL DEFAULT 'queued', priority integer NOT NULL DEFAULT 0, attempts integer NOT NULL DEFAULT 0, "lastCallAt" timestamp(3), "nextCallAt" timestamp(3), "deadAt" timestamp(3), "lockedBy" uuid, "lockedAt" timestamp(3), metadata jsonb, "createdAt" timestamp(3) NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC'), "updatedAt" timestamp(3) NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC'), UNIQUE ("campaignId","contactId"))`,
  ])
    await prisma.$executeRawUnsafe(sql);
  // An existing campaign before the real migration gets the default false.
  await prisma.$executeRaw`INSERT INTO "Campaign" (id, "organizationId") VALUES (${campaignId}::uuid, ${organizationId}::uuid)`;
  await beforeMigration?.(prisma, campaignId, organizationId);
  const migration = readFileSync(
    resolve(
      __dirname,
      "../../../prisma/migrations-pending/20261129120000_campaign_lead_local_timezone/migration.sql",
    ),
    "utf8",
  );
  for (const statement of migration
    .replace(/^\s*--.*$/gm, "")
    .split(";")
    .filter((sql) => sql.trim()))
    await prisma.$executeRawUnsafe(statement);
  await prisma.$executeRaw`CREATE INDEX ON "CampaignLead" ("campaignId",status,priority,"nextCallAt")`;
  const hydrate = async ({ where }: { where: { id: string } }) => {
    const [lead] = await prisma.$queryRaw<
      Array<CampaignLead & { contact: { id: string; phoneNumber: string } }>
    >`
      SELECT lead.*, jsonb_build_object('id', contact.id, 'phoneNumber', contact."phoneNumber") AS contact
      FROM "CampaignLead" lead JOIN "Contact" contact ON contact.id = lead."contactId" WHERE lead.id = ${where.id}::uuid`;
    return lead;
  };
  const repo = new CampaignLeadRepository({
    $queryRaw: prisma.$queryRaw.bind(prisma),
    campaignLead: {
      findUnique: hydrate,
      updateMany: prisma.campaignLead.updateMany.bind(prisma.campaignLead),
      count: prisma.campaignLead.count.bind(prisma.campaignLead),
    },
  } as never);
  async function lead(
    phone: string,
    params: {
      timezone?: string | null;
      version?: string | null;
      sourcePhone?: string;
      campaign?: string;
      contactId?: string;
    } = {},
  ) {
    const contactId = params.contactId ?? randomUUID();
    const id = randomUUID();
    await prisma.$executeRaw`INSERT INTO "Contact" (id,"phoneNumber","organizationId") VALUES (${contactId}::uuid, ${phone},${organizationId}::uuid) ON CONFLICT DO NOTHING`;
    await prisma.$executeRaw`INSERT INTO "CampaignLead" (id,"campaignId","contactId","phoneTimezone","phoneTimezoneVersion","phoneTimezonePhone")
      VALUES (${id}::uuid,${params.campaign ?? campaignId}::uuid,${contactId}::uuid,${params.timezone ?? null},${params.version === undefined ? selection.version : params.version},${params.sourcePhone ?? phone})`;
    return { id, contactId };
  }
  async function assignment() {
    const row = await lead("+12125551234", { timezone: "America/New_York" });
    const sessionId = randomUUID();
    const userId = randomUUID();
    const attemptId = randomUUID();
    const startedAt = new Date("2026-11-30T15:00:00Z");
    const reservedAt = new Date("2026-11-30T15:00:01Z");
    const held = await repo.lockNextLead(
      campaignId,
      sessionId,
      3,
      organizationId,
    );
    assert.equal(held?.id, row.id);
    await prisma.$executeRaw`INSERT INTO "AgentSession" (id,"campaignId","organizationId","userId",status,"currentLeadId","startedAt","reservedAt") VALUES (${sessionId}::uuid,${campaignId}::uuid,${organizationId}::uuid,${userId}::uuid,'dialing',${row.id}::uuid,${startedAt}::timestamptz AT TIME ZONE 'UTC',${reservedAt}::timestamptz AT TIME ZONE 'UTC')`;
    await prisma.$executeRaw`INSERT INTO "CallAttempt" (id,"campaignId","campaignLeadId","agentSessionId","agentUserId",status,"sessionStartedAt","sessionReservedAt") VALUES (${attemptId}::uuid,${campaignId}::uuid,${row.id}::uuid,${sessionId}::uuid,${userId}::uuid,'dialing',${startedAt}::timestamptz AT TIME ZONE 'UTC',${reservedAt}::timestamptz AT TIME ZONE 'UTC')`;
    const expected: CampaignDialScheduleRead = {
      attemptId,
      campaignId,
      campaignLeadId: row.id,
      agentSessionId: sessionId,
      sessionStartedAt: startedAt,
      reservedAt,
      leadLockedAt: held!.lockedAt,
      states: ["dialing"],
    };
    return {
      ctx: { userId, organizationId },
      expected,
      contactId: row.contactId,
      attempts: new CallAttemptRepository(prisma as never),
    };
  }
  return {
    prisma,
    repo,
    schema,
    campaignId,
    organizationId,
    lead,
    assignment,
    hydrate,
  };
}

describe("campaign local schedule — real PostgreSQL claims and migration", () => {
  it(
    "removes the schema and disconnects when a migration fails",
    options,
    async () =>
      database(async ({ prisma: observer }) => {
        let failedSchema: string | undefined;
        let disconnects = 0;
        await assert.rejects(
          database(
            async () =>
              assert.fail("a failed migration cannot return a fixture"),
            async (prisma) => {
              const [row] = await prisma.$queryRaw<Array<{ schema: string }>>`
              SELECT current_schema() AS schema`;
              failedSchema = row.schema;
              const disconnect = prisma.$disconnect.bind(prisma);
              prisma.$disconnect = async () => {
                disconnects++;
                await disconnect();
              };
              // Force the real migration's ADD COLUMN to fail after allocation.
              await prisma.$executeRaw`ALTER TABLE "Campaign" ADD COLUMN "respectLeadTimezone" boolean`;
            },
          ),
          /already exists/,
        );
        assert.ok(failedSchema);
        assert.equal(disconnects, 1);
        const [remaining] = await observer.$queryRaw<Array<{ count: number }>>`
        SELECT count(*)::int AS count FROM pg_namespace WHERE nspname=${failedSchema}`;
        assert.equal(remaining.count, 0);
      }),
  );

  it(
    "reads current schedule and destination together for only the authorized live assignment",
    options,
    async () =>
      database(async ({ prisma, assignment }) => {
        const { attempts, ctx, expected, contactId } = await assignment();
        const before = await attempts.findDialScheduleSnapshot(ctx, expected);
        assert.equal(before?.phoneNumber, "+12125551234");
        assert.equal(before?.respectLeadTimezone, false);
        assert.equal(
          await attempts.findDialScheduleSnapshot(
            { ...ctx, organizationId: randomUUID() },
            expected,
          ),
          null,
        );
        assert.equal(
          await attempts.findDialScheduleSnapshot(
            { ...ctx, userId: randomUUID() },
            expected,
          ),
          null,
        );
        assert.equal(
          await attempts.findDialScheduleSnapshot(
            { ...ctx, organizationId: null },
            expected,
          ),
          null,
        );
        assert.equal(
          await attempts.findDialScheduleSnapshot(ctx, {
            ...expected,
            reservedAt: new Date(expected.reservedAt!.getTime() + 1),
          }),
          null,
        );
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`UPDATE "Campaign" SET "respectLeadTimezone"=true,"workStartMin"=660 WHERE id=${expected.campaignId}::uuid`;
          await tx.$executeRaw`UPDATE "Contact" SET "phoneNumber"='+12135551234' WHERE id=${contactId}::uuid`;
        });
        const after = await attempts.findDialScheduleSnapshot(ctx, expected);
        assert.equal(after?.phoneNumber, "+12135551234");
        assert.equal(after?.respectLeadTimezone, true);
        assert.equal(after?.workStartMin, 660);
        await prisma.$executeRaw`UPDATE "Contact" SET "organizationId"=${randomUUID()}::uuid WHERE id=${contactId}::uuid`;
        assert.equal(
          await attempts.findDialScheduleSnapshot(ctx, expected),
          null,
        );
        await prisma.$executeRaw`UPDATE "Contact" SET "organizationId"=${ctx.organizationId}::uuid,"deletedAt"=(NOW() AT TIME ZONE 'UTC') WHERE id=${contactId}::uuid`;
        assert.equal(
          await attempts.findDialScheduleSnapshot(ctx, expected),
          null,
        );
      }),
  );

  it(
    "refuses a cancelled, replaced, provider-bound or deleted assignment at final validation",
    options,
    async () =>
      database(async ({ prisma, assignment }) => {
        const { attempts, ctx, expected } = await assignment();
        await prisma.$executeRaw`UPDATE "AgentSession" SET status='offline',"currentLeadId"=NULL WHERE id=${expected.agentSessionId}::uuid`;
        assert.equal(
          await attempts.findDialScheduleSnapshot(ctx, expected),
          null,
        );
        await prisma.$executeRaw`UPDATE "AgentSession" SET status='dialing',"currentLeadId"=${expected.campaignLeadId}::uuid WHERE id=${expected.agentSessionId}::uuid`;
        await prisma.$executeRaw`UPDATE "CallAttempt" SET "callId"=${randomUUID()}::uuid WHERE id=${expected.attemptId}::uuid`;
        assert.equal(
          await attempts.findDialScheduleSnapshot(ctx, expected),
          null,
        );
        await prisma.$executeRaw`UPDATE "CallAttempt" SET "callId"=NULL,"sessionReservedAt"="sessionReservedAt"+interval '1 millisecond' WHERE id=${expected.attemptId}::uuid`;
        assert.equal(
          await attempts.findDialScheduleSnapshot(ctx, expected),
          null,
        );
        await prisma.$executeRaw`DELETE FROM "CallAttempt" WHERE id=${expected.attemptId}::uuid`;
        assert.equal(
          await attempts.findDialScheduleSnapshot(ctx, expected),
          null,
        );
      }),
  );
  it(
    "validates a reserved preview before an attempt exists without allowing a dispatch",
    options,
    async () =>
      database(async ({ prisma, assignment }) => {
        const { attempts, ctx, expected } = await assignment();
        await prisma.$executeRaw`DELETE FROM "CallAttempt" WHERE id=${expected.attemptId}::uuid`;
        await prisma.$executeRaw`UPDATE "AgentSession" SET status='reserved' WHERE id=${expected.agentSessionId}::uuid`;
        const preview: CampaignDialScheduleRead = {
          ...expected,
          attemptId: null,
          states: ["reserved"],
        };
        assert.equal(
          (await attempts.findDialScheduleSnapshot(ctx, preview))?.phoneNumber,
          "+12125551234",
        );
        assert.equal(
          await attempts.findDialScheduleSnapshot(
            { ...ctx, organizationId: randomUUID() },
            preview,
          ),
          null,
        );
        let dispatched = false;
        assert.equal(
          await attempts.withDialDispatchFence(ctx, preview, () => {
            dispatched = true;
            return true;
          }),
          false,
        );
        assert.equal(
          dispatched,
          false,
          "dispatch always requires its single-use attempt claim",
        );
      }),
  );

  it(
    "allows exactly one dispatch claim for concurrent preview requests",
    options,
    async () =>
      database(async ({ prisma, assignment }) => {
        const { attempts, expected } = await assignment();
        await prisma.$executeRaw`UPDATE "CallAttempt" SET status='created' WHERE id=${expected.attemptId}::uuid`;
        const results = await Promise.all(
          Array.from({ length: 20 }, () =>
            attempts.markDialing(expected.attemptId!),
          ),
        );
        assert.equal(results.filter(Boolean).length, 1);
      }),
  );

  it(
    "rereads a campaign pause committed while the dispatch fence waits for its session lock",
    options,
    async () =>
      database(async ({ prisma, assignment }) => {
        const { ctx, expected } = await assignment();
        const locked = gate<number>();
        const unlock = gate<void>();
        const started = gate<number>();
        const blocker = prisma.$transaction(async (tx) => {
          const [backend] = await tx.$queryRaw<
            Array<{ pid: number }>
          >`SELECT pg_backend_pid() AS pid`;
          await tx.$queryRaw`SELECT id FROM "AgentSession" WHERE id=${expected.agentSessionId}::uuid FOR UPDATE`;
          locked.release(backend.pid);
          await unlock.wait;
        });
        const fenced = new CallAttemptRepository({
          $transaction: (
            run: (tx: Prisma.TransactionClient) => Promise<boolean>,
          ) =>
            prisma.$transaction(async (tx) => {
              const [backend] = await tx.$queryRaw<
                Array<{ pid: number }>
              >`SELECT pg_backend_pid() AS pid`;
              started.release(backend.pid);
              return run(tx);
            }),
        } as never);
        let status: string | undefined;
        let dispatch: Promise<boolean> | undefined;
        try {
          const blockerPid = await waitForGate(locked.wait, blocker);
          dispatch = fenced.withDialDispatchFence(ctx, expected, (snapshot) => {
            status = snapshot.status;
            return snapshot.status === "active";
          });
          await waitForBlocker(
            prisma,
            await waitForGate(started.wait, dispatch),
            blockerPid,
          );
          await prisma.$executeRaw`UPDATE "Campaign" SET status='paused' WHERE id=${expected.campaignId}::uuid`;
        } finally {
          unlock.release(undefined);
          await Promise.allSettled([blocker, dispatch]);
        }
        await blocker;
        assert.equal(await dispatch, false);
        assert.equal(
          status,
          "paused",
          "the settings read starts after the row lock is acquired",
        );
      }),
  );

  it(
    "rejects dispatch after a cancellation wins the session row lock",
    options,
    async () =>
      database(async ({ prisma, assignment }) => {
        const { attempts, ctx, expected } = await assignment();
        assert.ok(await attempts.findDialScheduleSnapshot(ctx, expected));
        const cancelled = gate<number>();
        const finishCancellation = gate<void>();
        const fenceStarted = gate<number>();
        const cancellation = prisma.$transaction(async (tx) => {
          const [backend] = await tx.$queryRaw<
            Array<{ pid: number }>
          >`SELECT pg_backend_pid() AS pid`;
          await tx.$queryRaw`SELECT id FROM "AgentSession" WHERE id=${expected.agentSessionId}::uuid FOR UPDATE`;
          await tx.$executeRaw`UPDATE "AgentSession" SET status='paused',"currentLeadId"=NULL WHERE id=${expected.agentSessionId}::uuid`;
          await tx.$executeRaw`DELETE FROM "CallAttempt" WHERE id=${expected.attemptId}::uuid`;
          cancelled.release(backend.pid);
          await finishCancellation.wait;
        });
        const fenced = new CallAttemptRepository({
          $transaction: (
            run: (tx: Prisma.TransactionClient) => Promise<boolean>,
          ) =>
            prisma.$transaction(async (tx) => {
              const [backend] = await tx.$queryRaw<
                Array<{ pid: number }>
              >`SELECT pg_backend_pid() AS pid`;
              fenceStarted.release(backend.pid);
              return run(tx);
            }),
        } as never);
        let dispatched = false;
        let dispatch: Promise<boolean> | undefined;
        try {
          const blocker = await waitForGate(cancelled.wait, cancellation);
          dispatch = fenced.withDialDispatchFence(ctx, expected, () => {
            dispatched = true;
            return true;
          });
          await waitForBlocker(
            prisma,
            await waitForGate(fenceStarted.wait, dispatch),
            blocker,
          );
        } finally {
          finishCancellation.release(undefined);
          await Promise.allSettled([cancellation, dispatch]);
        }
        await cancellation;
        assert.equal(await dispatch, false);
        assert.equal(
          dispatched,
          false,
          "an earlier snapshot cannot authorize dispatch after cancellation",
        );
      }),
  );

  it(
    "holds the dispatch fence through final validation and synchronous publication",
    options,
    async () =>
      database(async ({ prisma, assignment }) => {
        const { ctx, expected } = await assignment();
        const snapshotCaptured = gate<number>();
        const publish = gate<void>();
        const cancellationStarted = gate<number>();
        const events: string[] = [];
        const fenced = new CallAttemptRepository({
          $transaction: (run: (tx: unknown) => Promise<boolean>) =>
            prisma.$transaction(async (tx) => {
              const [backend] = await tx.$queryRaw<
                Array<{ pid: number }>
              >`SELECT pg_backend_pid() AS pid`;
              return run({
                $queryRaw: async (
                  strings: TemplateStringsArray,
                  ...values: unknown[]
                ) => {
                  const rows = await tx.$queryRaw(
                    Prisma.sql(strings, ...values),
                  );
                  if (strings.join("").includes("SELECT campaign.id")) {
                    snapshotCaptured.release(backend.pid);
                    await publish.wait;
                  }
                  return rows;
                },
              });
            }),
        } as never);
        const dispatch = fenced.withDialDispatchFence(ctx, expected, () => {
          events.push("dispatch");
          return true;
        });
        let cancellation: Promise<void> | undefined;
        try {
          const blocker = await waitForGate(snapshotCaptured.wait, dispatch);
          cancellation = prisma.$transaction(async (tx) => {
            const [backend] = await tx.$queryRaw<
              Array<{ pid: number }>
            >`SELECT pg_backend_pid() AS pid`;
            cancellationStarted.release(backend.pid);
            await tx.$queryRaw`SELECT id FROM "AgentSession" WHERE id=${expected.agentSessionId}::uuid FOR UPDATE`;
            events.push("cancel");
            await tx.$executeRaw`UPDATE "AgentSession" SET status='paused',"currentLeadId"=NULL WHERE id=${expected.agentSessionId}::uuid`;
          });
          await waitForBlocker(
            prisma,
            await waitForGate(cancellationStarted.wait, cancellation),
            blocker,
          );
          assert.deepEqual(
            events,
            [],
            "cancellation cannot commit between the final read and publication",
          );
        } finally {
          publish.release(undefined);
          await Promise.allSettled([dispatch, cancellation]);
        }
        assert.equal(await dispatch, true);
        await cancellation;
        assert.deepEqual(events, ["dispatch", "cancel"]);
      }),
  );

  it(
    "preserves UTC retry restrictions and lock timestamps in a non-UTC database session",
    options,
    async () =>
      database(async ({ prisma, lead, campaignId, organizationId }) => {
        const row = await lead("+12135551234", {
          timezone: "America/Los_Angeles",
        });
        await prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'Pacific/Auckland'");
          const repo = new CampaignLeadRepository({
            $queryRaw: tx.$queryRaw.bind(tx),
            campaignLead: {
              findUnique: ({ where }: { where: { id: string } }) =>
                tx.campaignLead.findUnique({
                  where,
                  select: { id: true, lockedAt: true },
                }),
            },
          } as never);
          await tx.$executeRaw`UPDATE "CampaignLead" SET "nextCallAt"=(NOW() AT TIME ZONE 'UTC')+interval '1 hour' WHERE id=${row.id}::uuid`;
          assert.equal(
            await repo.lockNextLead(
              campaignId,
              randomUUID(),
              3,
              organizationId,
              selection,
            ),
            null,
            "a session offset cannot admit a future retry early",
          );
          await tx.$executeRaw`UPDATE "CampaignLead" SET "nextCallAt"=(NOW() AT TIME ZONE 'UTC')-interval '1 minute' WHERE id=${row.id}::uuid`;
          const claimed = await repo.lockNextLead(
            campaignId,
            randomUUID(),
            3,
            organizationId,
            selection,
          );
          assert.equal(claimed?.id, row.id);
          assert.ok(
            Math.abs(Date.now() - claimed!.lockedAt!.getTime()) < 5_000,
            "a fresh lock stores the UTC instant",
          );
        });
      }),
  );
  it(
    "claims a migrated all-null cache but excludes a current unresolved cache",
    options,
    async () =>
      database(async ({ prisma, repo, lead, campaignId, organizationId }) => {
        const row = await lead("+12125551234", { version: null });
        await prisma.$executeRaw`UPDATE "CampaignLead" SET "phoneTimezone"=NULL,"phoneTimezonePhone"=NULL,"phoneTimezoneVersion"=NULL WHERE id=${row.id}::uuid`;
        const open = { ...selection, eligibleTimezones: ["America/New_York"] };
        assert.equal(
          await repo.lockNextLead(campaignId, randomUUID(), 3, organizationId, {
            ...open,
            resolveUnclassified: false,
          }),
          null,
          "an exhausted resolution budget does not claim unclassified rows",
        );
        const held = await repo.lockNextLead(
          campaignId,
          randomUUID(),
          3,
          organizationId,
          open,
        );
        assert.equal(held?.id, row.id);
        assert.equal(
          await repo.cachePhoneTimezone(
            held!,
            "+12125551234",
            null,
            selection.version,
          ),
          true,
        );
        await repo.releaseLock(held!.id, {
          lockedBy: held!.lockedBy!,
          lockedAt: held!.lockedAt,
        });
        assert.equal(
          await repo.lockNextLead(
            campaignId,
            randomUUID(),
            3,
            organizationId,
            open,
          ),
          null,
        );
        assert.equal(await repo.allLeadsTerminal(campaignId), false);
      }),
  );

  it(
    "finds a cached eligible lead behind 10,000 deferred rows in one atomic claim",
    options,
    async (t) =>
      database(
        async ({ prisma, hydrate, lead, campaignId, organizationId }) => {
          await prisma.$executeRaw`INSERT INTO "Contact" (id,"phoneNumber") SELECT md5('contact-'||n)::uuid, '+1212'||(2000000+n)::text FROM generate_series(1,10000) n`;
          await prisma.$executeRaw`INSERT INTO "CampaignLead" (id,"campaignId","contactId","phoneTimezone","phoneTimezonePhone","phoneTimezoneVersion")
      SELECT md5('lead-'||n)::uuid,${campaignId}::uuid,md5('contact-'||n)::uuid,'America/New_York','+1212'||(2000000+n)::text,${selection.version} FROM generate_series(1,10000) n`;
          const open = await lead("+12135551234", {
            timezone: "America/Los_Angeles",
          });
          const index = readFileSync(
            resolve(
              __dirname,
              "../../../prisma/migrations-pending/20261129120100_campaign_lead_local_timezone_index/migration.sql",
            ),
            "utf8",
          );
          await prisma.$executeRawUnsafe(index.replace(/^\s*--.*$/gm, ""));
          await prisma.$executeRaw`ANALYZE "CampaignLead"`;
          await prisma.$executeRaw`ANALYZE "Contact"`;
          let plan: unknown;
          const repo = new CampaignLeadRepository({
            $queryRaw: async (
              strings: TemplateStringsArray,
              ...values: unknown[]
            ) => {
              const query = Prisma.sql(strings, ...values);
              plan = await prisma.$queryRaw(
                Prisma.sql`EXPLAIN (FORMAT JSON) ${query}`,
              );
              return prisma.$queryRaw(query);
            },
            campaignLead: { findUnique: hydrate },
          } as never);
          const started = performance.now();
          assert.equal(
            (
              await repo.lockNextLead(
                campaignId,
                randomUUID(),
                3,
                organizationId,
                { ...selection, resolveUnclassified: false },
              )
            )?.id,
            open.id,
          );
          assert.ok(
            JSON.stringify(plan).includes(
              "CampaignLead_local_calling_window_idx",
            ),
            "the cached claim must use the opt-in queue index",
          );
          t.diagnostic(
            `One eligible claim behind 10,000 deferred leads: ${(performance.now() - started).toFixed(1)} ms on the isolated local database`,
          );
          const [unchanged] = await prisma.$queryRaw<
            Array<{ count: number }>
          >`SELECT count(*)::int AS count FROM "CampaignLead" WHERE status='queued' AND attempts=0 AND "nextCallAt" IS NULL`;
          assert.equal(unchanged.count, 10000);
        },
      ),
  );
  it(
    "migrates existing campaigns to disabled with nullable phone caches",
    options,
    async () => {
      const leadId = randomUUID();
      await database(
        async ({ prisma }) => {
          const [campaign] = await prisma.$queryRaw<
            Array<{ respectLeadTimezone: boolean }>
          >`SELECT "respectLeadTimezone" FROM "Campaign"`;
          assert.equal(campaign.respectLeadTimezone, false);
          const [cache] = await prisma.$queryRaw<
            Array<{
              phoneTimezone: string | null;
              phoneTimezonePhone: string | null;
              phoneTimezoneVersion: string | null;
            }>
          >`SELECT "phoneTimezone", "phoneTimezonePhone", "phoneTimezoneVersion" FROM "CampaignLead" WHERE id=${leadId}::uuid`;
          assert.deepEqual(cache, {
            phoneTimezone: null,
            phoneTimezonePhone: null,
            phoneTimezoneVersion: null,
          });
        },
        async (prisma, campaignId, organizationId) => {
          const contactId = randomUUID();
          await prisma.$executeRaw`INSERT INTO "Contact" (id,"phoneNumber","organizationId") VALUES (${contactId}::uuid,'+12125551234',${organizationId}::uuid)`;
          await prisma.$executeRaw`INSERT INTO "CampaignLead" (id,"campaignId","contactId") VALUES (${leadId}::uuid,${campaignId}::uuid,${contactId}::uuid)`;
        },
      );
    },
  );

  it(
    "filters cached closed/unresolved leads before locking and preserves disabled selection",
    options,
    async () =>
      database(async ({ repo, lead, campaignId, organizationId }) => {
        const closed = await lead("+12125551234", {
          timezone: "America/New_York",
        });
        await lead("+18005551234");
        const open = await lead("+12135551234", {
          timezone: "America/Los_Angeles",
        });
        const session = randomUUID();
        assert.equal(
          (
            await repo.lockNextLead(
              campaignId,
              session,
              3,
              organizationId,
              selection,
            )
          )?.id,
          open.id,
        );
        assert.equal(
          await repo.lockNextLead(
            campaignId,
            session,
            3,
            organizationId,
            selection,
          ),
          null,
        );
        assert.equal(
          await repo.allLeadsTerminal(campaignId),
          false,
          "deferred leads keep the campaign active",
        );
        assert.equal(
          (await repo.lockNextLead(campaignId, session, 3, organizationId))?.id,
          closed.id,
        );
      }),
  );

  it(
    "re-admits deferred leads when their local window opens or campaign settings change",
    options,
    async () =>
      database(async ({ repo, lead, campaignId, organizationId }) => {
        const row = await lead("+12125551234", {
          timezone: "America/New_York",
        });
        assert.equal(
          await repo.lockNextLead(
            campaignId,
            randomUUID(),
            3,
            organizationId,
            selection,
          ),
          null,
        );
        const opening = {
          ...selection,
          eligibleTimezones: ["America/New_York"],
        };
        assert.equal(
          (
            await repo.lockNextLead(
              campaignId,
              randomUUID(),
              3,
              organizationId,
              opening,
            )
          )?.id,
          row.id,
        );
      }),
  );

  it(
    "invalidates cached unknowns after a phone/data change and fences the cache write",
    options,
    async () =>
      database(async ({ prisma, repo, lead, campaignId, organizationId }) => {
        const row = await lead("+18005551234");
        await prisma.$executeRaw`UPDATE "Contact" SET "phoneNumber"='+12135551234' WHERE id=${row.contactId}::uuid`;
        const held = await repo.lockNextLead(
          campaignId,
          randomUUID(),
          3,
          organizationId,
          selection,
        );
        assert.equal(held?.id, row.id);
        assert.equal(
          await repo.cachePhoneTimezone(
            held!,
            "+18005551234",
            null,
            selection.version,
          ),
          false,
          "stale destination cannot update the estimate",
        );
        assert.equal(
          await repo.cachePhoneTimezone(
            held!,
            "+12135551234",
            "America/Los_Angeles",
            selection.version,
          ),
          true,
        );
        assert.equal(
          await repo.cachePhoneTimezone(
            { ...held!, lockedBy: randomUUID() },
            "+12135551234",
            "UTC",
            selection.version,
          ),
          false,
        );
        await repo.releaseLock(held!.id, {
          lockedBy: held!.lockedBy!,
          lockedAt: held!.lockedAt,
        });
        assert.equal(
          (
            await repo.lockNextLead(
              campaignId,
              randomUUID(),
              3,
              organizationId,
              { ...selection, version: "updated-data", eligibleTimezones: [] },
            )
          )?.id,
          row.id,
        );
      }),
  );

  it(
    "keeps the same contact independent across campaign schedules",
    options,
    async () =>
      database(async ({ prisma, repo, lead, campaignId, organizationId }) => {
        const first = await lead("+12125551234", {
          timezone: "America/New_York",
        });
        const otherCampaign = randomUUID();
        await prisma.$executeRaw`INSERT INTO "Campaign" (id,"organizationId") VALUES (${otherCampaign}::uuid,${organizationId}::uuid)`;
        const second = await lead("+12125551234", {
          timezone: "America/New_York",
          contactId: first.contactId,
          campaign: otherCampaign,
        });
        assert.equal(
          await repo.lockNextLead(
            campaignId,
            randomUUID(),
            3,
            organizationId,
            selection,
          ),
          null,
        );
        assert.equal(
          (
            await repo.lockNextLead(
              otherCampaign,
              randomUUID(),
              3,
              organizationId,
              { ...selection, eligibleTimezones: ["America/New_York"] },
            )
          )?.id,
          second.id,
        );
      }),
  );

  it(
    "preserves DNC, pending follow-up, retries, attempt caps and future date restrictions",
    options,
    async () =>
      database(async ({ prisma, repo, lead, campaignId, organizationId }) => {
        const future = await lead("+12135550001", {
          timezone: "America/Los_Angeles",
        });
        const exhausted = await lead("+12135550002", {
          timezone: "America/Los_Angeles",
        });
        const dnc = await lead("+12135550003", {
          timezone: "America/Los_Angeles",
        });
        const followUp = await lead("+12135550004", {
          timezone: "America/Los_Angeles",
        });
        await prisma.$executeRaw`UPDATE "CampaignLead" SET "nextCallAt"=(NOW() AT TIME ZONE 'UTC')+interval '1 day' WHERE id=${future.id}::uuid`;
        await prisma.$executeRaw`UPDATE "CampaignLead" SET attempts=3 WHERE id=${exhausted.id}::uuid`;
        await prisma.$executeRaw`INSERT INTO "DNCEntry" (id,"phoneNumber","organizationId") VALUES (${randomUUID()}::uuid,'+12135550003',${organizationId}::uuid)`;
        const actionId = randomUUID();
        await prisma.$executeRaw`INSERT INTO "PendingAction" (id,"organizationId","contactId") VALUES (${actionId}::uuid,${organizationId}::uuid,${followUp.contactId}::uuid)`;
        await prisma.$executeRaw`INSERT INTO "PendingActionFollowUp" (id,"pendingActionId",state) VALUES (${randomUUID()}::uuid,${actionId}::uuid,'active')`;
        assert.equal(
          await repo.lockNextLead(
            campaignId,
            randomUUID(),
            3,
            organizationId,
            selection,
          ),
          null,
        );
        assert.equal(await repo.allLeadsTerminal(campaignId), false);
        const safe = await lead("+12135550005", {
          timezone: "America/Los_Angeles",
        });
        assert.equal(
          (
            await repo.lockNextLead(
              campaignId,
              randomUUID(),
              3,
              organizationId,
              selection,
            )
          )?.id,
          safe.id,
        );
        assert.ok(dnc.id);
      }),
  );

  it(
    "atomically claims each eligible lead at most once across concurrent workers",
    options,
    async () =>
      database(async ({ repo, lead, campaignId, organizationId }) => {
        const ids = new Set<string>();
        for (let index = 0; index < 8; index++)
          ids.add(
            (
              await lead(`+1213555000${index}`, {
                timezone: "America/Los_Angeles",
              })
            ).id,
          );
        await lead("+18005551234");
        const claims = await Promise.all(
          Array.from({ length: 20 }, () =>
            repo.lockNextLead(
              campaignId,
              randomUUID(),
              3,
              organizationId,
              selection,
            ),
          ),
        );
        const claimed = claims.filter((row) => row !== null);
        assert.equal(claimed.length, 8);
        assert.deepEqual(new Set(claimed.map((row) => row.id)), ids);
        assert.equal(new Set(claimed.map((row) => row.lockedBy)).size, 8);
      }),
  );

  it(
    "skips a row locked by another worker without blocking",
    options,
    async () =>
      database(async ({ prisma, repo, lead, campaignId, organizationId }) => {
        const first = await lead("+12135550001", {
          timezone: "America/Los_Angeles",
        });
        const second = await lead("+12135550002", {
          timezone: "America/Los_Angeles",
        });
        let entered!: () => void;
        let release!: () => void;
        const locked = new Promise<void>((resolve) => {
          entered = resolve;
        });
        const finish = new Promise<void>((resolve) => {
          release = resolve;
        });
        const owner = prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "CampaignLead" WHERE id=${first.id}::uuid FOR UPDATE`;
          entered();
          await finish;
        });
        await locked;
        try {
          assert.equal(
            (
              await repo.lockNextLead(
                campaignId,
                randomUUID(),
                3,
                organizationId,
                selection,
              )
            )?.id,
            second.id,
          );
        } finally {
          release();
          await owner;
        }
      }),
  );
});
