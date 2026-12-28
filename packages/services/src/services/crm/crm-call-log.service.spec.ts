/// <reference types="node" />

import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CrmError } from "@ringee/platform";
import type { CrmCallLogInput } from "@ringee/platform";
import {
  CrmCallLogService,
  type CrmCallLogSnapshot,
} from "./crm-call-log.service";
import type { ResolvedMatch } from "./crm-matching.service";
import { CrmSyncService } from "./crm-sync.service";

type AnyRecord = Record<string, unknown>;

const connection = {
  id: "conn-1",
  provider: "hubspot",
  status: "active",
  externalAccountId: "123",
} as never;

const call = {
  id: "call-1",
  userId: "u-ana",
  organizationId: "org-1",
  contactId: "contact-1",
  direction: "outbound",
  fromNumber: "+14155550000",
  toNumber: "+14155552671",
  answeredAt: null,
  durationSeconds: 0,
  outcome: null,
  outcomeNote: null,
  dispositionName: null,
  callerIdId: null,
  startedAt: new Date("2026-10-21T10:00:00.000Z"),
  createdAt: new Date("2026-10-21T10:00:00.000Z"),
  endedAt: new Date("2026-10-21T10:00:20.000Z"),
};

const contact = {
  id: "contact-1",
  name: "Ada Lovelace",
  firstName: "Ada",
  lastName: "Lovelace",
  email: "ada@example.com",
  phoneNumber: "+14155552671",
  company: null,
  jobTitle: "Head of Research",
  websiteUrl: "https://analytical.example",
  linkedinUrl: "https://www.linkedin.com/in/ada",
  locationCity: "London",
  locationRegion: null,
  locationPostalCode: null,
  locationCountry: "United Kingdom",
  affiliations: [{ company: { name: "Analytical Engines" } }],
};

function harness(
  opts: {
    linkByPhone?: AnyRecord | null;
    owner?: string | null;
    failRemember?: boolean;
    matchPhone?: (phone: string) => Promise<ResolvedMatch>;
    snapshots?: {
      findByCall: () => AnyRecord[];
      merge: (id: string, patch: AnyRecord) => AnyRecord;
      upsertExisting?: AnyRecord;
    };
    currentCall?: AnyRecord;
  } = {},
) {
  const record = {
    snapshots: [] as AnyRecord[],
    remembered: [] as AnyRecord[],
    uploads: [] as AnyRecord[],
    outboxEvents: [] as AnyRecord[],
    ownerAskedFor: [] as unknown[],
  };
  const service = new CrmCallLogService(
    { listActive: async () => [connection] } as never,
    {
      resolveByPhone: async (_c: unknown, phone: string) =>
        opts.matchPhone?.(phone) ?? {
          link: null,
          candidates: [],
          phoneE164: phone,
        },
      findLinkByPhone: async () => opts.linkByPhone ?? null,
      rememberLoggedRecord: async (_c: unknown, input: AnyRecord) => {
        if (opts.failRemember) throw new Error("db down");
        record.remembered.push(input);
        return input;
      },
    } as never,
    {
      upsertPending: async (input: AnyRecord) => {
        record.snapshots.push(input.payload as AnyRecord);
        return (
          opts.snapshots?.upsertExisting ?? {
            id: "sync-1",
            status: "pending",
            payloadSnapshot: input.payload,
            ...input,
          }
        );
      },
      markStatus: async () => ({}),
      listByCall: async () => opts.snapshots?.findByCall() ?? [],
      mergeSnapshot: async (
        id: string,
        patch: AnyRecord,
        _statuses: string[],
        options?: { afterMerge?: (row: AnyRecord) => Promise<void> },
      ) => {
        const row = opts.snapshots?.merge(id, patch) ?? null;
        if (row) await options?.afterMerge?.(row);
        return row;
      },
    } as never,
    {
      enqueue: async (event: AnyRecord) => {
        record.outboxEvents.push(event);
        return {};
      },
    } as never,
    { findById: async () => contact } as never,
    { findById: async () => opts.currentCall ?? call } as never,
    {
      findById: async () => ({ firstName: "Ana", lastName: "Pérez" }),
    } as never,
    { findById: async () => null } as never,
    { triggerCrmDrain: async () => undefined } as never,
    {
      resolveCrmMemberId: async (_c: unknown, userId: unknown) => {
        record.ownerAskedFor.push(userId);
        return opts.owner ?? null;
      },
    } as never,
    {
      enqueueForLoggedCall: async (
        c: AnyRecord,
        _conn: unknown,
        r: unknown,
      ) => {
        record.uploads.push({ callId: c.id, record: r });
      },
    } as never,
  );
  return { service, record };
}

it("queues answered embedded SDK calls at hangup", async () => {
  const { service, record } = harness();
  await service.handleCallCompleted({
    ...call,
    source: "sdk",
    answeredAt: new Date("2026-10-21T10:00:02.000Z"),
    durationSeconds: 20,
  } as never);
  assert.equal(record.outboxEvents.length, 1);
  assert.equal(record.outboxEvents[0].kind, "call.log");
});

it("merges the disposition when a hangup wins creation of the first snapshot", async () => {
  const live = {
    id: "sync-1",
    callId: call.id,
    provider: "hubspot",
    connectionId: "conn-1",
    status: "pending",
    payloadSnapshot: {
      recordingUrl: "https://recordings.example.test/call.mp3",
    } as AnyRecord,
  };
  const { service, record } = harness({
    currentCall: {
      ...call,
      dispositionName: "Demo booked",
      outcomeNote: "Follow up",
    },
    snapshots: {
      findByCall: () => [],
      upsertExisting: live,
      merge: (_id, patch) => {
        assert.equal(record.outboxEvents.length, 0);
        live.payloadSnapshot = { ...live.payloadSnapshot, ...patch };
        return live;
      },
    },
  });
  await service.enqueueOutcomeUpdate(call.id);
  assert.equal(live.payloadSnapshot.dispositionName, "Demo booked");
  assert.equal(live.payloadSnapshot.notes, "Follow up");
  assert.equal(
    live.payloadSnapshot.recordingUrl,
    "https://recordings.example.test/call.mp3",
  );
  assert.equal(record.outboxEvents[0]?.kind, "call.log");
});

it("queues SDK calls during token refresh and completes matching before pushing", async () => {
  let attempts = 0;
  const { service, record } = harness({
    matchPhone: async (phoneE164) => {
      if (++attempts === 1)
        throw new CrmError("TRANSIENT", true, "refresh in progress");
      return {
        phoneE164,
        candidates: [],
        link: { externalId: "known-person", externalType: "person" } as never,
      };
    },
  });
  await service.handleCallCompleted({ ...call, source: "sdk" } as never);
  assert.equal(record.outboxEvents[0]?.kind, "call.log");
  const input = record.snapshots[0] as unknown as CrmCallLogSnapshot;
  assert.equal(input.matchPendingPhone, "+14155552671");
  await service.prepareForPush(connection, sync, input);
  assert.deepEqual(input.linkedRecords, [
    { externalId: "known-person", externalType: "person" },
  ]);
  assert.equal(attempts, 2);
});

const sync = { id: "sync-1", callId: "call-1" } as never;

function pendingInput(over: Partial<CrmCallLogInput> = {}): CrmCallLogInput {
  return {
    idempotencyKey: "key-1",
    ringeeCallId: "call-1",
    direction: "outbound",
    from: "+14155550000",
    to: "+14155552671",
    startedAt: new Date("2026-10-21T10:00:00.000Z"),
    linkedRecords: [],
    needsPersonCreation: { phoneE164: "+14155552671" },
    ...over,
  };
}

describe("CrmCallLogService — a first call to someone the CRM lacks", () => {
  it("snapshots every detail of the Ringee contact for creating them", async () => {
    const { service, record } = harness();

    await service.enqueueCallLog(call as never);

    assert.deepEqual(record.snapshots[0].needsPersonCreation, {
      phoneE164: "+14155552671",
      displayName: "Ada Lovelace",
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@example.com",
      company: "Analytical Engines",
      jobTitle: "Head of Research",
      website: "https://analytical.example",
      linkedinUrl: "https://www.linkedin.com/in/ada",
      city: "London",
      region: null,
      postalCode: null,
      country: "United Kingdom",
    });
  });

  it("gives the push the owner the call's member is linked to now", async () => {
    const { service, record } = harness({ owner: "owner-ana" });
    const input = pendingInput();

    await service.prepareForPush(connection, sync, input);

    assert.deepEqual(record.ownerAskedFor, ["u-ana"]);
    assert.equal(input.ownerExternalId, "owner-ana");
    assert.deepEqual(input.linkedRecords, []);
  });

  it("logs against a person linked to the number since the snapshot", async () => {
    const { service } = harness({
      linkByPhone: { externalId: "hs-77", externalType: "person" },
    });
    const input = pendingInput();

    await service.prepareForPush(connection, sync, input);

    assert.deepEqual(input.linkedRecords, [
      { externalId: "hs-77", externalType: "person" },
    ]);
  });

  it("remembers the person the log created, then sends the recording to them", async () => {
    const { service, record } = harness();
    const created = { externalId: "hs-501", externalType: "person" } as const;

    await service.afterPush(connection, sync, pendingInput(), {
      record: created,
      activityId: "hs-call-1",
    });

    assert.deepEqual(record.remembered, [
      {
        record: created,
        phoneE164: "+14155552671",
        contactId: "contact-1",
      },
    ]);
    assert.deepEqual(record.uploads, [{ callId: "call-1", record: created }]);
  });

  it("does not re-link a call that was logged against a known record", async () => {
    const { service, record } = harness();
    const known = { externalId: "hs-9", externalType: "person" } as const;

    await service.afterPush(
      connection,
      sync,
      pendingInput({ linkedRecords: [known] }),
      { record: known, activityId: "hs-call-2" },
    );

    assert.deepEqual(record.remembered, []);
    assert.equal(record.uploads.length, 1);
  });

  it("still sends the recording when the person cannot be linked", async () => {
    const { service, record } = harness({ failRemember: true });
    const created = { externalId: "hs-501", externalType: "person" } as const;

    await service.afterPush(connection, sync, pendingInput(), {
      record: created,
    });

    assert.deepEqual(record.uploads, [{ callId: "call-1", record: created }]);
  });

  it("never fails a call that is already in the CRM", async () => {
    const { service } = harness({ failRemember: true });
    await service.afterPush(connection, sync, pendingInput(), {
      record: { externalId: "hs-1", externalType: "person" },
    });
  });
});

describe("CrmCallLogService.manualRetry", () => {
  for (const [status, queued] of [
    ["failed", true],
    ["needs_resolution", true],
    ["in_progress", false],
    ["done", false],
  ] as const)
    it(`${queued ? "queues" : "leaves alone"} a call log that is ${status}`, async () => {
      const row = {
        id: "sync-1",
        callId: call.id,
        connectionId: "conn-1",
        provider: "hubspot",
        status: status as string,
      };
      const events: AnyRecord[] = [];
      const service = new CrmCallLogService(
        {
          findById: async () => connection,
          assertAccess: async () => undefined,
        } as never,
        {} as never,
        {
          findById: async () => ({ ...row }),
          markStatus: async (_id: string, next: string) => {
            row.status = next;
          },
          mergeSnapshot: async (
            _id: string,
            _patch: AnyRecord,
            statuses: string[],
            options: {
              nextStatus: string;
              afterMerge: (merged: AnyRecord, tx: unknown) => Promise<void>;
            },
          ) => {
            if (!statuses.includes(row.status)) return null;
            row.status = options.nextStatus;
            await options.afterMerge(row, "tx");
            return row;
          },
        } as never,
        {
          enqueue: async (event: AnyRecord) => {
            events.push(event);
          },
        } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );

      await service.manualRetry(
        { userId: "u-ana", organizationId: "org-1" },
        row.id,
      );

      assert.equal(row.status, queued ? "pending" : status);
      assert.deepEqual(
        events.map((event) => event.kind),
        queued ? ["call.log"] : [],
      );
    });
});

describe("CrmSyncService call log push", () => {
  it("follows up before settling so a failed settlement never replays the call", async () => {
    const steps: string[] = [];
    const pushed: AnyRecord[] = [];
    let done = false;
    const provider = {
      logCall: async (_creds: unknown, input: AnyRecord) => {
        steps.push("logCall");
        pushed.push({ ...input });
        return {
          record: { externalId: "hs-501", externalType: "person" },
          activityId: "hs-call-1",
        };
      },
    };
    const callLog = {
      prepareForPush: async (_c: unknown, _s: unknown, input: AnyRecord) => {
        steps.push("prepare");
        input.ownerExternalId = "owner-ana";
      },
      afterPush: async (
        _c: unknown,
        _s: unknown,
        _i: unknown,
        result: AnyRecord,
      ) => {
        steps.push(`after:${(result.record as AnyRecord).externalId}`);
      },
    };
    const pending = {
      id: "sync-1",
      callId: "call-1",
      connectionId: "conn-1",
      provider: "hubspot",
      status: "pending",
      payloadSnapshot: {
        startedAt: "2026-10-21T10:00:00.000Z",
        linkedRecords: [],
        needsPersonCreation: { phoneE164: "+14155552671" },
      },
    };
    const service = new CrmSyncService(
      { get: () => provider } as never,
      {
        findById: async () => connection,
        runWithFreshCredentials: async (
          _c: unknown,
          fn: (creds: unknown) => Promise<unknown>,
        ) => fn({ accountId: "123" }),
        touchLastSync: async () => undefined,
      } as never,
      {
        claimDueBatch: async () => [
          {
            id: "evt-1",
            kind: "call.log",
            connectionId: "conn-1",
            provider: "hubspot",
            payload: { syncId: "sync-1" },
            attemptCount: 0,
          },
        ],
        markSent: async () => {
          if (!steps.includes("sent")) {
            steps.push("sent");
            throw new Error("outbox settlement unavailable");
          }
          steps.push("sent");
        },
        scheduleRetry: async () => steps.push("retry"),
      } as never,
      {
        findById: async () => ({
          ...pending,
          status: done ? "done" : "pending",
        }),
        markInProgress: async () => ({
          ...pending,
          payloadSnapshot: {
            ...pending.payloadSnapshot,
            dispositionName: "Demo booked",
          },
        }),
        markDone: async () => {
          done = true;
          steps.push("done");
        },
      } as never,
      callLog as never,
      {} as never,
      {} as never,
    );

    await service.drain();
    await service.drain();

    assert.deepEqual(steps, [
      "prepare",
      "logCall",
      "done",
      "after:hs-501",
      "sent",
      "retry",
      "sent",
    ]);
    assert.equal(pushed[0]?.ownerExternalId, "owner-ana");
    assert.equal(pushed[0]?.dispositionName, "Demo booked");
  });

  async function verifyDispositionHandoff(
    scenario:
      | "normal delivery"
      | "lost response"
      | "confirmed retry"
      | "reconnected portal"
      | "legacy call",
  ) {
    const retry =
      scenario === "lost response" || scenario === "confirmed retry";
    const live = {
      id: "sync-1",
      callId: call.id,
      connectionId: "conn-1",
      provider: "hubspot",
      status: "pending",
      payloadSnapshot: {
        ...pendingInput(),
        dispositionName: null,
      } as AnyRecord,
      externalRecordId: null as string | null,
      externalRecordType: null as string | null,
    };
    const { service: callLog, record } = harness({
      currentCall: {
        ...call,
        dispositionName: "Demo booked",
        outcomeNote: "Follow up on Tuesday.",
      },
      snapshots: {
        findByCall: () => [structuredClone(live)],
        merge: (id, patch) => {
          assert.equal(id, live.id);
          live.payloadSnapshot = { ...live.payloadSnapshot, ...patch };
          return structuredClone(live);
        },
      },
    });
    const notes: AnyRecord[] = [];
    let callWrites = 0;
    let accountId = "123";
    const provider = {
      logCall: async (_credentials: unknown, input: CrmCallLogSnapshot) => {
        if (++callWrites === 2) {
          assert.equal(input.dispositionName, "Demo booked");
          assert.ok(input.dispositionRevision);
          return {
            record: { externalId: "crm-41", externalType: "person" },
            dispositionApplied: scenario === "confirmed retry",
          };
        }
        assert.equal(input.dispositionName, null);
        await callLog.enqueueOutcomeUpdate(call.id);
        assert.equal(record.outboxEvents[0]?.kind, "call.disposition");
        await worker.drain();
        assert.equal(notes.length, 0);
        if (retry) throw new CrmError("TRANSIENT", true, "response lost");
        return { record: { externalId: "crm-41", externalType: "person" } };
      },
      addNote: async (_credentials: unknown, note: AnyRecord) =>
        notes.push(note),
    };
    const events: AnyRecord[] = [
      {
        id: "evt-call",
        connectionId: "conn-1",
        provider: "hubspot",
        kind: "call.log",
        payload: { syncId: live.id },
        attemptCount: 0,
      },
    ];
    const sent: string[] = [];
    const deferred: string[] = [];
    const failed: string[] = [];
    const worker = new CrmSyncService(
      { get: () => provider } as never,
      {
        findById: async () => ({
          ...(connection as AnyRecord),
          externalAccountId: accountId,
        }),
        runWithFreshCredentials: async (
          c: { externalAccountId: string },
          run: (credentials: AnyRecord) => Promise<unknown>,
        ) => run({ accountId: c.externalAccountId }),
        touchLastSync: async () => undefined,
      } as never,
      {
        claimDueBatch: async () =>
          events.length
            ? [events.shift()]
            : record.outboxEvents.map((event) => ({
                ...event,
                id: "evt-note",
              })),
        defer: async (event: { id: string }) => deferred.push(event.id),
        markSent: async (id: string) => sent.push(id),
        markFailed: async (id: string) => failed.push(id),
        scheduleRetry: async (event: AnyRecord) =>
          events.push({ ...event, attemptCount: 1 }),
      } as never,
      {
        findById: async () => structuredClone(live),
        markInProgress: async () => {
          live.status = "in_progress";
          return structuredClone(live);
        },
        scheduleRetry: async () => {
          live.status = "pending";
        },
        markDone: async (_id: string, result: AnyRecord) => {
          live.status = "done";
          live.externalRecordId = result.externalRecordId as string;
          live.externalRecordType = result.externalRecordType as string;
          live.payloadSnapshot.deliveredDispositionRevision =
            result.dispositionRevision;
          if (scenario !== "legacy call")
            live.payloadSnapshot.loggedExternalAccountId =
              result.externalAccountId;
        },
      } as never,
      callLog,
      {} as never,
      {} as never,
    );
    await worker.drain();
    if (retry) await worker.drain();
    if (scenario === "reconnected portal") accountId = "456";
    await worker.drain();
    assert.equal(callWrites, retry ? 2 : 1);
    assert.deepEqual(deferred, ["evt-note"]);
    if (scenario === "reconnected portal" || scenario === "legacy call") {
      assert.deepEqual(failed, ["evt-note"]);
      assert.deepEqual(sent, ["evt-call"]);
      assert.deepEqual(notes, []);
      return;
    }
    assert.deepEqual(sent, ["evt-call", "evt-note"]);
    if (scenario === "confirmed retry") {
      assert.deepEqual(notes, []);
      return;
    }
    assert.equal(notes[0]?.recordId, "crm-41");
    assert.match(
      String(notes[0]?.body),
      /Demo booked[\s\S]*Follow up on Tuesday/,
    );
  }

  it("delivers a disposition saved in flight after the primary call reaches the CRM", () =>
    verifyDispositionHandoff("normal delivery"));
  it("delivers a disposition when HubSpot finds the call after a lost response", () =>
    verifyDispositionHandoff("lost response"));
  it("blocks a disposition follow-up after reconnecting to a different portal", () =>
    verifyDispositionHandoff("reconnected portal"));
  it("settles a disposition follow-up when the adapter confirms that exact revision", () =>
    verifyDispositionHandoff("confirmed retry"));
  it("rejects a legacy disposition follow-up when the original account is unknown", () =>
    verifyDispositionHandoff("legacy call"));
});
