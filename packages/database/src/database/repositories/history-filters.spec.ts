/// <reference types="node" />

import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CallbackStatus } from "@prisma/client";
import { phoneDigitsOf, lineOfCall } from "./history-filters";
import { CallRepository, callHistoryWhere } from "./call.repository";
import {
  CallbackTaskRepository,
  callbackBucketWhere,
  callbackHistoryWhere,
} from "./callback-task.repository";

const org = { userId: "admin", organizationId: "org" };
const personal = { userId: "solo", organizationId: null };

describe("phoneDigitsOf", () => {
  it("reads a phone number however it was typed", () => {
    assert.equal(phoneDigitsOf("305 555 0164"), "3055550164");
    assert.equal(phoneDigitsOf("(305) 555-0164"), "3055550164");
    assert.equal(phoneDigitsOf("+1 305"), "1305");
  });

  it("leaves names, companies and too few digits alone", () => {
    assert.equal(phoneDigitsOf("Priya"), null);
    assert.equal(phoneDigitsOf("Studio 54"), null);
    assert.equal(phoneDigitsOf("12"), null);
  });
});

describe("lineOfCall", () => {
  it("is the number called on an inbound call and the caller ID otherwise", () => {
    const call = { fromNumber: "+1555000", toNumber: "+1415000" };
    assert.equal(lineOfCall({ ...call, direction: "inbound" }), "+1415000");
    assert.equal(lineOfCall({ ...call, direction: "incoming" }), "+1415000");
    assert.equal(lineOfCall({ ...call, direction: "outbound" }), "+1555000");
    assert.equal(lineOfCall({ ...call, direction: null }), "+1555000");
  });
});

describe("callHistoryWhere", () => {
  it("keeps every OR condition in its own AND member", () => {
    const where = callHistoryWhere(org, {
      search: "305-555",
      direction: "outbound",
      line: "+14155550142",
    });
    assert.equal(where.organizationId, "org");
    const and = where.AND as unknown[];
    assert.equal(and.length, 3);
    const search = JSON.stringify(and[0]);
    assert.match(search, /"contains":"305555"/);
    assert.match(search, /"fromNumber":\{"contains":"305555"\}/);
    assert.match(JSON.stringify(and[1]), /"notIn":\["inbound","incoming"\]/);
    assert.match(JSON.stringify(and[2]), /"fromNumber":"\+14155550142"/);
  });

  it("scopes a personal workspace to its owner's personal rows", () => {
    const where = callHistoryWhere(personal, {});
    assert.equal(where.userId, "solo");
    assert.equal(where.organizationId, null);
    assert.equal(where.AND, undefined);
  });

  it("filters a list only among the lists an org member may see", () => {
    const where = callHistoryWhere(org, {
      listId: "list-1",
      viewerMemberId: "member",
    });
    const entry = (where.AND as any[])[0].contact.listEntries.some;
    assert.equal(entry.listId, "list-1");
    assert.deepEqual(entry.list, {
      organizationId: "org",
      assignedToId: "member",
    });
  });

  it("narrows to the member and to one call when asked", () => {
    const where = callHistoryWhere(org, { userId: "member", callId: "call" });
    assert.equal(where.userId, "member");
    assert.equal(where.id, "call");
  });
});

describe("callbackBucketWhere", () => {
  const clock = {
    now: new Date("2026-11-05T18:26:00Z"),
    dayStart: new Date("2026-11-05T08:00:00Z"),
    dayEnd: new Date("2026-11-06T07:59:59.999Z"),
  };
  const open = { status: { in: ["scheduled", "due", "in_progress"] } };

  it("counts only callbacks still to call as overdue, today or upcoming", () => {
    assert.deepEqual(callbackBucketWhere("overdue", clock), {
      AND: [open, { scheduledAt: { lt: clock.now } }],
    });
    assert.deepEqual(callbackBucketWhere("today", clock), {
      AND: [open, { scheduledAt: { gte: clock.dayStart, lte: clock.dayEnd } }],
    });
    assert.deepEqual(callbackBucketWhere("upcoming", clock), {
      AND: [open, { scheduledAt: { gt: clock.dayEnd } }],
    });
    assert.deepEqual(callbackBucketWhere("completed", clock), {
      status: CallbackStatus.completed,
    });
  });
});

describe("callbackHistoryWhere", () => {
  it("finds a callback by its note and its line through the call it came from", () => {
    const where = callbackHistoryWhere(org, {
      search: "ops meeting",
      line: "+14155550142",
      campaignId: "campaign",
      userId: "member",
    });
    assert.equal(where.userId, "member");
    const [search, line, campaign] = where.AND as any[];
    assert.deepEqual(search.OR[1], {
      note: { contains: "ops meeting", mode: "insensitive" },
    });
    assert.ok(line.call.is.OR);
    assert.deepEqual(campaign, {
      campaignLead: { is: { campaignId: "campaign" } },
    });
  });
});

describe("CallbackTaskRepository.listForOwner sort=next", () => {
  function build(openTotal: number, closedTotal: number) {
    const finds: { status: unknown; skip: number; take: number }[] = [];
    const segment = (where: any) => where.AND[1].status;
    const prisma = {
      callbackTask: {
        count: async ({ where }: any) =>
          segment(where).in ? openTotal : closedTotal,
        findMany: async ({ where, skip, take }: any) => {
          const status = segment(where);
          finds.push({ status: status.in ? "open" : "closed", skip, take });
          return Array.from({ length: take }, (_, i) => ({
            id: `${status.in ? "open" : "closed"}-${skip + i}`,
            contactId: "contact",
          }));
        },
      },
    };
    return { repo: new CallbackTaskRepository(prisma as never), finds };
  }

  it("lists what is still to call before the rest, cutting pages across both", async () => {
    const first = build(3, 4);
    const page1 = await first.repo.listForOwner(org, {
      sort: "next",
      page: 1,
      limit: 2,
    });
    assert.deepEqual(
      page1.data.map((row) => row.id),
      ["open-0", "open-1"],
    );
    assert.equal(page1.meta.total, 7);
    assert.deepEqual(first.finds, [{ status: "open", skip: 0, take: 2 }]);

    const second = build(3, 4);
    const page2 = await second.repo.listForOwner(org, {
      sort: "next",
      page: 2,
      limit: 2,
    });
    assert.deepEqual(
      page2.data.map((row) => row.id),
      ["open-2", "closed-0"],
    );

    const third = build(3, 4);
    const page3 = await third.repo.listForOwner(org, {
      sort: "next",
      page: 3,
      limit: 2,
    });
    assert.deepEqual(
      page3.data.map((row) => row.id),
      ["closed-1", "closed-2"],
    );
    assert.deepEqual(third.finds, [{ status: "closed", skip: 1, take: 2 }]);
  });
});

describe("CallRepository.summarizeHistory", () => {
  it("counts the tabs without the direction and everything else within it", async () => {
    const counted: string[] = [];
    const prisma = {
      call: {
        count: async ({ where }: any) => {
          const text = JSON.stringify(where);
          counted.push(text);
          if (/"answeredAt"/.test(text)) return 4;
          if (/meeting_booked/.test(text)) return 2;
          const inboundOnly =
            /"in":\["inbound","incoming"\]/.test(text) && !/notIn/.test(text);
          if (inboundOnly) return 3;
          if (/notIn/.test(text)) return 7;
          return 10;
        },
        aggregate: async () => ({ _sum: { durationSeconds: 600 } }),
      },
    };
    const repo = new CallRepository(prisma as never);
    const summary = await repo.summarizeHistory(org, {
      direction: "outbound",
    });
    assert.deepEqual(summary, {
      tabs: { all: 10, outbound: 7, inbound: 3 },
      total: 7,
      connected: 4,
      talkSeconds: 600,
      meetingsBooked: 2,
    });
  });
});
