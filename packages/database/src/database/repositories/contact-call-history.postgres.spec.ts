import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
  CallOutcome,
  CallStatus,
  PrismaClient,
  type Prisma,
} from "@prisma/client";
import { ContactRepository } from "./contact.repository";
import { CallRepository } from "./call.repository";

// Explicitly opt in with a disposable local database; never the application's URL.
const url = process.env.RINGEE_CALL_HISTORY_TEST_DATABASE_URL;
if (url) {
  const database = new URL(url);
  assert.ok(["localhost", "127.0.0.1"].includes(database.hostname));
  assert.ok(database.pathname.startsWith("/ringee_call_history_test_"));
}

describe("contact call history on PostgreSQL", { skip: !url }, () => {
  const prisma = new PrismaClient({ datasourceUrl: url });
  const contacts = new ContactRepository(prisma as never);
  const calls = new CallRepository(prisma as never);
  const userId = randomUUID();
  const teammate = randomUUID();
  const stranger = randomUUID();
  const organizationId = randomUUID();
  const otherOrg = randomUUID();
  const ctx = { userId, organizationId };
  const personal = { userId, organizationId: null };
  const phone = "+12125550100";
  const otherPhone = "+12125550199";
  let contactId: string;

  before(async () => {
    await prisma.user.createMany({
      data: [{ id: userId }, { id: teammate }, { id: stranger }],
    });
    await prisma.organization.createMany({
      data: [
        { id: organizationId, clerkId: organizationId, name: "History test" },
        { id: otherOrg, clerkId: otherOrg, name: "Other workspace" },
      ],
    });
  });

  after(async () => {
    try {
      const users = { in: [userId, teammate, stranger] };
      await prisma.call.deleteMany({ where: { userId: users } });
      await prisma.contact.deleteMany({ where: { userId: users } });
      await prisma.organization.deleteMany({
        where: { id: { in: [organizationId, otherOrg] } },
      });
      await prisma.user.deleteMany({ where: { id: users } });
    } finally {
      await prisma.$disconnect();
    }
  });

  it("qualifies and returns outcomes only from the member's own calls (DP-101)", async () => {
    const contact = await prisma.contact.create({
      data: { ...ctx, phoneNumber: "+12125550173" },
    });
    try {
      const ownAt = new Date("2026-12-01T12:00:00Z");
      await prisma.call.createMany({
        data: [
          {
            ...ctx,
            contactId: contact.id,
            fromNumber: otherPhone,
            toNumber: contact.phoneNumber,
            outcome: CallOutcome.sale,
            createdAt: ownAt,
          },
          {
            ...ctx,
            userId: teammate,
            contactId: contact.id,
            fromNumber: otherPhone,
            toNumber: contact.phoneNumber,
            outcome: CallOutcome.not_interested,
            createdAt: new Date("2026-12-02T12:00:00Z"),
          },
        ],
      });
      for (const match of ["any", "last"] as const) {
        const own = await contacts.listByCallOutcome(ctx, {
          outcomes: [CallOutcome.sale],
          match,
          memberUserId: userId,
        });
        const found = own.data.find((row) => row.id === contact.id);
        assert.ok(found);
        assert.deepEqual(found.calls, [
          { outcome: CallOutcome.sale, createdAt: ownAt },
        ]);
        const teammateOnly = await contacts.listByCallOutcome(ctx, {
          outcomes: [CallOutcome.not_interested],
          match,
          memberUserId: userId,
        });
        assert.equal(
          teammateOnly.data.some((row) => row.id === contact.id),
          false,
        );
      }
      const admin = await contacts.listByCallOutcome(ctx, {
        outcomes: [CallOutcome.not_interested],
        match: "last",
      });
      assert.ok(admin.data.some((row) => row.id === contact.id));
      assert.equal(
        (
          await contacts.listByCallOutcome(personal, {
            outcomes: [CallOutcome.sale],
          })
        ).data.some((row) => row.id === contact.id),
        false,
      );
    } finally {
      await prisma.call.deleteMany({ where: { contactId: contact.id } });
      await prisma.contact.delete({ where: { id: contact.id } });
    }
  });

  it("recovers old unlinked calls and lastCallAt, with workspace and member isolation", async () => {
    const contact = await prisma.contact.create({
      data: { ...ctx, phoneNumber: phone },
    });
    contactId = contact.id;
    await prisma.contact.createMany({
      data: [
        { ...personal, phoneNumber: phone },
        { userId: stranger, organizationId: otherOrg, phoneNumber: phone },
      ],
    });
    const own = await prisma.call.create({
      data: {
        ...ctx,
        fromNumber: otherPhone,
        toNumber: phone,
        direction: "outbound",
        status: CallStatus.completed,
        outcome: CallOutcome.follow_up,
        dispositionName: "Needs Review",
        outcomeNote: "Check the proposal",
        durationSeconds: 42,
        createdAt: new Date("2026-11-30T14:00:00Z"),
      },
    });
    const inbound = await prisma.call.create({
      data: {
        ...ctx,
        fromNumber: phone,
        toNumber: otherPhone,
        direction: "inbound",
        status: CallStatus.completed,
        createdAt: new Date("2026-11-30T15:00:00Z"),
      },
    });
    const teammateCall = await prisma.call.create({
      data: {
        ...ctx,
        userId: teammate,
        contactId,
        fromNumber: otherPhone,
        toNumber: phone,
        direction: "outbound",
        status: CallStatus.completed,
        createdAt: new Date("2026-11-30T16:00:00Z"),
      },
    });
    await prisma.call.createMany({
      data: [
        {
          ...personal,
          fromNumber: otherPhone,
          toNumber: phone,
          direction: "outbound",
          createdAt: new Date("2026-12-01T00:00:00Z"),
        },
        {
          userId: stranger,
          organizationId: otherOrg,
          fromNumber: otherPhone,
          toNumber: phone,
          direction: "outbound",
        },
        // Our number appearing on the local side is not a call to this contact.
        {
          ...ctx,
          fromNumber: phone,
          toNumber: otherPhone,
          direction: "outbound",
        },
        {
          ...ctx,
          fromNumber: otherPhone,
          toNumber: phone,
          direction: "inbound",
        },
      ],
    });
    const member = await contacts.findDetailForOwner(ctx, contactId, userId);
    assert.deepEqual(
      member!.calls.map((call) => call.id),
      [inbound.id, own.id],
    );
    assert.equal(
      member!.lastCallAt!.toISOString(),
      inbound.createdAt.toISOString(),
    );
    assert.equal(member!.calls[1].dispositionName, "Needs Review");
    assert.equal(member!.calls[1].durationSeconds, 42);
    const admin = await contacts.findDetailForOwner(ctx, contactId);
    assert.deepEqual(
      admin!.calls.map((call) => call.id),
      [teammateCall.id, inbound.id, own.id],
    );
    assert.equal(await contacts.findDetailForOwner(personal, contactId), null);
    const listed = await contacts.listByOwner(ctx, { memberUserId: userId });
    assert.equal(
      listed.data[0].lastCallAt!.toISOString(),
      inbound.createdAt.toISOString(),
    );
    assert.equal(
      (await prisma.contact.findUniqueOrThrow({ where: { id: contactId } }))
        .lastCallAt,
      null,
      "legacy reads recover history without rewriting historical rows",
    );
  });

  it("never guesses an orphan's contact when a number is shared, but keeps explicit links", async () => {
    for (const phoneNumber of [phone, "+1 (212) 555-0100"]) {
      const duplicate = await prisma.contact.create({
        data: { ...ctx, phoneNumber },
      });
      try {
        const history = await contacts.findDetailForOwner(ctx, contactId);
        assert.equal(history!.calls.length, 1);
        assert.equal(history!.calls[0].contactId, contactId);
      } finally {
        await prisma.contact.delete({ where: { id: duplicate.id } });
      }
    }
  });

  it("reuses a legacy formatted primary phone for the webhook's canonical number", async () => {
    const formatted = await prisma.contact.create({
      data: {
        ...ctx,
        phoneNumber: "+1 (415) 555-0191",
      },
    });
    try {
      assert.equal(
        (await contacts.findByPhone(ctx, "+14155550191"))!.id,
        formatted.id,
      );
      assert.equal(
        (await contacts.findByPhone(ctx, "4155550191"))!.id,
        formatted.id,
      );
      assert.equal(await contacts.findByPhone(personal, "+14155550191"), null);
    } finally {
      await prisma.contact.delete({ where: { id: formatted.id } });
    }
  });

  it("matches a saved secondary international number without matching a national suffix", async () => {
    const secondary = "+442079460100";
    await prisma.contactPhone.create({
      data: { contactId, phone: "+44 20 7946 0100", phoneE164: secondary },
    });
    const call = await prisma.call.create({
      data: {
        ...ctx,
        fromNumber: otherPhone,
        toNumber: secondary,
        direction: "outbound",
      },
    });
    await prisma.call.create({
      data: {
        ...ctx,
        fromNumber: otherPhone,
        toNumber: "+332079460100",
        direction: "outbound",
      },
    });
    assert.equal((await contacts.findByPhone(ctx, secondary))!.id, contactId);
    const history = await contacts.findDetailForOwner(ctx, contactId, userId);
    assert.equal(history!.calls[0].id, call.id);
    assert.equal(history!.calls.length, 3);
    const listed = await contacts.listByOwner(ctx, { memberUserId: userId });
    assert.equal(
      listed.data[0].lastCallAt!.toISOString(),
      call.createdAt.toISOString(),
    );
  });

  it("updates lastCallAt atomically and never regresses it on an older call or replay", async () => {
    const newer = new Date("2026-12-02T14:00:00Z");
    const older = new Date("2026-12-01T14:00:00Z");
    for (const [label, date] of [
      ["newer", newer],
      ["older", older],
    ] as const) {
      const controlId = `${label}-${randomUUID()}`;
      await prisma.call.create({
        data: {
          ...ctx,
          contactId,
          callControlId: controlId,
          fromNumber: otherPhone,
          toNumber: phone,
          direction: "outbound",
          status: CallStatus.answered,
          createdAt: date,
          startedAt: date,
          answeredAt: date,
        },
      });
      for (let replay = 0; replay < 2; replay++)
        await calls.completeCall(
          controlId,
          date,
          new Date(date.getTime() + 42_000),
        );
    }
    assert.equal(
      (
        await prisma.contact.findUniqueOrThrow({ where: { id: contactId } })
      ).lastCallAt!.toISOString(),
      newer.toISOString(),
    );
  });

  it("matches differently formatted international numbers without relaxing scope, direction, links or country code", async () => {
    const number = "+14155550192";
    const contact = await prisma.contact.create({
      data: { ...ctx, phoneNumber: number },
    });
    const at = new Date("2026-11-30T20:00:00Z");
    const outbound = await prisma.call.create({
      data: {
        ...ctx,
        fromNumber: otherPhone,
        toNumber: "+1 (415) 555-0192",
        direction: "outbound",
        createdAt: at,
      },
    });
    const inbound = await prisma.call.create({
      data: {
        ...ctx,
        fromNumber: "+1 415.555.0192",
        toNumber: otherPhone,
        direction: "incoming",
        createdAt: new Date(at.getTime() + 60_000),
      },
    });
    await prisma.call.createMany({
      data: [
        {
          ...ctx,
          userId: teammate,
          fromNumber: otherPhone,
          toNumber: number,
          direction: "outbound",
        },
        {
          ...personal,
          fromNumber: otherPhone,
          toNumber: number,
          direction: "outbound",
        },
        {
          userId: stranger,
          organizationId: otherOrg,
          fromNumber: otherPhone,
          toNumber: number,
          direction: "outbound",
        },
        {
          ...ctx,
          contactId,
          fromNumber: otherPhone,
          toNumber: number,
          direction: "outbound",
        },
        {
          ...ctx,
          fromNumber: otherPhone,
          toNumber: "4155550192",
          direction: "outbound",
        },
        {
          ...ctx,
          fromNumber: otherPhone,
          toNumber: "1 (415) 555-0192",
          direction: "outbound",
        },
        {
          ...ctx,
          fromNumber: "1 (415) 555-0192",
          toNumber: otherPhone,
          direction: "inbound",
        },
        {
          ...ctx,
          fromNumber: otherPhone,
          toNumber: "+4414155550192",
          direction: "outbound",
        },
        {
          ...ctx,
          fromNumber: number,
          toNumber: otherPhone,
          direction: "outbound",
        },
        {
          ...ctx,
          fromNumber: otherPhone,
          toNumber: number,
          direction: "inbound",
        },
      ],
    });
    const history = await contacts.findDetailForOwner(ctx, contact.id, userId);
    assert.deepEqual(
      history!.calls.map((call) => call.id),
      [inbound.id, outbound.id],
    );
    const listed = await contacts.listByOwner(ctx, { memberUserId: userId });
    assert.equal(
      listed.data
        .find((row) => row.id === contact.id)!
        .lastCallAt!.toISOString(),
      inbound.createdAt.toISOString(),
    );
  });

  it("bounds candidate IDs by each phone's requested history while keeping every contact's latest call", async () => {
    const a = await prisma.contact.create({
      data: { ...ctx, name: "Bounded A", phoneNumber: "+12125550170" },
    });
    const b = await prisma.contact.create({
      data: { ...ctx, name: "Bounded B", phoneNumber: "+12125550171" },
    });
    const at = new Date("2026-11-30T18:00:00Z");
    await prisma.call.createMany({
      data: Array.from({ length: 35 }, (_, index) => ({
        ...ctx,
        fromNumber: otherPhone,
        toNumber: "+1 (212) 555-0170",
        direction: "outbound",
        createdAt: new Date(at.getTime() + index * 1_000),
      })),
    });
    await prisma.call.create({
      data: {
        ...ctx,
        fromNumber: otherPhone,
        toNumber: "+1 (212) 555-0171",
        direction: "outbound",
        createdAt: new Date(at.getTime() - 1_000),
      },
    });
    const candidates: number[] = [];
    const bounded = new ContactRepository({
      contact: prisma.contact,
      call: prisma.call,
      $queryRaw: async (parts: TemplateStringsArray, ...values: unknown[]) => {
        const result = await prisma.$queryRaw<
          Array<{ id: string; phone?: string }>
        >(parts, ...values);
        if (result.length && result.every((row) => row.phone === undefined))
          candidates.push(result.length);
        return result;
      },
    } as never);
    const detail = await bounded.findDetailForOwner(ctx, a.id, userId);
    assert.equal(detail!.calls.length, 20);
    assert.deepEqual(candidates, [20]);
    candidates.length = 0;
    const list = await bounded.listByOwner(ctx, {
      search: "Bounded",
      memberUserId: userId,
    });
    assert.deepEqual(
      candidates,
      [2],
      "one latest candidate per phone, not one shared limit",
    );
    assert.equal(
      list.data.find((contact) => contact.id === a.id)!.lastCallAt!.getTime(),
      at.getTime() + 34_000,
    );
    assert.equal(
      list.data.find((contact) => contact.id === b.id)!.lastCallAt!.getTime(),
      at.getTime() - 1_000,
    );
  });

  it("keeps a human outcome that commits while hangup waits for the contact lock", async () => {
    const contact = await prisma.contact.create({
      data: { ...ctx, phoneNumber: "+12125550172" },
    });
    const call = await prisma.call.create({
      data: {
        ...ctx,
        contactId: contact.id,
        callControlId: randomUUID(),
        fromNumber: otherPhone,
        toNumber: contact.phoneNumber,
        direction: "outbound",
        status: CallStatus.ringing,
        outcome: null,
        answeredAt: null,
      },
    });
    let contactLocked!: () => void;
    let seedRead!: () => void;
    const locked = new Promise<void>((resolve) => {
      contactLocked = resolve;
    });
    const read = new Promise<void>((resolve) => {
      seedRead = resolve;
    });
    const writer = new CallRepository({
      $transaction: (run: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
        prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "Contact" WHERE "id" = ${contact.id}::uuid FOR UPDATE`;
          contactLocked();
          await read;
          return run(tx);
        }),
    } as never);
    const completing = new CallRepository({
      call: {
        findUnique: async (args: Prisma.CallFindUniqueArgs) => {
          const current = await prisma.call.findUnique(args);
          seedRead();
          return current;
        },
      },
      $transaction: prisma.$transaction.bind(prisma),
    } as never);
    const saving = writer.recordOutcome(
      call.id,
      CallOutcome.interested,
      "Human outcome wins",
    );
    await locked;
    try {
      await Promise.all([
        saving,
        completing.completeCall(
          call.callControlId!,
          call.createdAt,
          new Date(call.createdAt.getTime() + 10_000),
        ),
      ]);
      const completed = await prisma.call.findUniqueOrThrow({
        where: { id: call.id },
      });
      assert.equal(completed.outcome, CallOutcome.interested);
      assert.equal(completed.outcomeNote, "Human outcome wins");
      assert.equal(completed.status, CallStatus.completed);
    } finally {
      seedRead();
    }
  });
});
