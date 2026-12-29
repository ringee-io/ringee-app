/// <reference types="node" />

import "reflect-metadata";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  FollowUpActivationRepository,
  ProductAnalyticsCursorPosition,
  ProductAnalyticsRepository,
} from "@ringee/database";
import type {
  AnalyticsDeliveryResult,
  ProductAnalyticsProvider,
} from "@ringee/platform";
import { accessRequestIdentity } from "@ringee/platform";
import {
  ProductAnalyticsService,
  analyticsEventUuid,
} from "./product-analytics.service";
import {
  captureJourneyException,
  registerJourneyExceptionSink,
} from "./journey-exceptions";

type Row = Record<string, any>;

const PERSONAL = {
  userId: "11111111-1111-4111-8111-111111111111",
  organizationId: null,
};
const ORG = {
  userId: "22222222-2222-4222-8222-222222222222",
  organizationId: "33333333-3333-4333-8333-333333333333",
};
/** As the browser's SDK names somebody who has not signed in. */
const VISITOR = "01990000-1111-7222-8333-444444444444";

function build(
  options: {
    enabled?: boolean;
    delivery?: AnalyticsDeliveryResult[];
    claimed?: Row[];
    earlierConnected?: boolean;
    /** Extra repository methods (projection reads, cursors). */
    repo?: Row;
  } = {},
) {
  const recorded: Row[] = [];
  const marks: Row[] = [];
  const batches: Row[][] = [];
  const exceptions: Row[] = [];
  let claimCalls = 0;
  const deliveries = [...(options.delivery ?? [{ ok: true }])];
  const provider: ProductAnalyticsProvider = {
    enabled: options.enabled ?? true,
    errorTrackingEnabled: options.enabled ?? true,
    sendBatch: async (events) => {
      batches.push(events as unknown as Row[]);
      return deliveries.shift() ?? { ok: true };
    },
    captureException: (error, context) => {
      exceptions.push({ error, context });
    },
    shutdown: async () => undefined,
  };
  const repo = {
    recordMany: async (rows: Row[]) => {
      recorded.push(...rows);
      return rows.length;
    },
    claimDue: async () => {
      claimCalls += 1;
      return claimCalls === 1 ? (options.claimed ?? []) : [];
    },
    markSent: async (ids: string[]) => {
      marks.push({ kind: "sent", ids });
      return ids.length;
    },
    markAttemptFailed: async (ids: string[], _token: string, input: Row) => {
      marks.push({ kind: "failed", ids, ...input });
      return ids.length;
    },
    markSkipped: async (ids: string[]) => {
      if (ids.length) marks.push({ kind: "skipped", ids });
      return ids.length;
    },
    callsById: async () => [],
    distinctIdsByEventKey: async () => new Map(),
    skipDue: async () => 7,
    pruneSettled: async () => 0,
    hadEarlierConnectedCall: async () => options.earlierConnected ?? false,
    ...options.repo,
  } as unknown as ProductAnalyticsRepository;
  const service = new ProductAnalyticsService(
    repo,
    {
      listAdoptedAfter: async () => [],
      findAdoptedForWorkspaceKeys: async () => [],
    } as unknown as FollowUpActivationRepository,
    provider,
  );
  return { service, recorded, marks, batches, exceptions };
}

function call(overrides: Row = {}) {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    userId: PERSONAL.userId,
    organizationId: null,
    direction: "outbound",
    fromNumber: "+13055550190",
    toNumber: "+17865550193",
    answeredAt: new Date("2026-11-11T10:00:00Z"),
    durationSeconds: 95,
    outcome: null,
    outcomeRevision: 0,
    clientState: null,
    source: "web",
    ...overrides,
  } as never;
}

describe("ProductAnalyticsService — the stored fact", () => {
  it("keeps only allowlisted properties and adds the workspace group", () => {
    const { service } = build();
    const row = service.toRow({
      event: "followup_configuration_saved",
      key: "activation-1:r2",
      occurredAt: new Date("2026-11-11T10:00:00Z"),
      workspace: ORG,
      humanUserId: ORG.userId,
      properties: {
        entry_source: "meeting_booked",
        missing_requirements: ["get_number", "Valeria +1 786 555 0193"],
        contact_phone: "+17865550193",
        note: "call me at maria@example.com",
      },
    });
    const properties = row.properties as Row;
    assert.equal(row.distinctId, ORG.userId);
    assert.equal(properties.entry_source, "meeting_booked");
    assert.deepEqual(properties.missing_requirements, ["get_number"]);
    assert.equal(properties.contact_phone, undefined);
    assert.equal(properties.note, undefined);
    assert.equal(
      properties.workspace_key,
      `organization:${ORG.organizationId}`,
    );
    assert.equal(properties.workspace_type, "organization");
    assert.deepEqual(properties.$groups, {
      workspace: `organization:${ORG.organizationId}`,
    });
    assert.equal(properties.actor_type, "human");
    assert.equal(properties.occurred_at, "2026-11-11T10:00:00.000Z");
  });

  it("derives one stable UUID per evidence key, so a resend deduplicates", () => {
    const { service } = build();
    const fact = {
      event: "credit_topup_confirmed" as const,
      key: "topup-1",
      occurredAt: new Date(),
      workspace: PERSONAL,
    };
    const first = service.toRow(fact);
    const again = service.toRow({ ...fact, occurredAt: new Date(0) });
    assert.equal(first.id, again.id);
    assert.equal(first.eventKey, "credit_topup_confirmed:topup-1");
    assert.match(
      first.id!,
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    assert.notEqual(analyticsEventUuid("a:1"), analyticsEventUuid("a:2"));
  });

  it("never reports an AI or system fact as a human's", () => {
    const { service } = build();
    const ai = service.toRow({
      event: "followup_business_result_recorded",
      key: "action-1",
      occurredAt: new Date(),
      workspace: PERSONAL,
      humanUserId: PERSONAL.userId,
    });
    assert.equal(ai.distinctId, `ai:personal:${PERSONAL.userId}`);
    assert.equal((ai.properties as Row).actor_type, "ai");
    // A human fact without a known human is the system's.
    const orphan = service.toRow({
      event: "credit_checkout_started",
      key: "cs_1",
      occurredAt: new Date(),
      workspace: PERSONAL,
    });
    assert.equal(orphan.distinctId, `system:personal:${PERSONAL.userId}`);
    assert.equal((orphan.properties as Row).actor_type, "system");
  });

  it("keeps a personal workspace and an organization in disjoint keys", () => {
    const { service } = build();
    const own = service.identity({ userId: ORG.userId, organizationId: null });
    const team = service.identity(ORG);
    assert.equal(own.workspace.key, `personal:${ORG.userId}`);
    assert.equal(team.workspace.key, `organization:${ORG.organizationId}`);
    assert.equal(own.distinctId, team.distinctId);
  });
});

describe("ProductAnalyticsService — producers", () => {
  it("records a connected human call once, with whether it is the first", async () => {
    const { service, recorded } = build({ earlierConnected: false });
    await service.callEnded(call());
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0]!.event, "human_call_connected");
    assert.equal(
      recorded[0]!.eventKey,
      `human_call_connected:${(call() as Row).id}`,
    );
    assert.equal(recorded[0]!.properties.is_first_for_workspace, true);
    assert.equal(recorded[0]!.properties.duration_bucket, "30s-2m");
  });

  it("keeps a connected call back until its outcome had time to be saved", async () => {
    const { service, recorded } = build();
    const before = Date.now();
    await service.callEnded(call());
    const waits = recorded[0]!.nextAttemptAt.getTime() - before;
    assert.ok(waits >= 30 * 60_000 && waits < 31 * 60_000);
    // The time of the call itself stays.
    assert.equal(
      recorded[0]!.occurredAt.toISOString(),
      "2026-11-11T10:00:00.000Z",
    );
    await service.outcomeRecorded(PERSONAL, call({ outcome: "sale" }), null);
    assert.equal(recorded[1]!.nextAttemptAt, undefined);
  });

  it("records AI activation with a technical identity and a stable replay key", async () => {
    const queries: Row[] = [];
    const { service, recorded } = build({
      repo: {
        hadEarlierConnectedCall: async (input: Row, operator: string) => {
          queries.push({ ...input, operator });
          return false;
        },
      },
    });
    const aiCall = call({ source: "ai_voice_agent", ...ORG });
    await service.callEnded(aiCall);
    await service.callEnded(aiCall);
    assert.equal(recorded[0]!.event, "ai_call_connected");
    assert.equal(recorded[0]!.eventKey, recorded[1]!.eventKey);
    assert.equal(recorded[0]!.id, recorded[1]!.id);
    assert.equal(
      recorded[0]!.distinctId,
      `ai:organization:${ORG.organizationId}`,
    );
    assert.equal(recorded[0]!.properties.actor_type, "ai");
    assert.equal(recorded[0]!.properties.is_first_for_workspace, true);
    assert.equal(recorded[0]!.properties.call_surface, undefined);
    assert.equal(recorded[0]!.properties.toNumber, undefined);
    assert.equal(queries[0]!.operator, "ai");
    assert.equal(queries[0]!.organizationId, ORG.organizationId);
  });

  it("does not mark subsequent AI calls as first or count unconnected AI attempts", async () => {
    const { service, recorded } = build({ earlierConnected: true });
    await service.callEnded(call({ source: "ai_voice_agent" }));
    assert.equal(recorded[0]!.properties.is_first_for_workspace, false);
    assert.equal(recorded[0]!.distinctId, `ai:personal:${PERSONAL.userId}`);
    await service.callEnded(
      call({ source: "ai_voice_agent", answeredAt: null }),
    );
    await service.callEnded(
      call({ source: "ai_voice_agent", outcome: "voicemail" }),
    );
    await service.callEnded(
      call({ source: "ai_voice_agent", outcome: "no_answer" }),
    );
    assert.equal(recorded.length, 1);
  });

  it("skips unanswered calls and voicemail outcomes", async () => {
    const { service, recorded } = build();
    await service.callEnded(call({ answeredAt: null }));
    await service.callEnded(call({ outcome: "voicemail" }));
    assert.equal(recorded.length, 0);
  });

  it("keys an outcome by its revision, so saving it again is the same fact", async () => {
    const { service, recorded } = build();
    await service.outcomeRecorded(
      PERSONAL,
      call({ outcome: "interested", outcomeRevision: 3 }),
      "scheduled",
    );
    assert.equal(
      recorded[0]!.eventKey,
      `call_outcome_recorded:${(call() as Row).id}:r3`,
    );
    assert.equal(recorded[0]!.properties.follow_up_state, "scheduled");
    assert.equal(recorded[0]!.properties.conversation, true);
  });

  it("bounds a checkout's entry point", async () => {
    const { service, recorded } = build();
    await service.checkoutStarted(PERSONAL, {
      reference: "pi_123",
      amountUsd: 25,
      kind: "payment_intent",
      entryPoint: "https://evil.example/?phone=+17865550193",
    });
    assert.equal(recorded[0]!.properties.entry_point, "other");
    assert.equal(recorded[0]!.eventKey, "credit_checkout_started:pi_123");
  });

  it("stores and sends nothing while analytics is off", async () => {
    const { service, recorded } = build({ enabled: false });
    await service.callEnded(call());
    await service.firstListCompleted(PERSONAL, {
      contactCount: 1,
      rewardOffered: true,
      rewardGranted: 1,
    });
    assert.equal(recorded.length, 0);
  });
});

describe("ProductAnalyticsService — projection", () => {
  it("records rows committed late behind the cursor, page by page across ticks", async () => {
    const now = new Date("2026-11-11T12:00:00Z");
    const minute = 60_000;
    // 250 sign-ups that committed after the main cursor had passed them.
    const users = Array.from({ length: 250 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      createdAt: new Date(now.getTime() - 30 * minute + index * 2_000),
    }));
    const cursors = new Map<string, { at: Date; id: string | null }>([
      ["signups", { at: new Date(now.getTime() - minute), id: null }],
      ["signups:late", { at: new Date(now.getTime() - 31 * minute), id: null }],
    ]);
    const none = async () => [];
    const { service, recorded } = build({
      repo: {
        organizationsAfter: none,
        submittedAccessRequestsAfter: none,
        approvedAccessRequestsAfter: none,
        topupsAfter: none,
        grantsAfter: none,
        meetingActionsAfter: none,
        remindersPlannedAfter: none,
        objectiveEventsAfter: none,
        linesAcquiredAfter: none,
        getCursor: async (source: string) => cursors.get(source) ?? null,
        saveCursor: async (
          source: string,
          position: { at: Date; id: string | null },
        ) => {
          cursors.set(source, position);
        },
        usersAfter: async (
          cursor: { at: Date; id: string | null },
          upTo: Date,
          take: number,
        ) =>
          users
            .filter(
              (user) =>
                user.createdAt <= upTo &&
                (user.createdAt > cursor.at ||
                  (cursor.id !== null &&
                    user.createdAt.getTime() === cursor.at.getTime() &&
                    user.id > cursor.id)),
            )
            .slice(0, take),
      },
    });
    await service.project(now);
    assert.equal(recorded.length, 200);
    await service.project(new Date(now.getTime() + minute));
    assert.deepEqual(
      new Set(recorded.map((row) => row.eventKey)),
      new Set(users.map((user) => `signup_completed:${user.id}`)),
    );
  });
});

describe("ProductAnalyticsService — access acquisition", () => {
  const requestId = "55555555-5555-4555-8555-555555555555";
  const occurredAt = new Date("2026-12-19T10:00:00Z");

  it("preserves exact public paths and drops arbitrary user-supplied slugs", () => {
    const { service } = build();
    const path = (landingPath: string) =>
      service.toRow({
        event: "access_request_submitted",
        key: requestId,
        occurredAt,
        workspace: null,
        properties: { landing_path: landingPath },
      }).properties.landing_path;
    const guide = "/guides/ringee-open-source-self-hosted-security";
    assert.equal(path(guide), guide);
    assert.equal(
      path("/es/numero-de-estados-unidos"),
      "/es/numero-de-estados-unidos",
    );
    assert.equal(path("/guides/internal-customer-label"), null);
    assert.equal(path(`${guide}?token=example`), null);
    assert.equal(path("/c/private"), null);
  });

  it("projects requests and approvals before the first tick and retries missing facts", async () => {
    const now = new Date(occurredAt.getTime() + 3 * 60_000);
    const accountCreatedAt = new Date(occurredAt.getTime() + 20_000);
    const cursors = new Map<string, ProductAnalyticsCursorPosition>();
    const cohort = {
      id: requestId,
      createdAt: occurredAt,
      landingPath: "/guides/ringee-open-source-self-hosted-security",
      acquisitionChannel: "organic_search",
    };
    const recorded: Row[] = [];
    let failOnce = true;
    const { service } = build({
      repo: {
        getCursor: async (source: string) => cursors.get(source) ?? null,
        saveCursor: async (
          source: string,
          cursor: ProductAnalyticsCursorPosition,
        ) => {
          if (source.startsWith("access_request_")) cursors.set(source, cursor);
        },
        submittedAccessRequestsAfter: async (
          { at }: ProductAnalyticsCursorPosition,
          upTo: Date,
        ) => (at < occurredAt && occurredAt <= upTo ? [cohort] : []),
        approvedAccessRequestsAfter: async (
          { at }: ProductAnalyticsCursorPosition,
          upTo: Date,
        ) =>
          at < accountCreatedAt && accountCreatedAt <= upTo
            ? [{ id: requestId, accountCreatedAt, userId: null }]
            : [],
        recordMany: async (rows: Row[]) => {
          if (failOnce && rows[0]?.event === "access_request_submitted") {
            failOnce = false;
            throw new Error("outbox unavailable");
          }
          recorded.push(...rows);
          return rows.length;
        },
      },
    });
    await service.project(now);
    await service.project(now);
    assert.deepEqual(
      recorded.map(({ event }) => event),
      ["access_request_approved"],
    );
    await service.project(now);
    const [approval, submission] = recorded;
    assert.equal(recorded.length, 2);
    assert.equal(approval?.occurredAt, accountCreatedAt);
    assert.equal(approval?.properties.access_request_id, requestId);
    assert.equal(submission?.occurredAt, occurredAt);
    assert.equal(submission?.properties.access_request_id, requestId);
    assert.equal(submission?.properties.landing_path, cohort.landingPath);
    assert.equal(
      submission?.properties.acquisition_channel,
      cohort.acquisitionChannel,
    );
  });

  it("files a request under the visitor who sent it", async () => {
    const { service, recorded } = build();
    const request = {
      id: requestId,
      createdAt: occurredAt,
      landingPath: "/pricing",
      acquisitionChannel: "organic_search",
      // The rest of the row, contact details included, stays here.
      email: "valeria@example.test",
    };
    await service.accessRequestSubmitted(request, VISITOR);
    assert.equal(
      recorded[0]!.eventKey,
      `access_request_submitted:${requestId}`,
    );
    assert.equal(recorded[0]!.distinctId, VISITOR);
    assert.equal(recorded[0]!.properties.actor_type, "human");
    assert.equal(recorded[0]!.properties.landing_path, "/pricing");
    assert.doesNotMatch(JSON.stringify(recorded[0]), /example\.test/);

    // No id, or one that is not a visitor's: the request stands for them.
    for (const sent of [undefined, "", "system:global", PERSONAL.userId]) {
      recorded.length = 0;
      await service.accessRequestSubmitted(request, sent);
      assert.equal(recorded[0]!.distinctId, accessRequestIdentity(requestId));
    }
  });

  /** One tick over an approved request and the user row of its account. */
  async function projectApproval(submittedAs: string | null, userId: string) {
    const cursors = new Map<string, ProductAnalyticsCursorPosition>();
    const none = async () => [];
    const { service, recorded } = build({
      repo: {
        getCursor: async (source: string) =>
          cursors.get(source) ?? { at: new Date(0), id: null },
        saveCursor: async (
          source: string,
          cursor: ProductAnalyticsCursorPosition,
        ) => {
          cursors.set(source, cursor);
        },
        organizationsAfter: none,
        topupsAfter: none,
        grantsAfter: none,
        meetingActionsAfter: none,
        remindersPlannedAfter: none,
        objectiveEventsAfter: none,
        linesAcquiredAfter: none,
        submittedAccessRequestsAfter: none,
        distinctIdsByEventKey: async (keys: string[]) =>
          new Map(
            submittedAs === null ? [] : keys.map((key) => [key, submittedAs]),
          ),
        usersAfter: async ({ at }: ProductAnalyticsCursorPosition) =>
          at < occurredAt
            ? [
                {
                  id: userId,
                  createdAt: occurredAt,
                  accessRequestId: requestId,
                },
              ]
            : [],
        approvedAccessRequestsAfter: async ({
          at,
        }: ProductAnalyticsCursorPosition) =>
          at < occurredAt
            ? [{ id: requestId, accountCreatedAt: occurredAt, userId }]
            : [],
      },
    });
    await service.project(new Date(occurredAt.getTime() + 60_000));
    return (event: string) => recorded.filter((row) => row.event === event);
  }

  it("continues the visit in the account the request opened", async () => {
    const facts = await projectApproval(VISITOR, ORG.userId);
    assert.equal(facts("access_request_approved")[0]!.distinctId, VISITOR);
    assert.equal(facts("signup_completed")[0]!.distinctId, ORG.userId);
    // Found from the user and from the request, and one fact all the same.
    const links = facts("visitor_identified");
    assert.ok(links.length > 1);
    assert.equal(new Set(links.map((row) => row.id)).size, 1);
    assert.equal(links[0]!.distinctId, ORG.userId);
    assert.equal(links[0]!.properties.visitor_id, VISITOR);
  });

  it("never merges an identity that is not a visitor's into the account", async () => {
    // How submissions were recorded before they had a visitor, and a person.
    for (const recordedAs of ["system:global", PERSONAL.userId, null]) {
      const facts = await projectApproval(recordedAs, ORG.userId);
      const own = accessRequestIdentity(requestId);
      assert.equal(facts("access_request_approved")[0]!.distinctId, own);
      for (const link of facts("visitor_identified")) {
        assert.equal(link.properties.visitor_id, own);
      }
    }
  });

  it("files a payment under its payer, with the request that brought them", async () => {
    const { service, recorded } = build({
      repo: {
        approvedAccessRequestForUser: async (id: string) =>
          id === PERSONAL.userId ? { id: requestId } : null,
      },
    });
    await service.recordOrganizationSubscriptionPaid(
      "invoice-1",
      PERSONAL.userId,
      occurredAt,
    );
    await service.recordOrganizationSubscriptionPaid(
      "invoice-1",
      PERSONAL.userId,
      occurredAt,
    );
    await service.recordOrganizationSubscriptionPaid(
      "invoice-2",
      ORG.userId,
      occurredAt,
    );
    const [paid, retried, invited] = recorded;
    assert.equal(paid?.id, retried?.id);
    assert.equal(paid?.distinctId, PERSONAL.userId);
    assert.equal(paid?.properties.access_request_id, requestId);
    assert.equal(paid?.properties.invoice_id, undefined);
    // Somebody who never asked for access pays all the same.
    assert.equal(invited?.distinctId, ORG.userId);
    assert.equal("access_request_id" in invited!.properties, false);
  });

  it("lets the webhook retry payer lookup and outbox errors", async () => {
    const failure = new Error("Database temporarily unavailable");
    const fail = async () => {
      throw failure;
    };
    for (const repo of [
      { approvedAccessRequestForUser: fail },
      {
        approvedAccessRequestForUser: async () => ({ id: requestId }),
        recordMany: fail,
      },
    ]) {
      const { service } = build({ repo });
      await assert.rejects(
        service.recordOrganizationSubscriptionPaid(
          "invoice-1",
          PERSONAL.userId,
          occurredAt,
        ),
        failure,
      );
    }
  });
});

describe("ProductAnalyticsService — delivery", () => {
  const due = [
    {
      id: "55555555-5555-5555-8555-555555555555",
      event: "signup_completed",
      distinctId: PERSONAL.userId,
      occurredAt: new Date("2026-11-11T09:00:00Z"),
      properties: { schema_version: 1 },
      attemptCount: 1,
    },
  ];

  it("ships due facts with their stable id and original time", async () => {
    const { service, batches, marks } = build({ claimed: due });
    const result = await service.drain(new Date("2026-11-11T10:00:00Z"));
    assert.equal(result.sent, 1);
    assert.equal(batches[0]![0]!.uuid, due[0]!.id);
    assert.equal(
      (batches[0]![0]!.timestamp as Date).toISOString(),
      "2026-11-11T09:00:00.000Z",
    );
    assert.equal(marks[0]!.kind, "sent");
  });

  /** A connected-call fact as `callEnded` left it, once its wait is over. */
  const connected = (id: string) => ({
    ...due[0]!,
    id: analyticsEventUuid(`human_call_connected:${id}`),
    event: "human_call_connected",
    eventKey: `human_call_connected:${id}`,
    properties: { is_first_for_workspace: true, duration_bucket: "unknown" },
  });

  it("leaves out a call marked as reaching nobody after it ended", async () => {
    const claimed = ["voicemail", "no_answer", "sale", "none", "gone"].map(
      (id) => connected(id),
    );
    const { service, batches, marks } = build({
      claimed: [...due, ...claimed],
      earlierConnected: true,
      repo: {
        callsById: async (ids: string[]) => {
          assert.equal(ids.length, claimed.length);
          return [
            call({ id: "voicemail", outcome: "voicemail" }),
            call({ id: "no_answer", outcome: "no_answer" }),
            call({ id: "sale", outcome: "sale" }),
            call({ id: "none", outcome: null }),
          ];
        },
      },
    });
    const result = await service.drain();
    assert.deepEqual(
      batches[0]!.map((event) => event.uuid),
      [due[0], claimed[2], claimed[3], claimed[4]].map((row) => row!.id),
    );
    assert.deepEqual(marks[0], {
      kind: "skipped",
      ids: [claimed[0]!.id, claimed[1]!.id],
    });
    assert.equal(result.sent, 4);
    assert.equal(result.skipped, 2);
    // Described as the call is now, not as it was when it ended...
    assert.equal(batches[0]![1]!.properties.is_first_for_workspace, false);
    assert.equal(batches[0]![1]!.properties.duration_bucket, "30s-2m");
    // ...unless there is no call left to look at.
    assert.deepEqual(batches[0]![3]!.properties, claimed[4]!.properties);
  });

  it("sends nothing when every claimed call was overruled", async () => {
    const { service, batches, marks } = build({
      claimed: [connected("voicemail")],
      repo: {
        callsById: async () => [
          call({ id: "voicemail", outcome: "voicemail" }),
        ],
      },
    });
    assert.equal((await service.drain()).skipped, 1);
    assert.equal(batches.length, 0);
    assert.equal(marks.length, 1);
  });

  it("backs off on a retryable failure and never blocks the caller", async () => {
    const { service, marks } = build({
      claimed: due,
      delivery: [{ ok: false, retryable: true, code: "http_503" }],
    });
    const result = await service.drain(new Date("2026-11-11T10:00:00Z"));
    assert.equal(result.retried, 1);
    assert.equal(marks[0]!.kind, "failed");
    assert.equal(marks[0]!.giveUp, false);
    assert.equal(marks[0]!.errorCode, "http_503");
  });

  it("gives up on a payload the provider refuses as invalid", async () => {
    const { service, marks } = build({
      claimed: due,
      delivery: [{ ok: false, retryable: false, code: "http_400" }],
    });
    const result = await service.drain();
    assert.equal(result.failed, 1);
    assert.equal(marks[0]!.giveUp, true);
  });

  it("skips due facts instead of sending them when analytics is off", async () => {
    const { service, batches } = build({ enabled: false, claimed: due });
    const result = await service.drain();
    assert.equal(result.skipped, 7);
    assert.equal(batches.length, 0);
  });
});

describe("Journey exception capture", () => {
  it("is a no-op without a sink and never throws through a failing one", () => {
    registerJourneyExceptionSink(null);
    captureJourneyException(new Error("x"), {
      component: "Test",
      operation: "test.op",
      journeyStep: "test",
    });
    registerJourneyExceptionSink(() => {
      throw new Error("sink down");
    });
    assert.doesNotThrow(() =>
      captureJourneyException(new Error("x"), {
        component: "Test",
        operation: "test.op",
        journeyStep: "test",
      }),
    );
    registerJourneyExceptionSink(null);
  });

  it("hands the SDK a sanitized copy with bounded context", () => {
    const { service, exceptions } = build();
    service.captureException(
      new Error("Telnyx refused +17865550193 for maria@example.com"),
      {
        component: "NumberPurchasedService",
        operation: "numbers.lookup",
        journeyStep: "number_lookup",
        workspace: PERSONAL,
        correlation: {
          meeting: "66666666-6666-4666-8666-666666666666",
          "bad key": "x",
        },
      },
    );
    const captured = exceptions[0]!;
    assert.doesNotMatch(
      captured.error.message,
      /7865550193|maria@example\.com/,
    );
    assert.equal(captured.context.properties.operation, "numbers.lookup");
    assert.equal(
      captured.context.properties.correlation_meeting,
      "66666666-6666-4666-8666-666666666666",
    );
    assert.equal(captured.context.properties["correlation_bad key"], undefined);
    assert.deepEqual(captured.context.groups, {
      workspace: `personal:${PERSONAL.userId}`,
    });
  });
});
