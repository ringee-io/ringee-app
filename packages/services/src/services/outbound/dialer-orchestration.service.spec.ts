/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import {
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from "@nestjs/common";
import { AgentSessionService } from "./agent-session.service";
import { CallAttemptService } from "./call-attempt.service";
import { DialerOrchestrationService } from "./dialer-orchestration.service";
import { LeadQueueService } from "./lead-queue.service";
import { RetryEngine } from "./retry-engine.service";
import type {
  NumberPurchased,
  PoolMemberWithNumber,
  LeadTimezoneSelection,
  CampaignDialScheduleRead,
} from "@ringee/database";
import { PHONE_TIMEZONE_RESOLUTION_VERSION } from "@ringee/platform";
import {
  CampaignAssignmentChangedError,
  type CampaignAttemptAssignment,
} from "@ringee/database";
import { CallerIdRotationService } from "../caller-id-rotation/caller-id-rotation.service";
import { NumberPurchasedService } from "../number.purchased.service";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Let every other pending async writer run, the way a DB round-trip does. */
const roundTrip = () => new Promise((resolve) => setImmediate(resolve));

async function within<T>(pending: Promise<T>): Promise<T> {
  let timer!: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Timed out waiting for activation")),
          1_000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

interface SessionRow {
  id: string;
  campaignId: string;
  userId: string;
  organizationId: string;
  status: string;
  currentLeadId: string | null;
  lastHeartbeat: Date;
  eventStreamId: string | null;
  startedAt: Date;
  reservedAt: Date | null;
  endedAt: Date | null;
  callsAttempted: number;
  callsConnected: number;
  totalTalkSec: number;
  updatedAt: Date;
}

interface LeadRow {
  id: string;
  campaignId: string;
  status: string;
  lockedBy: string | null;
  lockedAt: Date | null;
  attempts: number;
  priority: number;
  nextCallAt: Date | null;
  lastCallAt: Date | null;
  createdAt: Date;
  metadata: null;
  phoneTimezone?: string | null;
  phoneTimezonePhone?: string | null;
  phoneTimezoneVersion?: string | null;
  contact: { id: string; name: string; phoneNumber: string };
}

interface AttemptRow {
  id: string;
  campaignId: string;
  campaignLeadId: string;
  agentSessionId: string | null;
  sessionStartedAt: Date | null;
  sessionReservedAt: Date | null;
  createdAt: Date;
  agentUserId: string;
  attemptNumber: number;
  status: string;
  callId: string | null;
  initiatedAt: Date;
  answeredAt: Date | null;
  endedAt: Date | null;
  durationSec: number | null;
  hangupCause: string | null;
  dispositionId: string | null;
  dispositionCode: string | null;
  dispositionNote: string | null;
  dispositionOutcome?: string | null;
  dispositionedAt: Date | null;
}

const LIVE_ATTEMPT = ["created", "dialing", "ringing", "answered", "in_call"];
const UNDIALED_ATTEMPT = ["created", "dialing"];
const RELEASABLE_LEAD = ["locked", "dialing", "in_call", "wrap_up"];

/**
 * The real orchestrator, session, attempt and queue services over in-memory
 * repositories that keep Prisma's semantics: every compare-and-set checks and
 * writes in one step, and every call yields first, like a round-trip would.
 */
function createWorld(
  options: {
    dialerMode?: string;
    leads?: number;
    preCheckDelayMs?: number;
    /** Exercise the real selector instead of the dial-gate stub. */
    callerIds?: Array<{ id: string; phoneNumber: string }>;
    /** The shared outbound clock (CPS-002); absent, dialing is not paced. */
    dispatch?: unknown;
  } = {},
) {
  const campaign = {
    id: "campaign-1",
    organizationId: "org-1",
    callerIdId: null,
    numberPurchasedId: "number-1" as string | null,
    externalNumberId: null as string | null,
    rotationNumberIds: [] as string[],
    maxAttempts: 3,
    retryDelayMin: 60,
    timezone: "UTC",
    respectLeadTimezone: false,
    workStartMin: 0,
    workEndMin: 1440,
    workDays: [0, 1, 2, 3, 4, 5, 6],
    dialerMode: options.dialerMode ?? "progressive",
    status: "active",
  };

  const sessions = new Map<string, SessionRow>();
  const leads = new Map<string, LeadRow>();
  const attempts = new Map<string, AttemptRow>();
  const events: Array<{ channel: string; type: string; data: any }> = [];
  const leaseReleases: string[] = [];
  let attemptSeq = 0;

  sessions.set("session-1", {
    id: "session-1",
    campaignId: campaign.id,
    userId: "user-1",
    organizationId: "org-1",
    status: "ready",
    currentLeadId: null,
    lastHeartbeat: new Date(),
    eventStreamId: null,
    startedAt: new Date(),
    reservedAt: null,
    endedAt: null,
    callsAttempted: 0,
    callsConnected: 0,
    totalTalkSec: 0,
    updatedAt: new Date(),
  });
  for (let i = 1; i <= (options.leads ?? 2); i++) {
    leads.set(`lead-${i}`, {
      id: `lead-${i}`,
      campaignId: campaign.id,
      status: "queued",
      lockedBy: null,
      lockedAt: null,
      attempts: 0,
      priority: 0,
      nextCallAt: null,
      lastCallAt: null,
      createdAt: new Date(Date.now() - 10_000 + i),
      metadata: null,
      contact: {
        id: `contact-${i}`,
        name: `Lead ${i}`,
        phoneNumber: `+1212555000${i}`,
      },
    });
  }

  const guard = {
    busy: null as { id: string } | null,
    allow: true,
    preChecks: 0,
    findOccupyingCall: async () => {
      guard.preChecks += 1;
      await sleep(options.preCheckDelayMs ?? 0);
      return guard.busy;
    },
    requestDial: async () =>
      guard.allow
        ? { allowed: true }
        : { allowed: false, message: "You already have a call in progress." },
    releasePending: async (_userId: string, deviceId: string) => {
      leaseReleases.push(deviceId);
    },
  };
  /** The external carrier pre-flight (`CallService`). */
  const carrier = {
    error: null as Error | null,
    prepared: [] as Array<{
      ctx: { userId: string; organizationId: string | null };
      numberId: string;
      destination: string;
      callAttemptId?: string;
    }>,
    abandoned: [] as string[],
    prepareExternalOutbound: async (
      ctx: { userId: string; organizationId: string | null },
      numberId: string,
      destination: string,
      opts: { callAttemptId?: string } = {},
    ) => {
      await roundTrip();
      if (carrier.error) throw carrier.error;
      carrier.prepared.push({
        ctx,
        numberId,
        destination,
        callAttemptId: opts.callAttemptId,
      });
      return {
        phoneNumber: "+34910000000",
        numberId: null,
        rotated: false,
        reason: "external_carrier",
        destinationUri: "sip:rco-key@ringee.sip.telnyx.com",
        callToken: `token-${carrier.prepared.length}`,
      };
    },
    abandonExternalOutbound: async (_ctx: unknown, token: string) => {
      carrier.abandoned.push(token);
    },
    issueDialAuthorization: () => "dial-token",
  };
  const rotation = {
    enabled: true,
    selections: 0,
    phoneNumber: "+12125559999" as string | null,
    reason: "rotated",
    selectForDial: async (
      _ctx: unknown,
      _destination: string,
      fixed: { phoneNumber: string | null },
    ) => {
      rotation.selections += 1;
      return {
        phoneNumber: rotation.enabled
          ? rotation.phoneNumber
          : fixed.phoneNumber,
        numberId: null,
        rotated: !!rotation.phoneNumber,
        reason: rotation.reason,
      };
    },
  };
  const callerPool = (options.callerIds ?? []).map(
    (n) =>
      ({
        numberId: n.id,
        number: {
          ...n,
          userId: "user-1",
          organizationId: "org-1",
          kind: "purchased",
          status: "active",
          isoCountry: "US",
          allowedOutboundSources: [],
          allowedOutboundUserIds: [],
        } as unknown as NumberPurchased,
        participating: true,
        rotationStatus: "active",
        healthScore: 100,
        dailyCap: null,
        lastUsedAt: null,
      }) as PoolMemberWithNumber,
  );
  const rotationRepo = {
    findSettings: async () => ({
      enabled: true,
      strategy: "local_presence",
      defaultDailyCap: 50,
    }),
    listPoolMembers: async () => callerPool,
    findEligibleMembers: async () =>
      callerPool
        .filter((m) => m.participating && m.rotationStatus === "active")
        .map((m) => ({ ...m })),
    usageForNumbers: async () => new Map(),
    markUsed: async (id: string, previous: Date | null) => {
      await roundTrip();
      const current = callerPool.find((m) => m.numberId === id)!;
      if (current.lastUsedAt?.getTime() !== previous?.getTime()) return false;
      current.lastUsedAt = new Date(
        Math.max(Date.now(), (previous?.getTime() ?? 0) + 1),
      );
      return true;
    },
  };
  const numberRepo = {
    findRotatable: async () => callerPool.map((m) => m.number),
  };
  const realRotation = new CallerIdRotationService(
    rotationRepo as never,
    numberRepo as never,
    {
      listOutboundCallerIds:
        NumberPurchasedService.prototype.listOutboundCallerIds,
      numberPurchasedRepository: numberRepo,
    } as never,
  );
  const credit = { balance: 50, getBalance: async () => credit.balance };
  /** Calls the database shows as up for the agent. */
  const liveCalls: Array<{ id: string; toNumber: string }> = [];
  const endedCalls = new Map<
    string,
    {
      id: string;
      answeredAt: Date | null;
      endedAt: Date;
      hangupCause: string | null;
    }
  >();
  const user = { canCall: true, freeCallTrial: false };

  const copySession = (s: SessionRow) => ({ ...s });
  const liveForSession = (id: string) =>
    [...attempts.values()].some(
      (a) =>
        a.agentSessionId === id &&
        a.callId &&
        !endedCalls.has(a.callId) &&
        LIVE_ATTEMPT.includes(a.status),
    );
  const sameSnapshot = (s: SessionRow, previous: SessionRow) =>
    s.startedAt.getTime() === previous.startedAt.getTime() &&
    s.lastHeartbeat.getTime() === previous.lastHeartbeat.getTime() &&
    s.eventStreamId === previous.eventStreamId &&
    s.status === previous.status &&
    s.currentLeadId === previous.currentLeadId &&
    s.reservedAt?.getTime() === previous.reservedAt?.getTime();
  const assertAssignment = (expected?: CampaignAttemptAssignment) => {
    if (!expected) return;
    const attempt = attempts.get(expected.attemptId);
    if (!attempt) throw new CampaignAssignmentChangedError();
    const lead = leads.get(attempt.campaignLeadId)!;
    const latest = [...attempts.values()]
      .filter((a) => a.campaignLeadId === lead.id)
      .sort(
        (a, b) =>
          b.attemptNumber - a.attemptNumber ||
          b.createdAt.getTime() - a.createdAt.getTime() ||
          b.id.localeCompare(a.id),
      )[0];
    if (latest?.id !== attempt.id) throw new CampaignAssignmentChangedError();
    if (
      expected.dispositionedAt !== undefined &&
      attempt.dispositionedAt?.getTime() !== expected.dispositionedAt?.getTime()
    )
      throw new CampaignAssignmentChangedError();
    if (lead.lockedBy !== null) {
      const session = sessions.get(attempt.agentSessionId ?? "");
      if (
        lead.lockedBy !== expected.lockedBy ||
        lead.lockedAt?.getTime() !== expected.lockedAt?.getTime() ||
        lead.lockedBy !== attempt.agentSessionId ||
        !session ||
        (attempt.sessionStartedAt !== null &&
          session.startedAt.getTime() !== attempt.sessionStartedAt.getTime()) ||
        session.reservedAt?.getTime() !== expected.reservedAt?.getTime() ||
        (attempt.sessionReservedAt !== null &&
          session.reservedAt?.getTime() !==
            attempt.sessionReservedAt.getTime()) ||
        session.currentLeadId !== lead.id ||
        session.status === "ready" ||
        (session.status === "reserved" && attempt.callId !== null) ||
        (attempt.sessionReservedAt === null &&
          session.reservedAt !== null &&
          !UNDIALED_ATTEMPT.includes(attempt.status) &&
          (session.status === "reserved" ||
            (session.status === "offline" && lead.status === "locked")))
      )
        throw new CampaignAssignmentChangedError();
      if (attempt.sessionReservedAt === null)
        attempt.sessionReservedAt = session.reservedAt;
    }
  };
  const releaseAssignments = (id: string) => {
    for (const [key, a] of attempts) {
      if (
        a.agentSessionId === id &&
        !a.callId &&
        UNDIALED_ATTEMPT.includes(a.status)
      )
        attempts.delete(key);
    }
    for (const l of leads.values()) {
      if (l.lockedBy === id && RELEASABLE_LEAD.includes(l.status))
        Object.assign(l, { status: "queued", lockedBy: null, lockedAt: null });
    }
  };
  const sessionRepo = {
    findById: async (id: string) => {
      await roundTrip();
      const s = sessions.get(id);
      return s ? copySession(s) : null;
    },
    findByCampaignAndUser: async (campaignId: string, userId: string) => {
      await roundTrip();
      const s = [...sessions.values()].find(
        (row) => row.campaignId === campaignId && row.userId === userId,
      );
      return s ? copySession(s) : null;
    },
    findReadyByCampaign: async (campaignId: string) => {
      await roundTrip();
      return [...sessions.values()]
        .filter((s) => s.campaignId === campaignId && s.status === "ready")
        .map(copySession);
    },
    findByStatus: async (status: string) => {
      await roundTrip();
      return [...sessions.values()]
        .filter((s) => s.status === status)
        .map((s) => ({
          ...copySession(s),
          leadLockedAt: leads.get(s.currentLeadId ?? "")?.lockedAt ?? null,
        }));
    },
    findActiveByUser: async (userId: string) =>
      [...sessions.values()]
        .filter(
          (s) => s.userId === userId && (s.status !== "offline" || !s.endedAt),
        )
        .map(copySession),
    transitionIf: async (
      id: string,
      expected: {
        from: string[];
        currentLeadId?: string | null;
        startedAt?: Date;
        endedAt?: Date | null;
        reservedAt?: Date | null;
        undialedAttemptId?: string | null;
        undialedLead?: { lockedAt: Date | null; nextCallAt?: Date };
        disposition?: { attemptId: string; dispositionedAt: Date };
      },
      status: string,
      extra: Partial<SessionRow> = {},
    ) => {
      await roundTrip();
      const s = sessions.get(id);
      if (!s || !expected.from.includes(s.status)) return false;
      if (status === "ready" && !user.canCall) return false;
      if (
        expected.startedAt &&
        s.startedAt.getTime() !== expected.startedAt.getTime()
      )
        return false;
      if (expected.endedAt !== undefined && s.endedAt !== expected.endedAt)
        return false;
      if (
        expected.currentLeadId !== undefined &&
        s.currentLeadId !== expected.currentLeadId
      ) {
        return false;
      }
      if (
        expected.reservedAt !== undefined &&
        s.reservedAt?.getTime() !== expected.reservedAt?.getTime()
      )
        return false;
      const discarded = expected.undialedAttemptId
        ? attempts.get(expected.undialedAttemptId)
        : undefined;
      if (expected.undialedAttemptId !== undefined) {
        if (expected.undialedAttemptId) {
          const attempt = attempts.get(expected.undialedAttemptId);
          if (
            !attempt ||
            attempt.callId ||
            !UNDIALED_ATTEMPT.includes(attempt.status) ||
            attempt.agentSessionId !== id ||
            attempt.campaignLeadId !== expected.currentLeadId ||
            attempt.sessionStartedAt?.getTime() !==
              expected.startedAt?.getTime()
          )
            return false;
          attempts.delete(attempt.id);
        } else if (
          liveForSession(id) ||
          [...attempts.values()].some(
            (attempt) =>
              attempt.agentSessionId === id &&
              attempt.campaignLeadId === expected.currentLeadId &&
              attempt.sessionStartedAt?.getTime() ===
                expected.startedAt?.getTime() &&
              !attempt.callId &&
              UNDIALED_ATTEMPT.includes(attempt.status),
          )
        )
          return false;
      }
      if (expected.disposition) {
        const saved = attempts.get(expected.disposition.attemptId);
        if (
          saved?.status !== "dispositioned" ||
          saved.dispositionedAt?.getTime() !==
            expected.disposition.dispositionedAt.getTime()
        )
          return false;
      }
      const previous = copySession(s);
      Object.assign(s, { status, updatedAt: new Date() }, extra);
      if (expected.undialedLead) {
        try {
          if (!expected.currentLeadId)
            throw new CampaignAssignmentChangedError();
          const released = await leadRepo.releaseLock(expected.currentLeadId, {
            lockedBy: id,
            ...expected.undialedLead,
          });
          if (!released && leads.get(expected.currentLeadId)?.lockedBy === id)
            throw new CampaignAssignmentChangedError();
        } catch (error) {
          Object.assign(s, previous);
          if (discarded) attempts.set(discarded.id, discarded);
          throw error;
        }
      }
      if (status === "reserved")
        s.reservedAt = new Date(
          Math.max(Date.now(), (s.reservedAt?.getTime() ?? 0) + 1),
        );
      return true;
    },
    reserveForLead: async (
      id: string,
      leadId: string,
      startedAt?: Date,
    ): Promise<SessionRow | null> => {
      const moved = await sessionRepo.transitionIf(
        id,
        { from: ["ready"], startedAt },
        "reserved",
        { currentLeadId: leadId },
      );
      return moved ? copySession(sessions.get(id)!) : null;
    },
    restartIfUnchanged: async (
      data: { campaignId: string; userId: string },
      previous: SessionRow | null,
      status: string,
    ) => {
      await roundTrip();
      const s = [...sessions.values()].find(
        (row) =>
          row.campaignId === data.campaignId && row.userId === data.userId,
      )!;
      if (!previous || !sameSnapshot(s, previous) || liveForSession(s.id))
        return null;
      if (
        previous.status === "offline" &&
        previous.endedAt &&
        previous.currentLeadId
      )
        return null;
      releaseAssignments(s.id);
      Object.assign(s, {
        status,
        currentLeadId: null,
        lastHeartbeat: new Date(),
        startedAt: new Date(
          Math.max(Date.now(), previous.startedAt.getTime() + 1),
        ),
        endedAt: null,
        callsAttempted: 0,
        callsConnected: 0,
        totalTalkSec: 0,
        updatedAt: new Date(),
      });
      return copySession(s);
    },
    endIfUnchanged: async (
      previous: SessionRow,
      preserve = false,
      options: {
        rejectLiveCalls?: boolean;
        assignmentRetry?: {
          leadId: string;
          attempts: number;
          status: "queued" | "exhausted";
          nextCallAt?: Date;
          nextCallAtAfterCompletedCall?: boolean;
          deadAt?: Date;
        };
      } = {},
    ) => {
      await roundTrip();
      const s = sessions.get(previous.id)!;
      if (
        !sameSnapshot(s, previous) ||
        ((!preserve || options.rejectLiveCalls) && liveForSession(s.id))
      )
        return null;
      const retry = options.assignmentRetry;
      if (retry) {
        const lead = leads.get(retry.leadId)!;
        if (
          lead.attempts !== retry.attempts ||
          [...attempts.values()].some(
            (a) =>
              a.agentSessionId === s.id &&
              a.campaignLeadId === lead.id &&
              a.callId &&
              LIVE_ATTEMPT.includes(a.status),
          )
        )
          return null;
        const latest = [...attempts.values()]
          .filter((a) => a.campaignLeadId === lead.id)
          .sort(
            (a, b) =>
              b.attemptNumber - a.attemptNumber ||
              b.createdAt.getTime() - a.createdAt.getTime() ||
              b.id.localeCompare(a.id),
          )[0];
        const completed =
          latest?.agentSessionId === s.id &&
          (latest.sessionStartedAt === null ||
            latest.sessionStartedAt.getTime() === s.startedAt.getTime()) &&
          (latest.sessionReservedAt === null ||
            latest.sessionReservedAt.getTime() === s.reservedAt?.getTime()) &&
          latest.callId !== null &&
          ["ended", "dispositioned"].includes(latest.status);
        if (lead.lockedBy === s.id && RELEASABLE_LEAD.includes(lead.status))
          Object.assign(lead, {
            status: retry.status,
            lockedBy: null,
            lockedAt: null,
            ...(retry.nextCallAt &&
            (!retry.nextCallAtAfterCompletedCall || completed)
              ? { nextCallAt: retry.nextCallAt }
              : {}),
          });
      }
      Object.assign(s, {
        status: "offline",
        endedAt: new Date(),
        updatedAt: new Date(),
      });
      if (!preserve) {
        s.currentLeadId = null;
        releaseAssignments(s.id);
      }
      return copySession(s);
    },
    endAssignmentIfUnchanged: async (
      previous: SessionRow,
      retry: {
        leadId: string;
        attempts: number;
        status: "queued" | "exhausted";
        nextCallAt?: Date;
        nextCallAtAfterCompletedCall?: boolean;
        deadAt?: Date;
      },
    ): Promise<
      | { outcome: "ended"; session: SessionRow }
      | { outcome: "changed" | "awaiting_finalization" }
    > => {
      const session = await sessionRepo.endIfUnchanged(previous, false, {
        assignmentRetry: retry,
      });
      if (session) return { outcome: "ended", session };
      const pending = [...attempts.values()].some(
        (a) =>
          a.agentSessionId === previous.id &&
          a.campaignLeadId === retry?.leadId &&
          a.callId &&
          LIVE_ATTEMPT.includes(a.status),
      );
      return { outcome: pending ? "awaiting_finalization" : "changed" };
    },
    endForAccountDisable: async (previous: SessionRow, preserve: boolean) => {
      await roundTrip();
      if (user.canCall) return { outcome: "calling_enabled" as const };
      const s = sessions.get(previous.id)!;
      if (
        !sameSnapshot(s, { ...previous, lastHeartbeat: s.lastHeartbeat }) ||
        (!preserve && liveForSession(s.id))
      )
        return { outcome: "changed" as const };
      Object.assign(s, { status: "offline", endedAt: new Date() });
      if (!preserve) {
        s.currentLeadId = null;
        releaseAssignments(s.id);
      }
      return { outcome: "ended" as const, session: copySession(s) };
    },
    heartbeat: async (
      id: string,
      startedAt?: Date,
      stream?: { id: string; previousId: string | null },
    ) => {
      await roundTrip();
      const s = sessions.get(id)!;
      if (startedAt && s.startedAt.getTime() !== startedAt.getTime())
        return null;
      if (stream && stream.previousId !== s.eventStreamId) return null;
      s.lastHeartbeat = new Date(
        Math.max(Date.now(), s.lastHeartbeat.getTime() + 1),
      );
      if (stream) s.eventStreamId = stream.id;
      return copySession(s);
    },
    findStale: async (threshold: number) =>
      [...sessions.values()]
        .filter(
          (s) =>
            s.lastHeartbeat.getTime() < Date.now() - threshold &&
            (s.status !== "offline" || !s.endedAt || s.currentLeadId !== null),
        )
        .map(copySession),
    findStalledReservations: async (cutoff: Date) =>
      [...sessions.values()]
        .filter(
          (s) =>
            campaign.dialerMode === "progressive" &&
            s.status === "reserved" &&
            s.reservedAt !== null &&
            s.reservedAt < cutoff &&
            !liveForSession(s.id),
        )
        .map((s) => ({
          ...copySession(s),
          leadLockedAt: leads.get(s.currentLeadId ?? "")?.lockedAt ?? null,
        })),
    upsert: async (data: { campaignId: string; userId: string }) => {
      await roundTrip();
      const s = [...sessions.values()].find(
        (row) =>
          row.campaignId === data.campaignId && row.userId === data.userId,
      )!;
      Object.assign(s, {
        status: "ready",
        currentLeadId: null,
        lastHeartbeat: new Date(),
        startedAt: new Date(),
        endedAt: null,
        callsAttempted: 0,
        callsConnected: 0,
        totalTalkSec: 0,
      });
      return copySession(s);
    },
    incrementStats: async (
      id: string,
      stats: {
        callsAttempted?: number;
        callsConnected?: number;
        totalTalkSec?: number;
      },
      startedAt?: Date,
    ) => {
      await roundTrip();
      const s = sessions.get(id)!;
      if (startedAt && s.startedAt.getTime() !== startedAt.getTime())
        return null;
      s.callsAttempted += stats.callsAttempted ?? 0;
      s.callsConnected += stats.callsConnected ?? 0;
      s.totalTalkSec += stats.totalTalkSec ?? 0;
      return copySession(s);
    },
    markOffline: async (id: string) => {
      await roundTrip();
      const s = sessions.get(id)!;
      Object.assign(s, {
        status: "offline",
        currentLeadId: null,
        endedAt: new Date(),
      });
      return copySession(s);
    },
  };

  const copyLead = (l: LeadRow) => ({ ...l, contact: { ...l.contact } });
  const leadRepo = {
    lockNextLead: async (
      campaignId: string,
      sessionId: string,
      max: number,
      _organizationId?: string,
      localSchedule?: LeadTimezoneSelection,
    ) => {
      await roundTrip();
      const now = Date.now();
      const [lead] = [...leads.values()]
        .filter(
          (l) =>
            l.campaignId === campaignId &&
            l.status === "queued" &&
            !l.lockedBy &&
            (!l.nextCallAt || l.nextCallAt.getTime() <= now) &&
            (!localSchedule ||
              (localSchedule.resolveUnclassified !== false &&
                (l.phoneTimezoneVersion !== localSchedule.version ||
                  l.phoneTimezonePhone !== l.contact.phoneNumber)) ||
              (l.phoneTimezoneVersion === localSchedule.version &&
                l.phoneTimezonePhone === l.contact.phoneNumber &&
                l.phoneTimezone != null &&
                localSchedule.eligibleTimezones.includes(l.phoneTimezone))) &&
            l.attempts < max,
        )
        .sort((a, b) => {
          if (b.priority !== a.priority) return b.priority - a.priority;
          if (!a.nextCallAt !== !b.nextCallAt) return a.nextCallAt ? 1 : -1;
          const byNext =
            (a.nextCallAt?.getTime() ?? 0) - (b.nextCallAt?.getTime() ?? 0);
          return byNext || a.createdAt.getTime() - b.createdAt.getTime();
        });
      if (!lead) return null;
      Object.assign(lead, {
        status: "locked",
        lockedBy: sessionId,
        lockedAt: new Date(),
      });
      return copyLead(lead);
    },
    cachePhoneTimezone: async (
      expected: LeadRow,
      phone: string,
      timezone: string | null,
      version: string,
    ) => {
      await roundTrip();
      const lead = leads.get(expected.id);
      if (
        !lead ||
        lead.lockedBy !== expected.lockedBy ||
        lead.lockedAt?.getTime() !== expected.lockedAt?.getTime() ||
        lead.status !== "locked" ||
        lead.contact.phoneNumber !== phone
      )
        return false;
      Object.assign(lead, {
        phoneTimezone: timezone,
        phoneTimezonePhone: phone,
        phoneTimezoneVersion: version,
      });
      return true;
    },
    findByIdWithContact: async (id: string, campaignId?: string) => {
      await roundTrip();
      const l = leads.get(id);
      return l && (!campaignId || l.campaignId === campaignId)
        ? copyLead(l)
        : null;
    },
    releaseLock: async (
      id: string,
      opts: {
        lockedBy?: string;
        lockedAt?: Date | null;
        nextCallAt?: Date;
      } = {},
    ) => {
      await roundTrip();
      const l = leads.get(id);
      if (!l || !RELEASABLE_LEAD.includes(l.status)) return 0;
      if (opts.lockedBy && l.lockedBy !== opts.lockedBy) return 0;
      if (
        opts.lockedAt !== undefined &&
        l.lockedAt?.getTime() !== opts.lockedAt?.getTime()
      )
        return 0;
      Object.assign(l, { status: "queued", lockedBy: null, lockedAt: null });
      if (opts.nextCallAt) l.nextCallAt = opts.nextCallAt;
      return 1;
    },
    advanceIfHeldBy: async (id: string, lockedBy: string, status: string) => {
      await roundTrip();
      const l = leads.get(id);
      const from =
        status === "wrap_up"
          ? ["locked", "dialing", "in_call"]
          : ["locked", "dialing"];
      if (!l || l.lockedBy !== lockedBy || !from.includes(l.status)) {
        return false;
      }
      l.status = status;
      return true;
    },
    incrementAttempt: async (id: string) => {
      await roundTrip();
      const l = leads.get(id)!;
      l.attempts += 1;
      l.lastCallAt = new Date();
      return copyLead(l);
    },
    updateStatus: async (
      id: string,
      status: string,
      extra: Partial<LeadRow> = {},
      assignment?: CampaignAttemptAssignment,
    ) => {
      await roundTrip();
      assertAssignment(assignment);
      const l = leads.get(id)!;
      Object.assign(l, { status }, extra);
      return copyLead(l);
    },
    markAsDead: async (id: string, assignment?: CampaignAttemptAssignment) => {
      await roundTrip();
      assertAssignment(assignment);
      const l = leads.get(id)!;
      l.status = "exhausted";
      return copyLead(l);
    },
  };

  const copyAttempt = (a: AttemptRow) => ({ ...a });
  const failures = { createAttempt: false };
  const readDialScheduleSnapshot = (
    ctx: { userId: string; organizationId?: string | null },
    expected: CampaignDialScheduleRead,
  ) => {
    const attempt = expected.attemptId
      ? attempts.get(expected.attemptId)
      : null;
    const lead = leads.get(expected.campaignLeadId);
    const session = sessions.get(expected.agentSessionId);
    if (
      !lead ||
      !session ||
      (expected.attemptId !== null &&
        (!attempt ||
          attempt.callId ||
          !UNDIALED_ATTEMPT.includes(attempt.status) ||
          attempt.campaignId !== campaign.id ||
          attempt.campaignLeadId !== lead.id ||
          attempt.agentSessionId !== session.id ||
          attempt.agentUserId !== ctx.userId ||
          attempt.sessionStartedAt?.getTime() !== session.startedAt.getTime() ||
          attempt.sessionReservedAt?.getTime() !==
            session.reservedAt?.getTime())) ||
      campaign.id !== expected.campaignId ||
      campaign.organizationId !== ctx.organizationId ||
      session.userId !== ctx.userId ||
      session.campaignId !== campaign.id ||
      session.organizationId !== ctx.organizationId ||
      !expected.states.includes(session.status as never) ||
      session.currentLeadId !== lead.id ||
      lead.lockedBy !== session.id ||
      !["locked", "dialing"].includes(lead.status) ||
      lead.lockedAt?.getTime() !== expected.leadLockedAt?.getTime() ||
      session.startedAt.getTime() !== expected.sessionStartedAt.getTime() ||
      session.reservedAt?.getTime() !== expected.reservedAt?.getTime()
    )
      return null;
    return {
      ...campaign,
      workDays: [...campaign.workDays],
      phoneNumber: lead.contact.phoneNumber,
    };
  };
  const attemptRepo = {
    findDialScheduleSnapshot: async (
      ctx: Parameters<typeof readDialScheduleSnapshot>[0],
      expected: CampaignDialScheduleRead,
    ) => {
      await roundTrip();
      return readDialScheduleSnapshot(ctx, expected);
    },
    withDialDispatchFence: async (
      ctx: Parameters<typeof readDialScheduleSnapshot>[0],
      expected: CampaignDialScheduleRead,
      dispatch: (
        snapshot: NonNullable<ReturnType<typeof readDialScheduleSnapshot>>,
      ) => boolean,
    ) => {
      await roundTrip();
      const snapshot = readDialScheduleSnapshot(ctx, expected);
      return snapshot ? dispatch(snapshot) : false;
    },
    findUnconfirmedDialForSession: async (id: string) => {
      await roundTrip();
      const pending = [...attempts.values()]
        .filter(
          (a) =>
            a.agentSessionId === id &&
            !a.callId &&
            a.status === "dialing" &&
            Date.now() - a.initiatedAt.getTime() < 90_000,
        )
        .sort((a, b) => b.initiatedAt.getTime() - a.initiatedAt.getTime());
      return pending[0] ? { ...pending[0] } : null;
    },
    hasLiveCallForSession: async (id: string) => {
      await roundTrip();
      return liveForSession(id);
    },
    findEndedCallsAwaitingAttemptFinalization: async (
      session: SessionRow,
      leadId: string,
    ) =>
      [...attempts.values()].flatMap((attempt) => {
        const call = attempt.callId ? endedCalls.get(attempt.callId) : null;
        return attempt.agentSessionId === session.id &&
          attempt.campaignLeadId === leadId &&
          LIVE_ATTEMPT.includes(attempt.status) &&
          call
          ? [{ ...attempt, call }]
          : [];
      }),
    create: async (
      data: Parameters<CallAttemptService["createAttempt"]>[0],
    ) => {
      await roundTrip();
      if (failures.createAttempt) throw new Error("database unavailable");
      const session = sessions.get(data.agentSessionId);
      const lead = leads.get(data.campaignLeadId);
      if (
        !data.reservedAt ||
        !session ||
        session.status !== "reserved" ||
        session.currentLeadId !== data.campaignLeadId ||
        session.startedAt.getTime() !== data.sessionStartedAt.getTime() ||
        session.reservedAt?.getTime() !== data.reservedAt?.getTime() ||
        !data.leadLockedAt ||
        !lead ||
        lead.status !== "locked" ||
        lead.lockedBy !== data.agentSessionId ||
        lead.lockedAt?.getTime() !== data.leadLockedAt.getTime()
      )
        return null;
      const id = `attempt-${++attemptSeq}`;
      attempts.set(id, {
        id,
        ...data,
        sessionReservedAt: data.reservedAt,
        status: "created",
        callId: null,
        initiatedAt: new Date(),
        createdAt: new Date(
          Math.max(Date.now(), data.reservedAt?.getTime() ?? 0),
        ),
        answeredAt: null,
        endedAt: null,
        durationSec: null,
        hangupCause: null,
        dispositionId: null,
        dispositionCode: null,
        dispositionNote: null,
        dispositionedAt: null,
      } as AttemptRow);
      return copyAttempt(attempts.get(id)!);
    },
    findById: async (id: string) => {
      await roundTrip();
      const a = attempts.get(id);
      return a ? copyAttempt(a) : null;
    },
    findByIdWithRelations: async (id: string) => {
      const a = attempts.get(id);
      return a ? { ...a, campaignLead: leads.get(a.campaignLeadId) } : null;
    },
    findByIdWithCampaignOrganization: async (id: string) => {
      await roundTrip();
      const a = attempts.get(id);
      return a
        ? { ...a, campaign: { organizationId: campaign.organizationId } }
        : null;
    },
    findByCampaignLead: async (leadId: string) => {
      await roundTrip();
      return [...attempts.values()]
        .filter((a) => a.campaignLeadId === leadId)
        .sort((a, b) => b.initiatedAt.getTime() - a.initiatedAt.getTime())
        .map(copyAttempt);
    },
    findUndialedForSession: async (sessionId: string, leadId: string) => {
      await roundTrip();
      const a = [...attempts.values()].find(
        (row) =>
          row.agentSessionId === sessionId &&
          row.campaignLeadId === leadId &&
          !row.callId &&
          UNDIALED_ATTEMPT.includes(row.status),
      );
      return a ? copyAttempt(a) : null;
    },
    markDialing: async (id: string) => {
      await roundTrip();
      const a = attempts.get(id);
      if (!a || a.callId || a.status !== "created") return false;
      Object.assign(a, { status: "dialing", initiatedAt: new Date() });
      return true;
    },
    linkCallIfUnlinked: async (id: string, callId: string) => {
      await roundTrip();
      const a = attempts.get(id);
      if (!a || a.callId || !UNDIALED_ATTEMPT.includes(a.status)) return false;
      Object.assign(a, { callId, status: "dialing" });
      return true;
    },
    markAnsweredIf: async (id: string, callId: string) => {
      await roundTrip();
      const a = attempts.get(id);
      if (
        !a ||
        a.callId !== callId ||
        !["created", "dialing", "ringing"].includes(a.status)
      ) {
        return false;
      }
      Object.assign(a, { status: "answered", answeredAt: new Date() });
      return true;
    },
    markEndedIf: async (
      id: string,
      opts: {
        callId?: string;
        endedAt?: Date;
        assignment?: CampaignAttemptAssignment;
      } = {},
    ) => {
      await roundTrip();
      assertAssignment(opts.assignment);
      const a = attempts.get(id);
      if (!a || !LIVE_ATTEMPT.includes(a.status)) return false;
      if (opts.callId && a.callId !== opts.callId) return false;
      Object.assign(a, {
        status: "ended",
        endedAt: opts.endedAt ?? new Date(),
      });
      const lead = leads.get(a.campaignLeadId)!;
      lead.attempts++;
      lead.lastCallAt = new Date();
      return true;
    },
    recordCallMetricsOnce: async (
      id: string,
      callId: string,
      data: { durationSec: number; hangupCause: string | null },
    ) => {
      await roundTrip();
      const a = attempts.get(id);
      if (!a || a.callId !== callId || a.durationSec !== null) return false;
      Object.assign(a, data);
      return true;
    },
    deleteUndialed: async (id: string) => {
      await roundTrip();
      const a = attempts.get(id);
      if (!a || a.callId || !UNDIALED_ATTEMPT.includes(a.status)) return false;
      attempts.delete(id);
      return true;
    },
    setDisposition: async (
      id: string,
      data: {
        dispositionId: string;
        dispositionCode: string;
        dispositionNote?: string;
        dispositionOutcome?: string | null;
      },
      _source?: { callId: string; revision: number },
      assignment?: CampaignAttemptAssignment,
    ) => {
      await roundTrip();
      assertAssignment(
        assignment ? { ...assignment, dispositionedAt: undefined } : undefined,
      );
      const a = attempts.get(id);
      if (
        !a ||
        !(_source ? ["ended", "dispositioned"] : ["ended"]).includes(a.status)
      )
        return null;
      if (
        _source &&
        a.status === "dispositioned" &&
        a.dispositionId === data.dispositionId &&
        a.dispositionCode === data.dispositionCode &&
        (data.dispositionNote === undefined ||
          a.dispositionNote === data.dispositionNote) &&
        (a.dispositionOutcome ?? null) === (data.dispositionOutcome ?? null)
      )
        return copyAttempt(a);
      if (
        assignment?.dispositionedAt !== undefined &&
        a.dispositionedAt?.getTime() !== assignment.dispositionedAt?.getTime()
      )
        return null;
      Object.assign(a, data, {
        status: "dispositioned",
        dispositionedAt: new Date(
          Math.max(Date.now(), (a.dispositionedAt?.getTime() ?? 0) + 1),
        ),
      });
      return copyAttempt(a);
    },
  };

  const sseBridge = {
    isRelayReady: async () => true,
    emit: (channel: string, type: string, data: unknown) =>
      events.push({ channel, type, data }),
  };
  const dispositionService = {
    listByCampaign: async () => [],
  };
  /** What the attempt's disposition wrote onto its Call. */
  const outcomeWrites: unknown[][] = [];
  const dncWrites: unknown[] = [];
  const complianceService = {
    isWithinCallingWindow: () => true,
    addToDNC: async (input: unknown) => {
      dncWrites.push(input);
    },
  };
  const userService = { getCachedUserById: async () => ({ ...user }) };
  const setupLeases = new Map<string, string>();
  const redis = {
    setIfAbsent: async (key: string, value: string) => {
      if (setupLeases.has(key)) return false;
      setupLeases.set(key, value);
      return true;
    },
    renewLease: async (key: string, value: string) =>
      setupLeases.get(key) === value,
    compareAndSwap: async (key: string, value: string) => {
      if (setupLeases.get(key) !== value) return false;
      setupLeases.delete(key);
      return true;
    },
  };

  const agentSessionService = new AgentSessionService(
    sessionRepo as never,
    userService as never,
    sseBridge as never,
    attemptRepo as never,
    { listMemberUserIds: async (_c: string, ids: string[]) => ids } as never,
    { listAdminUserIds: async () => [] } as never,
    redis as never,
    { findById: async () => campaign } as never,
    leadRepo as never,
  );
  const campaignCallbacks: string[] = [];
  const callbackService = {
    scheduleFromCampaign: async (data: {
      campaignLeadId: string;
      assignment?: CampaignAttemptAssignment;
    }) => {
      await roundTrip();
      assertAssignment(data.assignment);
      campaignCallbacks.push(data.campaignLeadId);
      Object.assign(leads.get(data.campaignLeadId)!, {
        status: "scheduled",
        lockedBy: null,
        lockedAt: null,
      });
    },
  };
  const callAttemptService = new CallAttemptService(
    attemptRepo as never,
    leadRepo as never,
    agentSessionService,
    dispositionService as never,
    new RetryEngine(
      { findByCampaignAndCategory: async () => null } as never,
      leadRepo as never,
      {} as never,
    ),
    callbackService as never,
    complianceService as never,
    sseBridge as never,
    {
      recordOutcome: async (...args: unknown[]) => {
        outcomeWrites.push(["recordOutcome", ...args]);
        return { call: null, changed: false };
      },
      recordDispositionWithoutOutcome: async (...args: unknown[]) => {
        outcomeWrites.push(["recordDispositionWithoutOutcome", ...args]);
        return null;
      },
      findActiveByUserId: async () => liveCalls,
    } as never,
    { enqueueOutcomeUpdate: async () => undefined } as never,
    { handleCallFinalized: () => undefined } as never,
    guard as never,
    { enqueueCallOutcomeUpdated: async () => undefined } as never,
    { addCallNote: async () => null } as never,
    {
      recordHumanOutcome: async (
        _ctx: unknown,
        id: string,
        input: { outcome: string; note?: string; disposition?: unknown },
      ) => {
        outcomeWrites.push([
          "recordOutcome",
          id,
          input.outcome,
          input.note,
          input.disposition,
        ]);
        return { call: { id, outcomeRevision: 1 }, changed: false };
      },
    } as never,
  );
  const campaignRepo = {
    findActiveForDialer: async () => [
      { ...campaign, workDays: [...campaign.workDays] },
    ],
    findById: async () => ({ ...campaign, workDays: [...campaign.workDays] }),
  };
  const orchestrator = new DialerOrchestrationService(
    campaignRepo as never,
    {
      findById: async (id: string) => ({
        phoneNumber: id === "new-number" ? "+14155559998" : "+12125559998",
      }),
      findOne: async () => ({ phoneNumber: "+12125559998" }),
    } as never,
    new LeadQueueService(leadRepo as never),
    agentSessionService,
    callAttemptService,
    complianceService as never,
    {} as never,
    sseBridge as never,
    dispositionService as never,
    (options.callerIds ? realRotation : rotation) as never,
    guard as never,
    userService as never,
    credit as never,
    carrier as never,
    options.dispatch as never,
  );
  const internals = orchestrator as unknown as {
    runTick(): Promise<void>;
    cooldownUntil: Map<string, number>;
    lastStalledDialSweepAt: number;
  };

  return {
    setupLeases,
    callbackService,
    campaignCallbacks,
    campaign,
    campaignRepo,
    failures,
    outcomeWrites,
    dncWrites,
    liveCalls,
    guard,
    rotation,
    callerPool,
    carrier,
    credit,
    complianceService,
    sseBridge,
    user,
    events,
    leaseReleases,
    endedCalls,
    sessions,
    leads,
    attempts,
    sessionRepo,
    leadRepo,
    attemptRepo,
    agentSessionService,
    callAttemptService,
    orchestrator,
    runTick: () => internals.runTick(),
    endCooldowns: () => internals.cooldownUntil.clear(),
    /** How long the poller still leaves the agent alone, in ms. */
    cooldownLeft: () =>
      (internals.cooldownUntil.get("session-1") ?? Date.now()) - Date.now(),
    forceStalledSweep: () => {
      internals.lastStalledDialSweepAt = 0;
    },
    session: () => sessions.get("session-1")!,
    lead: (id: string) => leads.get(id)!,
    of: (type: string) => events.filter((e) => e.type === type),
  };
}

describe("DialerOrchestrationService", () => {
  describe("optional lead-local calling schedule", () => {
    const localWorld = (
      t: TestContext,
      instant: string,
      options: Parameters<typeof createWorld>[0] = {},
    ) => {
      t.mock.timers.enable({ apis: ["Date"], now: new Date(instant) });
      const world = createWorld(options);
      Object.assign(world.campaign, {
        respectLeadTimezone: true,
        timezone: "America/New_York",
        workStartMin: 540,
        workEndMin: 1020,
        workDays: [1, 2, 3, 4, 5],
      });
      return world;
    };

    it("skips a closed New York lead and dials an open Los Angeles lead in the same campaign", async (t) => {
      const w = localWorld(t, "2026-11-30T23:00:00Z");
      w.lead("lead-2").contact.phoneNumber = "+12135551234";
      w.complianceService.isWithinCallingWindow = () => false;
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 1);
      assert.equal(w.of("call.initiate")[0].data.phoneNumber, "+12135551234");
      assert.equal(w.lead("lead-1").status, "queued");
      assert.equal(w.lead("lead-1").attempts, 0);
      assert.equal(w.lead("lead-1").nextCallAt, null);
      assert.equal(w.lead("lead-1").phoneTimezone, "America/New_York");
      assert.equal(w.attempts.size, 1);
    });

    it("keeps the default campaign-zone behavior, including unresolved destinations", async (t) => {
      const w = localWorld(t, "2026-11-30T23:00:00Z", { leads: 1 });
      w.campaign.respectLeadTimezone = false;
      w.lead("lead-1").contact.phoneNumber = "invalid";
      w.complianceService.isWithinCallingWindow = () => false;
      await w.runTick();
      assert.equal(w.attempts.size, 0);
      w.complianceService.isWithinCallingWindow = () => true;
      await w.runTick();
      assert.equal(
        w.of("call.initiate").length,
        1,
        "disabled mode adds no phone time zone restriction",
      );
      assert.equal(w.lead("lead-1").phoneTimezoneVersion, undefined);
      assert.equal(w.of("call.initiate")[0].data.phoneNumber, "invalid");
    });

    for (const state of ["empty", "retry_not_due", "completed"] as const) {
      it(`reports no eligible leads for an opted-in ${state} queue`, async (t) => {
        const w = localWorld(t, "2026-11-30T15:00:00Z", {
          leads: state === "empty" ? 0 : 1,
        });
        if (state === "retry_not_due")
          w.lead("lead-1").nextCallAt = new Date("2026-11-30T16:00:00Z");
        if (state === "completed") w.lead("lead-1").status = "completed";
        await w.runTick();
        assert.equal(
          w.of("session.waiting").at(-1)?.data.reason,
          "no_eligible_leads",
        );
        assert.equal(w.attempts.size, 0);
        assert.equal(w.session().status, "ready");
      });
    }

    it("waits with no attempts or completion and resumes at the exact local opening", async (t) => {
      const w = localWorld(t, "2026-11-30T13:59:59Z", { leads: 1 });
      const claims = t.mock.method(w.leadRepo, "lockNextLead");
      await w.runTick();
      const count = claims.mock.callCount();
      await w.runTick();
      assert.equal(
        claims.mock.callCount(),
        count,
        "an idle local queue is not queried every 500ms",
      );
      assert.equal(w.session().status, "ready");
      assert.equal(w.lead("lead-1").status, "queued");
      assert.equal(w.lead("lead-1").lockedBy, null);
      assert.equal(w.attempts.size, 0);
      assert.equal(w.session().callsAttempted, 0);
      assert.equal(w.campaign.status, "active");
      assert.equal(
        w.of("session.waiting")[0].data.reason,
        "lead_local_schedule",
      );
      t.mock.timers.setTime(new Date("2026-11-30T14:00:00Z").getTime());
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 1);
    });

    it("does not cache an empty full scan across the eligibility boundary used by its query", async (t) => {
      const w = localWorld(t, "2026-11-30T13:59:59Z", { leads: 1 });
      Object.assign(w.lead("lead-1"), {
        phoneTimezone: "America/New_York",
        phoneTimezonePhone: w.lead("lead-1").contact.phoneNumber,
        phoneTimezoneVersion: PHONE_TIMEZONE_RESOLUTION_VERSION,
      });
      const claim = w.leadRepo.lockNextLead;
      const claims = t.mock.method(
        w.leadRepo,
        "lockNextLead",
        async (...args: Parameters<typeof claim>) => {
          const result = await claim(...args);
          if (args[4]?.resolveUnclassified === true && !result)
            t.mock.timers.setTime(new Date("2026-11-30T14:00:00Z").getTime());
          return result;
        },
      );
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 0);
      assert.equal(w.attempts.size, 0);
      assert.deepEqual(
        claims.mock.calls.map((call) => call.arguments[4]?.resolveUnclassified),
        [false, true],
      );
      await w.runTick();
      assert.equal(
        w.of("call.initiate").length,
        1,
        "the previous minute's empty result cannot postpone an open zone",
      );
    });

    it("retries within the same tick when a cached-only empty scan crosses the opening boundary", async (t) => {
      const w = localWorld(t, "2026-11-30T13:59:59Z", { leads: 1 });
      Object.assign(w.lead("lead-1"), {
        phoneTimezone: "America/New_York",
        phoneTimezonePhone: w.lead("lead-1").contact.phoneNumber,
        phoneTimezoneVersion: PHONE_TIMEZONE_RESOLUTION_VERSION,
      });
      const claim = w.leadRepo.lockNextLead;
      const claims = t.mock.method(
        w.leadRepo,
        "lockNextLead",
        async (...args: Parameters<typeof claim>) => {
          const result = await claim(...args);
          if (args[4]?.resolveUnclassified === false && !result)
            t.mock.timers.setTime(new Date("2026-11-30T14:00:00Z").getTime());
          return result;
        },
      );
      await w.runTick();
      assert.deepEqual(
        claims.mock.calls.map((call) => call.arguments[4]?.resolveUnclassified),
        [false, true],
      );
      assert.equal(w.of("call.initiate").length, 1);
      assert.equal(w.attempts.size, 1);
    });

    it("expires cached-only exhaustion at the original minute without replenishing the resolution budget", async (t) => {
      const w = localWorld(t, "2026-11-30T13:59:59Z", { leads: 26 });
      for (let index = 1; index <= 25; index++)
        w.lead(`lead-${index}`).contact.phoneNumber = "+18005551234";
      Object.assign(w.lead("lead-26"), {
        priority: -1,
        phoneTimezone: "America/New_York",
        phoneTimezonePhone: "+12125551234",
        phoneTimezoneVersion: PHONE_TIMEZONE_RESOLUTION_VERSION,
      });
      w.lead("lead-26").contact.phoneNumber = "+12125551234";
      w.sessions.set("session-2", {
        ...w.session(),
        id: "session-2",
        userId: "user-2",
      });
      const claim = w.leadRepo.lockNextLead;
      t.mock.method(
        w.leadRepo,
        "lockNextLead",
        async (...args: Parameters<typeof claim>) => {
          const result = await claim(...args);
          if (args[4]?.resolveUnclassified === false && !result)
            t.mock.timers.setTime(new Date("2026-11-30T14:00:00Z").getTime());
          return result;
        },
      );
      const classify = t.mock.method(w.leadRepo, "cachePhoneTimezone");
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 1);
      assert.equal(classify.mock.callCount(), 25);
    });

    it("defers invalid, ambiguous, mobile and toll-free numbers and continues to another lead", async (t) => {
      const w = localWorld(t, "2026-11-30T16:00:00Z", { leads: 5 });
      [
        "bad",
        "+12085551234",
        "+61412345678",
        "+18005551234",
        "+442079460123",
      ].forEach((phone, index) => {
        w.lead(`lead-${index + 1}`).contact.phoneNumber = phone;
      });
      await w.runTick();
      assert.equal(w.of("call.initiate")[0].data.phoneNumber, "+442079460123");
      assert.equal(w.attempts.size, 1);
      for (let index = 1; index <= 4; index++) {
        assert.equal(w.lead(`lead-${index}`).status, "queued");
        assert.equal(w.lead(`lead-${index}`).attempts, 0);
        assert.equal(
          w.lead(`lead-${index}`).phoneTimezoneVersion,
          PHONE_TIMEZONE_RESOLUTION_VERSION,
        );
      }
    });

    it("recalculates a changed phone with the current dataset without touching retries", async (t) => {
      const w = localWorld(t, "2026-11-30T16:00:00Z", { leads: 1 });
      w.lead("lead-1").contact.phoneNumber = "+18005551234";
      await w.runTick();
      assert.equal(w.attempts.size, 0);
      w.lead("lead-1").contact.phoneNumber = "+442079460123";
      assert.equal(
        w.lead("lead-1").phoneTimezoneVersion,
        PHONE_TIMEZONE_RESOLUTION_VERSION,
      );
      t.mock.timers.setTime(Date.now() + 5_001);
      await w.runTick();
      assert.equal(w.of("call.initiate")[0].data.phoneNumber, "+442079460123");
      assert.equal(w.lead("lead-1").phoneTimezone, "Europe/London");
      assert.equal(w.lead("lead-1").nextCallAt, null);
    });

    it("invalidates an old dataset independently of a phone change", async (t) => {
      const w = localWorld(t, "2026-11-30T16:00:00Z", { leads: 1 });
      Object.assign(w.lead("lead-1"), {
        phoneTimezone: null,
        phoneTimezonePhone: w.lead("lead-1").contact.phoneNumber,
        phoneTimezoneVersion: "outdated",
      });
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 1);
      assert.equal(w.lead("lead-1").phoneTimezone, "America/New_York");
      assert.equal(
        w.lead("lead-1").phoneTimezoneVersion,
        PHONE_TIMEZONE_RESOLUTION_VERSION,
      );
    });

    it("honors retry/callback not-before times even when local hours are open", async (t) => {
      const w = localWorld(t, "2026-11-30T16:00:00Z", { leads: 1 });
      const retry = new Date("2026-11-30T17:00:00Z");
      w.lead("lead-1").nextCallAt = retry;
      await w.runTick();
      assert.equal(w.attempts.size, 0);
      assert.equal(w.lead("lead-1").nextCallAt, retry);
      t.mock.timers.setTime(retry.getTime());
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 1);
    });

    it("applies campaign edits immediately without clearing cached geographic estimates", async (t) => {
      const w = localWorld(t, "2026-11-30T14:00:00Z", { leads: 1 });
      w.campaign.workStartMin = 600;
      await w.runTick();
      assert.equal(w.attempts.size, 0);
      w.campaign.workStartMin = 540;
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 1);
    });

    it("revalidates preview calls after the lead's local window has closed", async (t) => {
      const w = localWorld(t, "2026-11-30T21:59:59Z", {
        dialerMode: "preview",
        leads: 1,
      });
      await w.runTick();
      assert.equal(w.session().status, "reserved");
      t.mock.timers.setTime(new Date("2026-11-30T22:00:00Z").getTime());
      await w.orchestrator.manualDial(
        { userId: "user-1", organizationId: "org-1" },
        "session-1",
        "campaign-1",
      );
      assert.equal(w.of("call.initiate").length, 0);
      assert.equal(w.attempts.size, 0);
      assert.equal(w.session().status, "ready");
      assert.equal(w.lead("lead-1").attempts, 0);
    });

    it("discards an undialed attempt if time closes during dial gates", async (t) => {
      const w = localWorld(t, "2026-11-30T21:59:59Z", { leads: 1 });
      t.mock.method(w.credit, "getBalance", async () => {
        t.mock.timers.setTime(new Date("2026-11-30T22:00:00Z").getTime());
        return 100;
      });
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 0);
      assert.equal(w.attempts.size, 0);
      assert.equal(w.session().status, "ready");
      assert.equal(w.session().callsAttempted, 0);
      assert.equal(w.lead("lead-1").attempts, 0);
      assert.equal(w.leaseReleases.length, 1);
    });

    it("revalidates settings enabled during preparation and a changed destination", async (t) => {
      const w = localWorld(t, "2026-11-30T23:00:00Z", { leads: 1 });
      w.campaign.respectLeadTimezone = false;
      t.mock.method(w.credit, "getBalance", async () => {
        w.campaign.respectLeadTimezone = true;
        return 100;
      });
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 0);
      assert.equal(w.attempts.size, 0);
      w.campaign.respectLeadTimezone = true;
      w.lead("lead-1").contact.phoneNumber = "+12135551234";
      t.mock.method(w.credit, "getBalance", async () => {
        w.lead("lead-1").contact.phoneNumber = "+18095551234";
        return 100;
      });
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 0);
      assert.equal(w.attempts.size, 0);
    });

    it("cancels an unused carrier pre-dial when the window closes while it is prepared", async (t) => {
      const w = localWorld(t, "2026-11-30T21:59:59Z", { leads: 1 });
      w.campaign.externalNumberId = "external-1";
      const prepare = w.carrier.prepareExternalOutbound;
      t.mock.method(
        w.carrier,
        "prepareExternalOutbound",
        async (...args: Parameters<typeof prepare>) => {
          const result = await prepare(...args);
          t.mock.timers.setTime(new Date("2026-11-30T22:00:00Z").getTime());
          return result;
        },
      );
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 0);
      assert.deepEqual(w.carrier.abandoned, ["token-1"]);
      assert.equal(w.attempts.size, 0);
      assert.equal(w.lead("lead-1").status, "queued");
    });

    it("discards the undialed assignment and carrier token if post-preparation validation fails", async (t) => {
      const w = localWorld(t, "2026-11-30T16:00:00Z", { leads: 1 });
      w.campaign.externalNumberId = "external-1";
      const find = w.attemptRepo.findDialScheduleSnapshot;
      t.mock.method(
        w.attemptRepo,
        "findDialScheduleSnapshot",
        async (...args: Parameters<typeof find>) => {
          if (w.carrier.prepared.length)
            throw new Error("schedule lookup unavailable");
          return find(...args);
        },
      );
      await w.runTick();
      assert.deepEqual(w.carrier.abandoned, ["token-1"]);
      assert.equal(w.attempts.size, 0);
      assert.equal(w.session().status, "ready");
      assert.equal(w.of("call.initiate").length, 0);
      assert.equal(w.leaseReleases.length, 1);
    });

    it("rereads settings after the dialing transition instead of using its earlier snapshot", async (t) => {
      const w = localWorld(t, "2026-11-30T15:00:00Z", { leads: 1 });
      const transition = w.agentSessionService.transitionIf.bind(
        w.agentSessionService,
      );
      t.mock.method(
        w.agentSessionService,
        "transitionIf",
        async (...args: Parameters<typeof transition>) => {
          const result = await transition(...args);
          if (args[2] === "dialing") w.campaign.workStartMin = 660;
          return result;
        },
      );
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 0);
      assert.equal(w.attempts.size, 0);
      assert.equal(w.session().status, "ready");
      assert.equal(w.lead("lead-1").attempts, 0);
    });

    it("rereads the destination after the dialing transition and releases the old preparation", async (t) => {
      const w = localWorld(t, "2026-11-30T15:00:00Z", { leads: 1 });
      const transition = w.agentSessionService.transitionIf.bind(
        w.agentSessionService,
      );
      t.mock.method(
        w.agentSessionService,
        "transitionIf",
        async (...args: Parameters<typeof transition>) => {
          const result = await transition(...args);
          if (args[2] === "dialing")
            w.lead("lead-1").contact.phoneNumber = "+18095551234";
          return result;
        },
      );
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 0);
      assert.equal(w.attempts.size, 0);
      assert.equal(w.session().status, "ready");
    });

    it("cannot dispatch after cancellation wins between a captured snapshot and the dispatch fence", async (t) => {
      const w = localWorld(t, "2026-11-30T15:00:00Z", { leads: 1 });
      const read = w.attemptRepo.findDialScheduleSnapshot;
      const fence = w.attemptRepo.withDialDispatchFence;
      let captured: Awaited<ReturnType<typeof read>> | undefined;
      let cancellationWon = false;
      t.mock.method(
        w.attemptRepo,
        "withDialDispatchFence",
        async (...args: Parameters<typeof fence>) => {
          captured = await read(args[0], args[1]);
          cancellationWon = await w.callAttemptService.releaseUndialed({
            agentSessionId: "session-1",
            agentUserId: "user-1",
            campaignLeadId: "lead-1",
            attemptId: args[1].attemptId,
            from: ["dialing"],
            to: "ready",
            sessionStartedAt: w.session().startedAt,
            reservedAt: w.session().reservedAt,
            leadLockedAt: w.lead("lead-1").lockedAt,
            releaseLease: true,
          });
          return fence(...args);
        },
      );
      await w.runTick();
      assert.ok(captured, "the old snapshot was eligible before cancellation");
      assert.equal(cancellationWon, true, "cancellation won before the fence");
      assert.equal(w.of("call.initiate").length, 0);
      assert.equal(w.attempts.size, 0);
      assert.equal(w.lead("lead-1").status, "queued");
    });

    it("releases a preview reservation if the local window closes while reserving", async (t) => {
      const w = localWorld(t, "2026-11-30T21:59:59Z", {
        dialerMode: "preview",
        leads: 1,
      });
      const reserve = w.agentSessionService.reserveForLead.bind(
        w.agentSessionService,
      );
      t.mock.method(
        w.agentSessionService,
        "reserveForLead",
        async (...args: Parameters<typeof reserve>) => {
          const result = await reserve(...args);
          t.mock.timers.setTime(new Date("2026-11-30T22:00:00Z").getTime());
          return result;
        },
      );
      await w.runTick();
      assert.equal(w.of("lead.assigned").length, 0);
      assert.equal(w.attempts.size, 0);
      assert.equal(w.session().status, "ready");
      assert.equal(w.lead("lead-1").status, "queued");
      assert.equal(w.lead("lead-1").nextCallAt, null);
    });

    it("rereads preview settings after reservation before creating an attempt", async (t) => {
      const w = localWorld(t, "2026-11-30T15:00:00Z", {
        dialerMode: "preview",
        leads: 1,
      });
      const reserve = w.agentSessionService.reserveForLead.bind(
        w.agentSessionService,
      );
      t.mock.method(
        w.agentSessionService,
        "reserveForLead",
        async (...args: Parameters<typeof reserve>) => {
          const result = await reserve(...args);
          w.campaign.workStartMin = 660;
          return result;
        },
      );
      await w.runTick();
      assert.equal(w.of("lead.assigned").length, 0);
      assert.equal(w.attempts.size, 0);
      assert.equal(w.session().status, "ready");
      assert.equal(w.lead("lead-1").status, "queued");
    });

    it("does not publish a preview whose window closes while its history loads", async (t) => {
      const w = localWorld(t, "2026-11-30T21:59:59Z", {
        dialerMode: "preview",
        leads: 1,
      });
      const history = w.callAttemptService.getAttemptHistory.bind(
        w.callAttemptService,
      );
      t.mock.method(
        w.callAttemptService,
        "getAttemptHistory",
        async (...args: Parameters<typeof history>) => {
          const result = await history(...args);
          t.mock.timers.setTime(new Date("2026-11-30T22:00:00Z").getTime());
          return result;
        },
      );
      await w.runTick();
      assert.equal(w.of("lead.assigned").length, 0);
      assert.equal(w.attempts.size, 0);
      assert.equal(w.session().status, "ready");
      assert.equal(w.lead("lead-1").attempts, 0);
      assert.equal(w.lead("lead-1").nextCallAt, null);
    });

    it("preserves the dispatch winner when two preview Dial requests overlap", async (t) => {
      const w = localWorld(t, "2026-11-30T15:00:00Z", {
        dialerMode: "preview",
        leads: 1,
      });
      await w.runTick();
      let bothEntered!: () => void;
      const together = new Promise<void>((resolve) => {
        bothEntered = resolve;
      });
      let enteredFence!: () => void;
      const entered = new Promise<void>((resolve) => {
        enteredFence = resolve;
      });
      let entries = 0;
      const mark = w.attemptRepo.markDialing;
      t.mock.method(w.attemptRepo, "markDialing", async (id: string) => {
        if (++entries === 2) bothEntered();
        await together;
        const claimed = await mark(id);
        // Observe the losing return while the winner holds the dispatch fence.
        if (!claimed) await entered;
        return claimed;
      });
      let publish!: () => void;
      const publication = new Promise<void>((resolve) => {
        publish = resolve;
      });
      const fence = w.attemptRepo.withDialDispatchFence;
      t.mock.method(
        w.attemptRepo,
        "withDialDispatchFence",
        async (...args: Parameters<typeof fence>) => {
          enteredFence();
          await publication;
          return fence(...args);
        },
      );
      const discard = t.mock.method(w.attemptRepo, "deleteUndialed");
      const requests = [1, 2].map(() =>
        w.orchestrator.manualDial(
          { userId: "user-1", organizationId: "org-1" },
          "session-1",
          "campaign-1",
        ),
      );
      try {
        await within(
          Promise.race([
            entered,
            ...requests.map((request) =>
              request.then(() => {
                throw new Error(
                  "Dial settled before entering the dispatch fence",
                );
              }),
            ),
          ]),
        );
        await within(Promise.race(requests));
        assert.equal(w.session().status, "dialing");
        assert.equal(
          w.attempts.size,
          1,
          "the losing request leaves the winner's attempt intact",
        );
        assert.equal(discard.mock.callCount(), 0);
        assert.equal(w.of("call.initiate").length, 0);
      } finally {
        bothEntered();
        enteredFence();
        publish();
        await Promise.allSettled(requests);
      }
      await Promise.all(requests);
      assert.equal(w.of("call.initiate").length, 1);
      assert.equal(w.session().status, "dialing");
      assert.equal(w.attempts.size, 1);
    });

    for (const winnerState of ["reserved", "dialing"] as const) {
      it(`keeps the dispatch winner's ${winnerState} assignment when an overlapping request fails`, async (t) => {
        const w = localWorld(t, "2026-11-30T15:00:00Z", {
          dialerMode: "preview",
          leads: 1,
        });
        await w.runTick();
        let secondEntered!: () => void;
        const together = new Promise<void>((resolve) => {
          secondEntered = resolve;
        });
        let winnerEntered!: () => void;
        const entered = new Promise<void>((resolve) => {
          winnerEntered = resolve;
        });
        let releaseWinner!: () => void;
        const resume = new Promise<void>((resolve) => {
          releaseWinner = resolve;
        });
        let entries = 0;
        const failure = new Error("overlapping claim failed");
        const mark = w.attemptRepo.markDialing;
        t.mock.method(w.attemptRepo, "markDialing", async (id: string) => {
          const entry = ++entries;
          if (entry === 1) {
            await together;
            const claimed = await mark(id);
            if (winnerState === "reserved") {
              winnerEntered();
              await resume;
            }
            return claimed;
          }
          if (entry === 2) {
            secondEntered();
            await entered;
            throw failure;
          }
          return mark(id);
        });
        const fence = w.attemptRepo.withDialDispatchFence;
        t.mock.method(
          w.attemptRepo,
          "withDialDispatchFence",
          async (...args: Parameters<typeof fence>) => {
            if (winnerState === "dialing") {
              winnerEntered();
              await resume;
            }
            return fence(...args);
          },
        );
        const requests = [1, 2].map(() =>
          w.orchestrator.manualDial(
            { userId: "user-1", organizationId: "org-1" },
            "session-1",
            "campaign-1",
          ),
        );
        try {
          await within(
            Promise.race([
              entered,
              ...requests.map((request) =>
                request.then(() => {
                  throw new Error("Dial settled before the competing claim");
                }),
              ),
            ]),
          );
          await within(assert.rejects(requests[1], failure));
          assert.equal(w.session().status, winnerState);
          assert.equal(w.session().currentLeadId, "lead-1");
          assert.equal(w.attempts.size, 1);
          assert.equal([...w.attempts.values()][0].status, "dialing");
          assert.equal(w.lead("lead-1").lockedBy, "session-1");
          assert.equal(w.leaseReleases.length, 0);
        } finally {
          secondEntered();
          winnerEntered();
          releaseWinner();
          await Promise.allSettled(requests);
        }
        await requests[0];
        assert.equal(w.of("call.initiate").length, 1);
      });
    }

    it("returns a lone failed Dial request's unclaimed reservation", async (t) => {
      const w = localWorld(t, "2026-11-30T15:00:00Z", {
        dialerMode: "preview",
        leads: 1,
      });
      await w.runTick();
      const mark = w.attemptRepo.markDialing;
      const failure = new Error("claim failed before it was stored");
      let first = true;
      t.mock.method(w.attemptRepo, "markDialing", async (id: string) => {
        if (first) {
          first = false;
          throw failure;
        }
        return mark(id);
      });
      await assert.rejects(
        w.orchestrator.manualDial(
          { userId: "user-1", organizationId: "org-1" },
          "session-1",
          "campaign-1",
        ),
        failure,
      );
      assert.equal(w.session().status, "ready");
      assert.equal(w.session().currentLeadId, null);
      assert.equal(w.lead("lead-1").status, "queued");
      assert.equal(w.attempts.size, 0);
      assert.equal(w.of("call.initiate").length, 0);
      assert.equal(w.leaseReleases.length, 1);
    });

    it("reports a changed destination without claiming open campaign hours are closed", async (t) => {
      const w = localWorld(t, "2026-11-30T15:00:00Z", { leads: 1 });
      w.campaign.respectLeadTimezone = false;
      const transition = w.agentSessionService.transitionIf.bind(
        w.agentSessionService,
      );
      t.mock.method(
        w.agentSessionService,
        "transitionIf",
        async (...args: Parameters<typeof transition>) => {
          const result = await transition(...args);
          if (args[2] === "dialing")
            w.lead("lead-1").contact.phoneNumber = "+18095551234";
          return result;
        },
      );
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 0);
      assert.equal(
        w.of("session.waiting").at(-1)?.data.reason,
        "no_eligible_leads",
      );
      assert.equal(w.session().status, "ready");
      assert.equal(w.attempts.size, 0);
    });

    it("refreshes cached eligibility after a retry becomes due during the last classification", async (t) => {
      const w = localWorld(t, "2026-11-30T15:00:00Z", { leads: 26 });
      for (let i = 1; i <= 25; i++)
        w.lead(`lead-${i}`).contact.phoneNumber = "+18005551234";
      const due = new Date("2026-11-30T15:00:01Z");
      Object.assign(w.lead("lead-26"), {
        priority: -1,
        nextCallAt: due,
        phoneTimezone: "America/New_York",
        phoneTimezonePhone: "+12125551234",
        phoneTimezoneVersion: PHONE_TIMEZONE_RESOLUTION_VERSION,
      });
      w.lead("lead-26").contact.phoneNumber = "+12125551234";
      w.sessions.set("session-2", {
        ...w.session(),
        id: "session-2",
        userId: "user-2",
      });
      const cache = w.leadRepo.cachePhoneTimezone;
      let resolutions = 0;
      t.mock.method(
        w.leadRepo,
        "cachePhoneTimezone",
        async (...args: Parameters<typeof cache>) => {
          const result = await cache(...args);
          if (++resolutions === 25) t.mock.timers.setTime(due.getTime());
          return result;
        },
      );
      await w.runTick();
      assert.equal(resolutions, 25);
      assert.equal(w.of("call.initiate").length, 1);
      assert.equal(w.of("call.initiate")[0].data.phoneNumber, "+12125551234");
      assert.equal(w.lead("lead-26").nextCallAt?.getTime(), due.getTime());
    });

    it("rechecks preview eligibility after a cache write crosses closing time", async (t) => {
      const w = localWorld(t, "2026-11-30T21:59:59Z", {
        dialerMode: "preview",
        leads: 1,
      });
      const cache = w.leadRepo.cachePhoneTimezone;
      t.mock.method(
        w.leadRepo,
        "cachePhoneTimezone",
        async (...args: Parameters<typeof cache>) => {
          const result = await cache(...args);
          t.mock.timers.setTime(new Date("2026-11-30T22:00:00Z").getTime());
          return result;
        },
      );
      await w.runTick();
      assert.equal(w.attempts.size, 0);
      assert.equal(w.of("lead.assigned").length, 0);
      assert.equal(w.session().status, "ready");
      assert.equal(w.lead("lead-1").status, "queued");
      assert.equal(w.lead("lead-1").nextCallAt, null);
      assert.equal(w.lead("lead-1").phoneTimezone, "America/New_York");
    });

    it("checks campaign-zone hours before dispatch even when lead-local scheduling is disabled", async (t) => {
      const w = localWorld(t, "2026-11-30T21:59:59Z", { leads: 1 });
      w.campaign.respectLeadTimezone = false;
      t.mock.method(w.credit, "getBalance", async () => {
        w.complianceService.isWithinCallingWindow = () => false;
        return 100;
      });
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 0);
      assert.equal(w.attempts.size, 0);
      assert.equal(w.session().status, "ready");
      assert.equal(
        w.of("session.waiting").at(-1)?.data.reason,
        "outside_calling_window",
      );
    });

    it("bounds initial resolution work and reaches eligible leads on later ticks", async (t) => {
      const w = localWorld(t, "2026-11-30T16:00:00Z", { leads: 51 });
      for (let index = 1; index <= 50; index++)
        w.lead(`lead-${index}`).contact.phoneNumber = "+18005551234";
      w.lead("lead-51").contact.phoneNumber = "+12125551234";
      await w.runTick();
      assert.equal(w.attempts.size, 0);
      assert.equal(
        [...w.leads.values()].filter((lead) => lead.phoneTimezoneVersion)
          .length,
        25,
      );
      await w.runTick();
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 1);
      assert.equal(w.of("lead.assigned")[0].data.campaignLeadId, "lead-51");
    });

    it("shares the campaign resolution budget across agents while still dialing cached eligible leads", async (t) => {
      const w = localWorld(t, "2026-11-30T16:00:00Z", { leads: 102 });
      for (let index = 1; index <= 100; index++)
        w.lead(`lead-${index}`).contact.phoneNumber = "+18005551234";
      for (let index = 101; index <= 102; index++) {
        const lead = w.lead(`lead-${index}`);
        Object.assign(lead, {
          priority: -1,
          phoneTimezone: "America/New_York",
          phoneTimezonePhone: "+12125551234",
          phoneTimezoneVersion: PHONE_TIMEZONE_RESOLUTION_VERSION,
        });
        lead.contact.phoneNumber = "+12125551234";
      }
      for (let index = 2; index <= 20; index++)
        w.sessions.set(`session-${index}`, {
          ...w.session(),
          id: `session-${index}`,
          userId: `user-${index}`,
        });
      const cache = t.mock.method(w.leadRepo, "cachePhoneTimezone");
      const claims = t.mock.method(w.leadRepo, "lockNextLead");
      await w.runTick();
      assert.equal(
        cache.mock.callCount(),
        25,
        "not 25 resolutions per ready agent",
      );
      assert.equal(
        w.of("call.initiate").length,
        2,
        "cached eligible leads do not consume the resolution budget",
      );
      assert.ok(
        claims.mock.callCount() <= 29,
        "an exhausted scan is shared with the other ready agents",
      );
      assert.equal(
        [...w.leads.values()].filter((lead) => lead.status === "locked").length,
        2,
      );
      await w.runTick();
      assert.equal(
        cache.mock.callCount(),
        50,
        "unfinished classification continues on the next tick",
      );
    });

    it("gives concurrent agents/workers distinct eligible leads and never dispatches an attempt twice", async (t) => {
      const w = localWorld(t, "2026-11-30T16:00:00Z", { leads: 4 });
      w.lead("lead-1").contact.phoneNumber = "+18005551234";
      w.sessions.set("session-2", {
        ...w.session(),
        id: "session-2",
        userId: "user-2",
      });
      await Promise.all([
        w.orchestrator.processCampaign(w.campaign),
        w.orchestrator.processCampaign(w.campaign),
      ]);
      assert.equal(w.of("call.initiate").length, 2);
      assert.equal(
        new Set(w.of("call.initiate").map((event) => event.data.attemptId))
          .size,
        2,
      );
      assert.equal(
        new Set(
          [...w.attempts.values()].map((attempt) => attempt.campaignLeadId),
        ).size,
        2,
      );
      assert.equal(w.lead("lead-1").status, "queued");
      await w.runTick();
      assert.equal(w.of("call.initiate").length, 2);
    });
  });
  describe("progressive caller-ID fallback with the real selector", () => {
    const callerIds = [
      { id: "number-ny", phoneNumber: "+12125559876" },
      { id: "number-ca", phoneNumber: "+14155559876" },
      { id: "number-wy", phoneNumber: "+13075559876" },
    ];
    const start = (world: ReturnType<typeof createWorld>) =>
      world.agentSessionService.startSession({
        campaignId: world.campaign.id,
        userId: "user-1",
        organizationId: "org-1",
        waitForEvents: true,
      });

    it("delivers a random nonlocal caller ID after SSE activation and continues through repeated stop/start cycles", async (t) => {
      const random = t.mock.method(Math, "random", () => 0.999999);
      const world = createWorld({ callerIds, leads: 3 });
      // Exclude the local WY number even though the workspace owns it.
      world.campaign.rotationNumberIds = ["number-ny", "number-ca"];
      for (const lead of world.leads.values())
        lead.contact.phoneNumber = "+13075551234";

      for (let cycle = 0; cycle < 3; cycle++) {
        random.mock.mockImplementation(() => (cycle % 2 === 0 ? 0.999999 : 0));
        const next = await start(world);
        await world.runTick();
        assert.equal(world.of("call.initiate").length, cycle);
        assert.equal(world.session().currentLeadId, null);
        await world.agentSessionService.activateAfterEvents(
          next.id,
          next.startedAt,
        );
        // Two API polls cannot turn a random fallback into duplicate dials.
        await Promise.all([
          world.orchestrator.tick(),
          world.orchestrator.tick(),
        ]);
        const dials = world.of("call.initiate");
        assert.equal(dials.length, cycle + 1);
        assert.equal(
          dials[cycle].data.callerIdNumber,
          callerIds[cycle % 2 === 0 ? 1 : 0].phoneNumber,
        );
        assert.equal(dials[cycle].data.dialToken, "dial-token");
        assert.equal(
          dials[cycle].data.sessionStartedAt,
          next.startedAt.toISOString(),
        );
        assert.equal(world.session().status, "dialing");
        assert.equal(world.of("call.blocked").length, 0);

        // Provider callbacks and disposition use the real attempt lifecycle.
        const attempt = world.attempts.get(dials[cycle].data.attemptId)!;
        const call = {
          id: `call-${cycle}`,
          userId: "user-1",
          answeredAt: null,
          endedAt: null,
          hangupCause: null,
        };
        await world.callAttemptService.handleWebhookEvent(
          attempt.id,
          "call.initiated",
          call,
        );
        await world.callAttemptService.handleWebhookEvent(
          attempt.id,
          "call.hangup",
          { ...call, endedAt: new Date() },
        );
        await world.callAttemptService.submitDisposition({
          callAttemptId: attempt.id,
          disposition: {
            id: "not-interested",
            campaignId: null,
            organizationId: "org-1",
            code: "not_interested",
            canonicalOutcome: "not_interested",
            isActive: true,
          } as never,
          organizationId: "org-1",
          campaignDefaults: { maxAttempts: 3, retryDelayMin: 60 },
        });
        await world.agentSessionService.endSession(next.id, next.startedAt);
        assert.equal(world.session().status, "offline");
        assert.ok([...world.leads.values()].every((l) => l.lockedBy === null));
      }
      assert.equal(
        new Set(world.of("call.initiate").map((e) => e.data.attemptId)).size,
        3,
      );
    });

    it("pauses with an actionable caller-ID error, releases reservations without deferring leads, and recovers on resume", async () => {
      const world = createWorld({ callerIds });
      for (const m of world.callerPool) m.rotationStatus = "disabled";
      await world.runTick();
      assert.equal(world.session().status, "paused");
      assert.equal(world.session().currentLeadId, null);
      assert.equal(world.attempts.size, 0);
      assert.equal(world.lead("lead-1").lockedBy, null);
      assert.equal(world.lead("lead-1").nextCallAt, null);
      assert.ok(world.leaseReleases.includes("campaign-agent:session-1"));
      assert.match(world.of("call.blocked")[0].data.message, /resume/i);
      world.callerPool[0].rotationStatus = "active";
      await world.agentSessionService.resume(
        "session-1",
        world.session().startedAt,
      );
      await world.runTick();
      assert.equal(world.of("call.initiate").length, 1);
    });

    it("reports an empty configured pool without leaving the session waiting or holding a lead", async () => {
      const world = createWorld({ callerIds: [] });
      await world.runTick();
      assert.equal(world.session().status, "paused");
      assert.equal(world.attempts.size, 0);
      assert.equal(world.lead("lead-1").lockedBy, null);
      assert.equal(world.lead("lead-1").nextCallAt, null);
      assert.match(world.of("call.blocked")[0].data.message, /configured/i);
    });
  });
  describe("a lead's number as it is dialed", () => {
    const callerIds = [{ id: "number-ny", phoneNumber: "+12125559876" }];
    /** The workspace's Do Not Call list; returns the numbers it was asked about. */
    const dncList = (
      world: ReturnType<typeof createWorld>,
      listed: string[] = [],
    ) => {
      const asked: string[] = [];
      Object.assign(world.complianceService, {
        isOnDNCInAnySpelling: async (_owner: unknown, phone: string) => {
          asked.push(phone);
          return listed.includes(phone);
        },
      });
      return asked;
    };

    for (const stored of [
      "12125550001",
      "1 (212) 555-0001",
      "1-212-555-0001",
      "+1 (212) 555-0001",
    ]) {
      it(`dials a US lead stored as "${stored}" on its E.164 form`, async () => {
        const world = createWorld({ callerIds, leads: 1 });
        world.lead("lead-1").contact.phoneNumber = stored;
        const asked = dncList(world);
        const authorized: unknown[][] = [];
        world.carrier.issueDialAuthorization = (...args: unknown[]) => {
          authorized.push(args);
          return "dial-token";
        };

        await world.runTick();

        assert.equal(world.of("call.blocked").length, 0);
        const [dial] = world.of("call.initiate");
        assert.equal(dial.data.phoneNumber, "+12125550001");
        assert.equal(dial.data.callerIdNumber, "+12125559876");
        // The leg's authorization names the number the browser dials.
        assert.equal(authorized[0][1], "+12125550001");
        // The list is asked about the dialed form the queue never compared.
        assert.deepEqual(asked, ["+12125550001"]);
        assert.equal(world.session().status, "dialing");
      });
    }

    it("never dials a lead whose dialed form is on the Do Not Call list", async () => {
      const world = createWorld({ callerIds });
      world.lead("lead-1").contact.phoneNumber = "12125550001";
      dncList(world, ["+12125550001"]);

      await world.runTick();

      assert.equal(world.of("call.initiate").length, 0);
      const [blocked] = world.of("call.blocked");
      assert.equal(blocked.data.reason, "ON_DNC");
      assert.equal(blocked.data.leadSkipped, true);
      assert.equal(world.attempts.size, 0);
      assert.equal(world.session().status, "ready");
      assert.equal(world.lead("lead-1").lockedBy, null);
      assert.ok(
        world.lead("lead-1").nextCallAt!.getTime() >
          Date.now() + 23 * 60 * 60_000,
        "it stays out of the queue for a day, not minutes",
      );

      world.endCooldowns();
      await world.runTick();
      assert.equal(
        world.of("call.initiate")[0].data.phoneNumber,
        "+12125550002",
      );
    });

    it("skips a lead without a country code, says so and moves straight on", async () => {
      const world = createWorld({ callerIds });
      // A national number: Mexico City or New Jersey depending on the caller.
      world.lead("lead-1").contact.phoneNumber = "2125550001";
      dncList(world);

      await world.runTick();

      assert.equal(world.of("call.initiate").length, 0);
      const [blocked] = world.of("call.blocked");
      assert.equal(blocked.data.reason, "INVALID_DESTINATION");
      assert.equal(blocked.data.leadSkipped, true);
      assert.equal(world.session().status, "ready");
      assert.equal(world.attempts.size, 0);
      assert.ok(world.lead("lead-1").nextCallAt);
      // Not the five-second refusal cooldown: nothing is wrong with the agent.
      assert.ok(world.cooldownLeft() <= 1_100, `${world.cooldownLeft()} ms`);

      world.endCooldowns();
      await world.runTick();
      assert.equal(
        world.of("call.initiate")[0].data.phoneNumber,
        "+12125550002",
      );
    });

    it("skips a lead in a country the campaign has no caller ID for", async () => {
      const world = createWorld({ callerIds });
      world.lead("lead-1").contact.phoneNumber = "+34 600 123 456";
      dncList(world);

      await world.runTick();

      const [blocked] = world.of("call.blocked");
      assert.equal(blocked.data.reason, "NO_CALLER_ID");
      assert.equal(blocked.data.leadSkipped, true);
      assert.equal(world.session().status, "ready");
      assert.ok(world.lead("lead-1").nextCallAt);
      assert.ok(world.cooldownLeft() <= 1_100, `${world.cooldownLeft()} ms`);
    });

    it("keeps pausing for what the agent or an admin has to fix", async () => {
      const world = createWorld({ callerIds: [] });
      await world.runTick();
      assert.equal(world.session().status, "paused");
      assert.equal(world.of("call.blocked")[0].data.leadSkipped, undefined);
    });

    it("pre-dials a carrier campaign on the E.164 form too", async () => {
      const world = createWorld({ leads: 1 });
      world.campaign.externalNumberId = "external-1";
      world.lead("lead-1").contact.phoneNumber = "12125550001";
      dncList(world);

      await world.runTick();

      assert.equal(world.carrier.prepared[0].destination, "+12125550001");
      assert.equal(
        world.of("call.initiate")[0].data.phoneNumber,
        "+12125550001",
      );
    });

    it("does not release a lead whose first leg is up on the dialed form", async () => {
      const world = createWorld({ leads: 1 });
      world.lead("lead-1").contact.phoneNumber = "12125550001";
      dncList(world);
      await world.runTick();
      const attempt = [...world.attempts.values()][0];
      world.liveCalls.push({ id: "first-leg", toNumber: "+12125550001" });

      await world.callAttemptService.handleDialRefused(attempt.id, "user-1", {
        reason: "CONCURRENT_CALL",
        message: "busy",
      });

      assert.equal(world.session().status, "dialing");
      assert.equal(world.lead("lead-1").status, "locked");
    });
  });

  describe("one dial per agent", () => {
    it("never runs two poll ticks at once, so a slow tick cannot dial the same agent twice", async () => {
      // A liveness round-trip to the provider inside the pre-check is what
      // makes a real tick outlast the 500ms interval.
      const world = createWorld({ preCheckDelayMs: 300 });

      await Promise.all([
        world.runTick(),
        sleep(100).then(() => world.runTick()),
        sleep(200).then(() => world.runTick()),
      ]);

      // The later ticks found one in flight and did nothing at all.
      assert.equal(world.guard.preChecks, 1);
      assert.equal(world.of("call.initiate").length, 1);
      assert.equal(world.attempts.size, 1);
      assert.equal(world.session().status, "dialing");
      assert.equal(world.lead("lead-2").status, "queued");
    });

    it("claims the agent atomically, so two API instances polling together still place one call", async () => {
      const world = createWorld({ preCheckDelayMs: 20 });

      // `tick` directly: two instances each have their own in-flight guard.
      await Promise.all([world.orchestrator.tick(), world.orchestrator.tick()]);

      const dials = world.of("call.initiate");
      assert.equal(dials.length, 1);
      assert.equal(world.of("lead.assigned").length, 1);
      assert.equal(world.attempts.size, 1);
      assert.equal(world.session().status, "dialing");
      // The lead the losing tick had locked is back in the queue, untouched.
      const locked = [...world.leads.values()].filter(
        (l) => l.status === "locked",
      );
      assert.equal(locked.length, 1);
      assert.equal(locked[0].contact.phoneNumber, dials[0].data.phoneNumber);
      const other = [...world.leads.values()].find((l) => l !== locked[0])!;
      assert.equal(other.status, "queued");
      assert.equal(other.lockedBy, null);
    });

    it("hands the assignment back when something fails after the agent was claimed", async () => {
      const world = createWorld();
      world.failures.createAttempt = true;

      await world.runTick();

      assert.equal(world.session().status, "ready");
      assert.equal(world.session().currentLeadId, null);
      assert.equal(world.lead("lead-1").status, "queued");
      assert.ok(world.leaseReleases.includes("campaign-agent:session-1"));
      assert.equal(world.of("call.initiate").length, 0);

      // And the poller does not hammer a failing database for that agent.
      world.failures.createAttempt = false;
      await world.runTick();
      assert.equal(world.of("call.initiate").length, 0);
      world.endCooldowns();
      await world.runTick();
      assert.equal(world.of("call.initiate").length, 1);
    });

    it("does not assign a lead to an agent who is already on a call", async () => {
      const world = createWorld();
      world.guard.busy = { id: "manual-call" };

      await world.runTick();

      assert.equal(world.of("lead.assigned").length, 0);
      assert.equal(world.attempts.size, 0);
      assert.equal(world.session().status, "ready");
    });
  });

  describe("a refused dial leaves nothing behind and does not spin", () => {
    it("confirms a dispatch cleanup only after the lead unlock succeeds", async () => {
      for (const fails of [false, true]) {
        const world = createWorld();
        world.credit.getBalance = async () => {
          throw new Error("lookup failed");
        };
        const unlock = world.leadRepo.releaseLock;
        world.leadRepo.releaseLock = async (...args) => {
          assert.equal(world.of("call.blocked").length, 0);
          if (fails) throw new Error("unlock failed");
          return unlock(...args);
        };
        await world.runTick();
        if (fails) {
          assert.equal(world.of("call.blocked").length, 0);
          assert.equal(world.session().status, "reserved");
          assert.equal(world.session().currentLeadId, "lead-1");
          world.leadRepo.releaseLock = unlock;
          world.session().reservedAt = new Date(Date.now() - 100_000);
          world.forceStalledSweep();
          await world.runTick();
          assert.equal(world.session().status, "paused");
          assert.equal(world.lead("lead-1").lockedBy, null);
        } else {
          const message = world.of("call.blocked")[0].data.message as string;
          assert.equal(message.includes("released safely"), true);
          assert.equal(message.includes("could not be prepared"), true);
        }
      }
    });

    it("pauses the session when the workspace has no credit", async () => {
      const world = createWorld();
      world.credit.balance = 0;

      await world.runTick();
      await world.runTick();

      assert.equal(world.of("call.initiate").length, 0);
      assert.equal(world.attempts.size, 0);
      assert.equal(world.session().status, "paused");
      assert.equal(world.session().currentLeadId, null);
      assert.equal(world.lead("lead-1").status, "queued");
      const blocked = world.of("call.blocked");
      assert.equal(blocked.length, 1);
      assert.equal(blocked[0].data.reason, "NO_CREDIT");
    });

    it("hands the lead back and retries after the cooldown when the balance cannot be read", async () => {
      const world = createWorld();
      world.credit.getBalance = async () => {
        throw new Error("database unavailable");
      };

      await world.runTick();

      // A failed lookup is not an empty balance. It is reported as a dispatch
      // failure and the assignment is released, rather than pausing for credit.
      assert.equal(world.of("call.initiate").length, 0);
      assert.equal(world.of("call.blocked")[0].data.reason, "DISPATCH_FAILED");
      assert.equal(world.attempts.size, 0);
      assert.equal(world.session().status, "ready");
      assert.equal(world.session().currentLeadId, null);
      assert.equal(world.lead("lead-1").status, "queued");

      world.credit.getBalance = async () => world.credit.balance;
      await world.runTick();
      assert.equal(world.of("call.initiate").length, 0);
      world.endCooldowns();
      await world.runTick();
      assert.equal(world.of("call.initiate").length, 1);
    });

    it("returns the agent to ready after a concurrent-call refusal, then leaves them alone for the cooldown", async () => {
      const world = createWorld();
      world.guard.allow = false;

      await world.runTick();
      await world.runTick();
      await world.runTick();

      assert.equal(world.of("call.blocked").length, 1);
      assert.equal(world.attempts.size, 0);
      assert.equal(world.session().status, "ready");
      assert.equal(world.lead("lead-1").status, "queued");
      assert.equal(world.lead("lead-1").nextCallAt, null);

      world.guard.allow = true;
      world.endCooldowns();
      await world.runTick();
      assert.equal(world.of("call.initiate").length, 1);
    });

    it("moves a lead with no caller ID for its country behind the queue, and dials the next one", async () => {
      const world = createWorld();
      world.rotation.phoneNumber = null;
      world.rotation.reason = "no_caller_id_for_country";

      await world.runTick();

      const deferred = world.lead("lead-1");
      assert.equal(deferred.status, "queued");
      assert.ok(
        deferred.nextCallAt && deferred.nextCallAt.getTime() > Date.now(),
      );
      assert.equal(world.session().status, "ready");
      assert.equal(world.attempts.size, 0);
      assert.ok(world.leaseReleases.includes("campaign-agent:session-1"));

      world.rotation.phoneNumber = "+12125559999";
      world.rotation.reason = "rotated";
      world.endCooldowns();
      await world.runTick();
      const [dial] = world.of("call.initiate");
      assert.equal(
        dial.data.phoneNumber,
        world.lead("lead-2").contact.phoneNumber,
      );
    });

    it("pauses the session when rotation is off and the agent may not present the campaign's number", async () => {
      const world = createWorld();
      world.rotation.phoneNumber = null;
      world.rotation.reason = "rotation_disabled";

      await world.runTick();

      assert.equal(world.session().status, "paused");
      assert.equal(world.lead("lead-1").nextCallAt, null);
    });

    it("takes the session offline when calling is disabled for the user", async () => {
      const world = createWorld();
      world.user.canCall = false;

      await world.runTick();

      assert.equal(world.session().status, "offline");
      const offline = world
        .of("session.state")
        .find((e) => e.data.status === "offline");
      assert.equal(offline?.data.reason, "account_disabled");
    });
  });

  describe("dials that never became calls", () => {
    it("pauses a session whose dial never reached the provider, and hands everything back", async () => {
      const world = createWorld();
      await world.runTick();
      const attempt = [...world.attempts.values()][0];
      assert.equal(attempt.status, "dialing");

      attempt.initiatedAt = new Date(Date.now() - 2 * 60_000);
      world.forceStalledSweep();
      await world.runTick();

      assert.equal(world.session().status, "paused");
      assert.equal(world.session().currentLeadId, null);
      assert.equal(world.attempts.size, 0);
      assert.equal(world.lead("lead-1").status, "queued");
      assert.ok(world.leaseReleases.includes("campaign-agent:session-1"));
      assert.equal(world.of("call.blocked")[0].data.reason, "DIAL_TIMEOUT");
    });

    it("leaves a dial alone while it is still young", async () => {
      const world = createWorld();
      await world.runTick();
      world.forceStalledSweep();
      await world.runTick();

      assert.equal(world.session().status, "dialing");
      assert.equal(world.attempts.size, 1);
    });

    it("pauses the session when the browser reports it could not place the call", async () => {
      const world = createWorld();
      await world.runTick();
      const attempt = [...world.attempts.values()][0];
      const ctx = { userId: "user-1", organizationId: "org-1" };

      await assert.rejects(
        world.orchestrator.abandonDial(
          { ...ctx, userId: "someone-else" },
          "session-1",
          attempt.id,
        ),
        /does not belong/,
      );

      const first = await world.orchestrator.abandonDial(
        ctx,
        "session-1",
        attempt.id,
        "microphone_unavailable",
      );
      assert.deepEqual(first, { released: true });
      assert.equal(world.session().status, "paused");
      assert.equal(world.attempts.size, 0);
      assert.equal(world.lead("lead-1").status, "queued");
      assert.match(world.of("call.blocked")[0].data.message, /microphone/i);

      await assert.rejects(
        world.orchestrator.abandonDial(ctx, "session-1", attempt.id),
        /not found/,
      );
    });

    it("does not abandon a dial the provider already reported", async () => {
      const world = createWorld();
      await world.runTick();
      const attempt = [...world.attempts.values()][0];
      await world.callAttemptService.handleWebhookEvent(
        attempt.id,
        "call.initiated",
        {
          id: "call-1",
          userId: "user-1",
          answeredAt: null,
          endedAt: null,
          hangupCause: null,
        },
      );

      const result = await world.orchestrator.abandonDial(
        { userId: "user-1", organizationId: "org-1" },
        "session-1",
        attempt.id,
      );

      assert.deepEqual(result, { released: false });
      assert.equal(world.session().status, "dialing");
      assert.equal(world.attempts.get(attempt.id)?.callId, "call-1");
    });

    it("releases the assignment and pauses when the call.initiated backstop hangs the leg up", async () => {
      const world = createWorld();
      await world.runTick();
      const attempt = [...world.attempts.values()][0];

      await world.callAttemptService.handleDialRefused(attempt.id, "user-1", {
        reason: "CONCURRENT_CALL",
        message: "busy",
      });

      assert.equal(world.session().status, "paused");
      assert.equal(world.attempts.size, 0);
      assert.equal(world.lead("lead-1").status, "queued");
      assert.equal(world.lead("lead-1").attempts, 0);

      // A second leg refused while the first leg to the same prospect is
      // already up (its call.initiated has not linked the attempt yet) must
      // not release the lead from under that call.
      const racing = createWorld();
      await racing.runTick();
      const racingAttempt = [...racing.attempts.values()][0];
      racing.liveCalls.push({
        id: "first-leg",
        toNumber: racing.lead("lead-1").contact.phoneNumber,
      });
      await racing.callAttemptService.handleDialRefused(
        racingAttempt.id,
        "user-1",
        { reason: "CONCURRENT_CALL", message: "busy" },
      );
      assert.equal(racing.session().status, "dialing");
      assert.equal(racing.attempts.size, 1);
      assert.equal(racing.lead("lead-1").status, "locked");

      // A refusal for someone else's attempt is ignored.
      const other = createWorld();
      await other.runTick();
      const theirs = [...other.attempts.values()][0];
      await other.callAttemptService.handleDialRefused(theirs.id, "intruder", {
        reason: "CONCURRENT_CALL",
        message: "busy",
      });
      assert.equal(other.session().status, "dialing");
    });
  });

  describe("a campaign on the workspace's own carrier", () => {
    it("pre-dials the lead through the carrier and hands the browser its route", async () => {
      const world = createWorld();
      world.campaign.externalNumberId = "external-1";

      await world.runTick();

      const attempt = [...world.attempts.values()][0];
      assert.equal(world.carrier.prepared.length, 1);
      assert.deepEqual(world.carrier.prepared[0], {
        ctx: { userId: "user-1", organizationId: "org-1" },
        numberId: "external-1",
        destination: world.lead("lead-1").contact.phoneNumber,
        callAttemptId: attempt.id,
      });
      // The PBX presents its own caller ID: rotation is never consulted.
      assert.equal(world.rotation.selections, 0);
      const [dial] = world.of("call.initiate");
      assert.equal(dial.data.attemptId, attempt.id);
      assert.equal(dial.data.callerIdNumber, "+34910000000");
      assert.deepEqual(dial.data.carrierRoute, {
        destinationUri: "sip:rco-key@ringee.sip.telnyx.com",
        callToken: "token-1",
      });
      assert.equal(world.session().status, "dialing");
    });

    it("dials an ordinary campaign without a carrier route", async () => {
      const world = createWorld();

      await world.runTick();

      assert.equal(world.carrier.prepared.length, 0);
      const [dial] = world.of("call.initiate");
      assert.equal(dial.data.callerIdNumber, "+12125559999");
      assert.equal("carrierRoute" in dial.data, false);
    });

    it("pauses, and hands everything back, when the carrier is not available", async () => {
      const world = createWorld();
      world.campaign.externalNumberId = "external-1";
      world.carrier.error = new ConflictException("not registered");

      await world.runTick();
      await world.runTick();

      assert.equal(world.of("call.initiate").length, 0);
      assert.equal(world.attempts.size, 0);
      assert.equal(world.session().status, "paused");
      assert.equal(world.session().currentLeadId, null);
      assert.equal(world.lead("lead-1").status, "queued");
      assert.ok(world.leaseReleases.includes("campaign-agent:session-1"));
      const blocked = world.of("call.blocked");
      assert.equal(blocked.length, 1);
      assert.equal(blocked[0].data.reason, "CARRIER_UNAVAILABLE");
      // The provider's own words never reach the agent.
      assert.doesNotMatch(blocked[0].data.message, /not registered/);
    });

    it("moves a lead the carrier cannot dial behind the queue and keeps going", async () => {
      const world = createWorld();
      world.campaign.externalNumberId = "external-1";
      world.carrier.error = new BadRequestException("invalid number");

      await world.runTick();

      assert.equal(
        world.of("call.blocked")[0].data.reason,
        "INVALID_DESTINATION",
      );
      assert.equal(world.session().status, "ready");
      assert.equal(world.attempts.size, 0);
      assert.ok(world.lead("lead-1").nextCallAt);

      world.carrier.error = null;
      world.endCooldowns();
      await world.runTick();
      assert.equal(
        world.of("call.initiate")[0].data.phoneNumber,
        "+12125550002",
      );
    });

    it("closes the pre-dial when the browser could not place it", async () => {
      const world = createWorld();
      world.campaign.externalNumberId = "external-1";
      await world.runTick();
      const attempt = [...world.attempts.values()][0];

      const result = await world.orchestrator.abandonDial(
        { userId: "user-1", organizationId: "org-1" },
        "session-1",
        attempt.id,
        "line_not_connected",
        "token-1",
      );

      assert.deepEqual(result, { released: true });
      assert.deepEqual(world.carrier.abandoned, ["token-1"]);
      assert.equal(world.session().status, "paused");
    });

    it("pre-dials a preview lead when the agent presses Dial", async () => {
      const world = createWorld({ dialerMode: "preview" });
      world.campaign.externalNumberId = "external-1";
      await world.runTick();
      assert.equal(world.carrier.prepared.length, 0);

      await world.orchestrator.manualDial(
        { userId: "user-1", organizationId: "org-1" },
        "session-1",
        "campaign-1",
      );

      const attempt = [...world.attempts.values()][0];
      assert.equal(world.carrier.prepared[0].callAttemptId, attempt.id);
      assert.equal(
        world.of("call.initiate")[0].data.carrierRoute.callToken,
        "token-1",
      );
    });
  });

  describe("the shared outbound clock (CPS-002)", () => {
    /** A stand-in for the pacing service that records what it was asked. */
    function clock() {
      const asked = { peek: [] as any[], admit: [] as any[] };
      const state = { free: true, grant: true, retryAfterMs: 400 };
      return {
        asked,
        state,
        peek: async (request: unknown) => {
          asked.peek.push(request);
          return state.free
            ? { free: true, retryAfterMs: 0 }
            : { free: false, retryAfterMs: state.retryAfterMs, reason: "busy" };
        },
        admit: async (request: unknown) => {
          asked.admit.push(request);
          return state.grant
            ? { granted: true, waitedMs: 0, permit: {} }
            : {
                granted: false,
                reason: "busy",
                retryAfterMs: state.retryAfterMs,
                waitedMs: 0,
              };
        },
      };
    }

    it("touches no lead, creates no attempt and says nothing while the clock is busy", async () => {
      const dispatch = clock();
      dispatch.state.free = false;
      const world = createWorld({ dispatch });

      await world.runTick();

      assert.equal(world.of("lead.assigned").length, 0);
      assert.equal(world.of("call.blocked").length, 0);
      assert.equal(world.attempts.size, 0);
      assert.equal(world.session().status, "ready");
      assert.equal(world.lead("lead-1").lockedBy, null);
      // It only looked: nothing was spent.
      assert.equal(dispatch.asked.admit.length, 0);
      assert.equal(dispatch.asked.peek[0].source, "progressive_dial");
    });

    it("hands the agent back quietly when the last gate loses the race, and waits out the hint", async () => {
      const dispatch = clock();
      dispatch.state.grant = false;
      const world = createWorld({ dispatch });

      await world.runTick();

      // No attempt: the clock is the last gate, before one is created.
      assert.equal(world.attempts.size, 0);
      assert.equal(world.of("call.initiate").length, 0);
      // Quietly: not a refusal anyone is told about, and no "blocked" record.
      assert.equal(world.of("call.blocked").length, 0);
      assert.equal(world.session().status, "ready");
      assert.equal(world.lead("lead-1").status, "queued");
      assert.equal(world.lead("lead-1").nextCallAt, null);
      assert.ok(
        world.leaseReleases.length >= 1,
        "the one-call lease is handed back",
      );
      assert.equal(dispatch.asked.admit.length, 1);
      assert.deepEqual(
        {
          source: dispatch.asked.admit[0].source,
          countAttempt: dispatch.asked.admit[0].countAttempt,
          maxWaitMs: dispatch.asked.admit[0].maxWaitMs,
        },
        { source: "progressive_dial", countAttempt: false, maxWaitMs: 0 },
      );

      // The agent is left alone until the clock should be free, not spun.
      await world.runTick();
      assert.equal(dispatch.asked.admit.length, 1);

      dispatch.state.grant = true;
      world.endCooldowns();
      await world.runTick();
      assert.equal(world.of("call.initiate").length, 1);
    });

    it("dials as it always did when the clock grants, and the browser leg is not counted twice", async () => {
      const dispatch = clock();
      const world = createWorld({ dispatch });

      await world.runTick();

      assert.equal(world.of("call.initiate").length, 1);
      assert.deepEqual(dispatch.asked.admit[0].workspace, {
        userId: "user-1",
        organizationId: "org-1",
      });
      // The leg is placed by the browser and counted when its webhook arrives.
      assert.equal(dispatch.asked.admit[0].countAttempt, false);
    });

    it("paces a person's Dial click in preview as a person: it waits, and does not look first", async () => {
      const dispatch = clock();
      const world = createWorld({ dialerMode: "preview", dispatch });
      await world.runTick();
      // A preview lead is shown, not dialed: the clock is not involved yet.
      assert.equal(dispatch.asked.peek.length, 0);
      assert.equal(dispatch.asked.admit.length, 0);

      await world.orchestrator.manualDial(
        { userId: "user-1", organizationId: "org-1" },
        "session-1",
        "campaign-1",
      );

      assert.equal(dispatch.asked.admit.length, 1);
      assert.equal(dispatch.asked.admit[0].source, "preview_dial");
      assert.equal(
        "maxWaitMs" in dispatch.asked.admit[0],
        false,
        "a person gets the interactive wait, not a zero one",
      );
      assert.equal(world.of("call.initiate").length, 1);
    });

    it("is not asked at all where pacing is not wired", async () => {
      const world = createWorld();
      await world.runTick();
      assert.equal(world.of("call.initiate").length, 1);
    });
  });

  describe("preview", () => {
    it("skips a lead to the back of the queue and discards its undialed attempt", async () => {
      const world = createWorld({ dialerMode: "preview" });
      await world.runTick();
      assert.equal(world.session().status, "reserved");
      assert.equal(world.attempts.size, 1);

      await world.orchestrator.skipLead("session-1");

      assert.equal(world.session().status, "ready");
      assert.equal(world.attempts.size, 0);
      assert.equal(world.lead("lead-1").status, "queued");
      assert.ok(world.lead("lead-1").nextCallAt);

      await world.runTick();
      assert.equal(world.session().currentLeadId, "lead-2");
    });

    it("refuses to dial a lead that is no longer locked to the session", async () => {
      const world = createWorld({ dialerMode: "preview" });
      await world.runTick();
      // The orphaned-lock sweep handed it to another agent meanwhile.
      world.lead("lead-1").lockedBy = "session-2";

      await assert.rejects(
        world.orchestrator.manualDial(
          { userId: "user-1", organizationId: "org-1" },
          "session-1",
          "campaign-1",
        ),
        /no longer assigned/,
      );
      assert.equal(world.of("call.initiate").length, 0);
      assert.equal(world.session().status, "ready");
      assert.equal(world.lead("lead-1").lockedBy, "session-2");
    });
  });
});

describe("CallAttemptService lifecycle", () => {
  const call = (
    overrides: Partial<{
      userId: string;
      answeredAt: Date | null;
      endedAt: Date | null;
      hangupCause: string | null;
    }> = {},
  ) => ({
    id: "call-1",
    userId: "user-1",
    answeredAt: null as Date | null,
    endedAt: null as Date | null,
    hangupCause: null as string | null,
    ...overrides,
  });

  async function dialedAndAnswered() {
    const world = createWorld();
    await world.runTick();
    const attempt = [...world.attempts.values()][0];
    await world.callAttemptService.handleWebhookEvent(
      attempt.id,
      "call.initiated",
      call(),
    );
    await world.callAttemptService.handleWebhookEvent(
      attempt.id,
      "call.answered",
      call(),
    );
    assert.equal(world.session().status, "in_call");
    assert.equal(world.lead("lead-1").status, "in_call");
    return { world, attemptId: attempt.id };
  }

  /** A workspace disposition of the campaign's organization. */
  const notInterested = {
    id: "disposition-1",
    campaignId: null,
    userId: "user-1",
    organizationId: "org-1",
    code: "not_interested",
    label: "Not interested",
    description: null,
    category: "negative",
    canonicalOutcome: "not_interested",
    color: null,
    sortOrder: 0,
    triggersCompletion: false,
    triggersDnc: false,
    triggersCallback: false,
    triggersRetry: false,
    isActive: true,
    isSystem: true,
    isDefault: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as const;

  const dispose = (
    world: ReturnType<typeof createWorld>,
    attemptId: string,
    closeSession = false,
  ) =>
    world.callAttemptService.submitDisposition({
      callAttemptId: attemptId,
      disposition: notInterested as never,
      campaignDefaults: { maxAttempts: 3, retryDelayMin: 60 },
      organizationId: "org-1",
      closeSession,
    });

  const hangup = (world: ReturnType<typeof createWorld>, attemptId: string) =>
    world.callAttemptService.handleWebhookEvent(
      attemptId,
      "call.hangup",
      call({
        answeredAt: new Date(Date.now() - 42_000),
        endedAt: new Date(),
        hangupCause: "normal_clearing",
      }),
    );

  it("does not rewind a callback lead when the same accepted disposition is replayed", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    const schedule = world.callbackService.scheduleFromCampaign;
    const keys = new Set<string>();
    world.callbackService.scheduleFromCampaign = async (input) => {
      const key = `${input.assignment?.attemptId}:${input.assignment?.dispositionedAt?.getTime()}`;
      if (keys.has(key)) return;
      await schedule(input);
      keys.add(key);
    };
    const input = {
      callAttemptId: attemptId,
      disposition: {
        ...notInterested,
        canonicalOutcome: "callback_scheduled",
        triggersCallback: true,
      },
      campaignDefaults: world.campaign,
      organizationId: "org-1",
      callback: { scheduledAt: new Date(Date.now() + 60_000) },
    };
    await world.callAttemptService.submitDisposition(input as never);
    world.lead("lead-1").status = "queued";
    await world.callAttemptService.submitDisposition(input as never);
    assert.equal(world.lead("lead-1").status, "queued");
    assert.equal(world.campaignCallbacks.length, 1);
  });

  it("releases a completed call's lead when its expired session cannot prompt for disposition", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    world.session().lastHeartbeat = new Date(Date.now() - 60_000);
    await world.agentSessionService.cleanupStaleSessions();
    assert.equal(world.session().status, "offline");
    assert.equal(
      world.lead("lead-1").lockedBy,
      "session-1",
      "the live call keeps its lead",
    );
    const beforeHangup = Date.now();
    await hangup(world, attemptId);
    const afterHangup = Date.now();
    await hangup(world, attemptId);
    assert.equal(world.session().status, "offline");
    assert.equal(world.session().currentLeadId, null);
    assert.equal(world.lead("lead-1").status, "queued");
    assert.equal(world.lead("lead-1").attempts, 1);
    const retryAt = world.lead("lead-1").nextCallAt!.getTime();
    const delay = world.campaign.retryDelayMin * 60_000;
    assert.ok(
      retryAt >= beforeHangup + delay && retryAt <= afterHangup + delay,
    );
    assert.equal(world.session().totalTalkSec, 42);
    assert.equal(world.of("disposition.required").length, 0);
  });

  it("releases the lead when stale cleanup wins between hangup and the wrap-up transition", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    world.session().lastHeartbeat = new Date(Date.now() - 60_000);
    const transition = world.sessionRepo.transitionIf;
    world.sessionRepo.transitionIf = async (...args) => {
      if (args[2] === "wrap_up")
        await world.agentSessionService.cleanupStaleSessions();
      return transition(...args);
    };
    await hangup(world, attemptId);
    assert.equal(world.session().status, "offline");
    assert.equal(world.session().currentLeadId, null);
    assert.equal(world.lead("lead-1").lockedBy, null);
    assert.equal(world.lead("lead-1").status, "queued");
  });

  it("waits for the persisted hangup count before exhausting a disconnected lead", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    world.lead("lead-1").attempts = 2;
    world.attempts.get(attemptId)!.attemptNumber = 3;
    world.session().lastHeartbeat = new Date(Date.now() - 60_000);
    await world.agentSessionService.cleanupStaleSessions();
    assert.equal(world.lead("lead-1").lockedBy, "session-1");
    assert.equal(world.lead("lead-1").attempts, 2);
    await hangup(world, attemptId);
    assert.equal(world.lead("lead-1").attempts, 3);
    assert.equal(world.lead("lead-1").status, "exhausted");
    assert.equal(world.lead("lead-1").lockedBy, null);
    assert.equal(world.session().currentLeadId, null);
  });

  it("recomputes disconnected retry policy when the persisted count changes before cleanup commits", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    world.lead("lead-1").attempts = 1;
    world.session().lastHeartbeat = new Date(Date.now() - 60_000);
    await world.agentSessionService.cleanupStaleSessions();
    const end = world.sessionRepo.endIfUnchanged;
    let raced = false;
    world.sessionRepo.endIfUnchanged = async (...args) => {
      if (args[2]?.assignmentRetry && !raced) {
        raced = true;
        world.lead("lead-1").attempts = 3;
      }
      return end(...args);
    };
    await hangup(world, attemptId);
    assert.equal(raced, true);
    assert.equal(world.lead("lead-1").status, "exhausted");
    assert.equal(world.session().currentLeadId, null);
  });

  it("retries disconnected assignment cleanup after a transient policy read failure", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    world.session().lastHeartbeat = new Date(Date.now() - 60_000);
    const find = world.leadRepo.findByIdWithContact;
    let failed = false;
    world.leadRepo.findByIdWithContact = async (id) => {
      if (!failed) {
        failed = true;
        throw new Error("temporary policy read failure");
      }
      return find(id);
    };
    await assert.rejects(
      world.agentSessionService.cleanupStaleSessions(),
      /temporary policy read failure/,
    );
    assert.equal(world.session().status, "offline");
    assert.equal(world.session().currentLeadId, "lead-1");
    assert.equal(await world.agentSessionService.cleanupStaleSessions(), 1);
    assert.equal(world.session().currentLeadId, null);
    assert.equal(world.lead("lead-1").status, "queued");
  });

  it("settles a disconnected completed assignment before replacing its session", async () => {
    for (const count of [1, 3]) {
      const { world, attemptId } = await dialedAndAnswered();
      world.lead("lead-1").attempts = count - 1;
      world.attempts.get(attemptId)!.attemptNumber = count;
      world.session().lastHeartbeat = new Date(Date.now() - 60_000);
      await world.agentSessionService.cleanupStaleSessions();
      await world.attemptRepo.markEndedIf(attemptId, { callId: "call-1" });
      const before = Date.now();
      const replacement = await world.agentSessionService.startSession({
        campaignId: "campaign-1",
        userId: "user-1",
        organizationId: "org-1",
        waitForEvents: true,
      });
      assert.equal(
        world.session().startedAt.getTime(),
        replacement.startedAt.getTime(),
      );
      assert.equal(world.session().currentLeadId, null);
      assert.equal(
        world.lead("lead-1").status,
        count === 3 ? "exhausted" : "queued",
      );
      if (count < 3)
        assert.ok(
          world.lead("lead-1").nextCallAt!.getTime() >=
            before + world.campaign.retryDelayMin * 60_000,
        );
    }
  });

  it("restarts an offline session when hangup saved the call but left its campaign attempt open", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    world.session().lastHeartbeat = new Date(Date.now() - 60_000);
    await world.agentSessionService.cleanupStaleSessions();
    assert.equal(world.session().status, "offline");
    assert.equal(world.session().currentLeadId, "lead-1");

    const endedAt = new Date();
    const ended = {
      id: "call-1",
      userId: "user-1",
      answeredAt: new Date(endedAt.getTime() - 42_000),
      endedAt,
      hangupCause: "normal_clearing",
    };
    world.endedCalls.set(ended.id, ended);

    const beforeRetry = Date.now();
    const restarted = await world.agentSessionService.startSession({
      campaignId: "campaign-1",
      userId: "user-1",
      organizationId: "org-1",
      waitForEvents: true,
    });
    assert.equal(restarted.endedAt, null);
    assert.equal(restarted.currentLeadId, null);
    assert.equal(world.attempts.get(attemptId)!.status, "ended");
    assert.deepEqual(world.attempts.get(attemptId)!.endedAt, endedAt);
    assert.equal(world.attempts.get(attemptId)!.durationSec, 42);
    assert.equal(world.lead("lead-1").attempts, 1);
    assert.equal(world.lead("lead-1").lockedBy, null);
    assert.ok(
      world.lead("lead-1").nextCallAt!.getTime() >=
        beforeRetry + world.campaign.retryDelayMin * 60_000,
    );

    await world.callAttemptService.handleWebhookEvent(
      attemptId,
      "call.hangup",
      ended,
    );
    assert.equal(world.lead("lead-1").attempts, 1);
    assert.equal(world.session().currentLeadId, null);
    await world.agentSessionService.activateAfterEvents(
      restarted.id,
      restarted.startedAt,
    );
    await world.runTick();
    assert.equal(world.session().currentLeadId, "lead-2");
  });

  it("restarts an offline session whose retained lead has been deleted", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    world.session().lastHeartbeat = new Date(Date.now() - 60_000);
    await world.agentSessionService.cleanupStaleSessions();
    world.leads.delete("lead-1");
    world.attempts.delete(attemptId);

    const restarted = await world.agentSessionService.startSession({
      campaignId: "campaign-1",
      userId: "user-1",
      organizationId: "org-1",
    });
    assert.equal(restarted.status, "ready");
    assert.equal(restarted.currentLeadId, null);
  });

  it("does not postpone an undialed assignment merely because the lead has earlier attempts", async () => {
    for (const withAttempt of [false, true]) {
      const world = createWorld({ dialerMode: "preview", leads: 1 });
      world.lead("lead-1").attempts = 1;
      const originalNextCallAt = new Date(Date.now() - 1000);
      world.lead("lead-1").nextCallAt = originalNextCallAt;
      await world.runTick();
      const current = [...world.attempts.values()][0];
      if (!withAttempt) world.attempts.clear();
      const older = new Date(world.session().reservedAt!.getTime() - 1000);
      world.attempts.set("historical", {
        ...current,
        id: "historical",
        attemptNumber: 1,
        status: "ended",
        callId: "older-call",
        sessionReservedAt: older,
        createdAt: older,
        initiatedAt: older,
      });
      world.session().lastHeartbeat = new Date(Date.now() - 60_000);
      await world.agentSessionService.cleanupStaleSessions();
      assert.equal(world.lead("lead-1").status, "queued");
      assert.equal(
        world.lead("lead-1").nextCallAt?.getTime(),
        originalNextCallAt.getTime(),
      );
      assert.equal(world.lead("lead-1").attempts, 1);
      assert.equal(world.session().currentLeadId, null);
    }
  });

  it("delays a disconnected completed assignment regardless of creation time or legacy fences", async () => {
    for (const legacy of [false, true]) {
      const { world, attemptId } = await dialedAndAnswered();
      await hangup(world, attemptId);
      const attempt = world.attempts.get(attemptId)!;
      attempt.createdAt = new Date(
        world.session().reservedAt!.getTime() - 1000,
      );
      if (legacy) {
        attempt.sessionStartedAt = null;
        attempt.sessionReservedAt = null;
        world.lead("lead-1").status = "locked";
      }
      world.session().lastHeartbeat = new Date(Date.now() - 60_000);
      const before = Date.now();
      await world.agentSessionService.cleanupStaleSessions();
      assert.equal(world.session().currentLeadId, null);
      assert.equal(world.lead("lead-1").status, "queued");
      assert.ok(
        world.lead("lead-1").nextCallAt!.getTime() >=
          before + world.campaign.retryDelayMin * 60_000,
      );
    }
  });

  it("rejects a disposition when a new assignment wins before its lead write", async () => {
    for (const atRetry of [false, true]) {
      const { world, attemptId } = await dialedAndAnswered();
      await hangup(world, attemptId);
      const update = world.leadRepo.updateStatus;
      let replaced = false;
      world.leadRepo.updateStatus = async (...args) => {
        if (!replaced && args[1] === (atRetry ? "queued" : "dispositioned")) {
          replaced = true;
          const lead = world.lead("lead-1");
          Object.assign(lead, {
            status: "locked",
            lockedBy: "session-1",
            lockedAt: new Date(Date.now() + 1000),
          });
          world.session().status = "reserved";
          world.session().reservedAt = new Date(Date.now() + 1000);
          world.attempts.set("replacement", {
            ...world.attempts.get(attemptId)!,
            id: "replacement",
            callId: null,
            status: "created",
            attemptNumber: 2,
            createdAt: new Date(Date.now() + 1000),
          });
        }
        return update(...args);
      };
      await assert.rejects(
        world.callAttemptService.submitDisposition({
          callAttemptId: attemptId,
          disposition: { ...notInterested, triggersRetry: atRetry },
          campaignDefaults: world.campaign,
          organizationId: "org-1",
        }),
        ConflictException,
      );
      assert.equal(replaced, true);
      assert.equal(world.lead("lead-1").status, "locked");
      assert.equal(world.lead("lead-1").lockedBy, "session-1");
      assert.equal(world.session().status, "reserved");
      assert.equal(world.attempts.get("replacement")!.status, "created");
    }
  });

  it("rejects an older disposition's retry or callback after a newer save wins", async () => {
    for (const callback of [false, true]) {
      const { world, attemptId } = await dialedAndAnswered();
      await hangup(world, attemptId);
      const newer = () =>
        world.callAttemptService.submitDisposition({
          callAttemptId: attemptId,
          disposition: {
            ...notInterested,
            id: "newer",
            code: "newer",
            triggersCompletion: true,
          },
          campaignDefaults: world.campaign,
          organizationId: "org-1",
        });
      let superseded = false;
      if (callback) {
        const schedule = world.callbackService.scheduleFromCampaign;
        world.callbackService.scheduleFromCampaign = async (input) => {
          superseded = true;
          await newer();
          return schedule(input);
        };
      } else {
        const update = world.leadRepo.updateStatus;
        world.leadRepo.updateStatus = async (...args) => {
          if (args[1] === "queued" && !superseded) {
            superseded = true;
            await newer();
          }
          return update(...args);
        };
      }
      await assert.rejects(
        world.callAttemptService.submitDisposition({
          callAttemptId: attemptId,
          disposition: {
            ...notInterested,
            triggersRetry: !callback,
            triggersCallback: callback,
          },
          ...(callback
            ? { callback: { scheduledAt: new Date(Date.now() + 60_000) } }
            : {}),
          campaignDefaults: world.campaign,
          organizationId: "org-1",
        }),
        ConflictException,
      );
      assert.equal(superseded, true);
      assert.equal(world.attempts.get(attemptId)!.dispositionCode, "newer");
      assert.equal(world.lead("lead-1").status, "completed");
      assert.equal(world.session().status, "ready");
      assert.equal(world.campaignCallbacks.length, 0);
    }
  });

  it("does not close the session after a newer disposition queues an unchanged retry", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    const transition = world.sessionRepo.transitionIf;
    let superseded = false;
    world.sessionRepo.transitionIf = async (...args) => {
      if (args[2] === "offline" && !superseded) {
        superseded = true;
        await world.callAttemptService.submitDisposition({
          callAttemptId: attemptId,
          disposition: {
            ...notInterested,
            id: "retry",
            code: "retry",
            triggersRetry: true,
          },
          campaignDefaults: world.campaign,
          organizationId: "org-1",
        });
      }
      return transition(...args);
    };
    assert.equal((await dispose(world, attemptId, true)).sessionClosed, false);
    assert.equal(superseded, true);
    assert.equal(world.session().status, "ready");
    assert.equal(world.lead("lead-1").status, "queued");
    assert.ok(world.lead("lead-1").nextCallAt! > new Date());
    assert.equal(world.attempts.get(attemptId)!.dispositionCode, "retry");
  });

  it("leaves a reclaimed reservation intact when a disposition finishes after its lead write", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    const transition = world.sessionRepo.transitionIf;
    world.sessionRepo.transitionIf = async (...args) => {
      if (args[2] === "ready") {
        world.session().status = "reserved";
        world.session().reservedAt = new Date(
          world.session().reservedAt!.getTime() + 1,
        );
        Object.assign(world.lead("lead-1"), {
          status: "locked",
          lockedBy: "session-1",
          lockedAt: new Date(),
        });
        world.attempts.set("replacement", {
          ...world.attempts.get(attemptId)!,
          id: "replacement",
          callId: null,
          status: "created",
          attemptNumber: 2,
          createdAt: new Date(),
        });
      }
      return transition(...args);
    };
    await dispose(world, attemptId);
    assert.equal(world.session().status, "reserved");
    assert.equal(world.session().currentLeadId, "lead-1");
    assert.equal(world.lead("lead-1").status, "locked");
  });

  it("resumes a paused wrap-up on the same lead until its outcome is recorded", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    await world.agentSessionService.pause("session-1");
    await world.agentSessionService.pause("session-1");
    await world.agentSessionService.resume("session-1");
    await world.agentSessionService.resume("session-1");
    await world.runTick();
    assert.equal(world.session().status, "wrap_up");
    assert.equal(world.of("call.initiate").length, 1);
    await dispose(world, attemptId);
    await world.runTick();
    assert.equal(world.of("call.initiate").length, 2);
  });

  it("does not let a late disposition close a replacement session", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    await world.agentSessionService.endSession("session-1");
    world.lead("lead-1").nextCallAt = new Date(Date.now() + 60_000);
    const next = await world.agentSessionService.startSession({
      campaignId: "campaign-1",
      userId: "user-1",
      organizationId: "org-1",
      waitForEvents: true,
    });
    const result = await dispose(world, attemptId, true);
    assert.equal(result.sessionClosed, false);
    assert.equal(world.session().endedAt, null);
    await world.agentSessionService.activateAfterEvents(
      next.id,
      next.startedAt,
    );
    await world.runTick();
    assert.equal(world.session().currentLeadId, "lead-2");
  });

  it("settles a late hangup without moving or charging talk time to the next incarnation", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await dispose(world, attemptId);
    await world.agentSessionService.endSession("session-1");
    const next = await world.agentSessionService.startSession({
      campaignId: "campaign-1",
      userId: "user-1",
      organizationId: "org-1",
      waitForEvents: true,
    });
    await hangup(world, attemptId);
    assert.equal(world.attempts.get(attemptId)!.durationSec, 42);
    assert.equal(world.session().callsAttempted, 0);
    assert.equal(world.session().totalTalkSec, 0);
    assert.equal(world.session().startedAt.getTime(), next.startedAt.getTime());
    assert.equal(world.session().status, "offline");
  });

  for (const mode of ["rotated", "disabled"]) {
    it(`dials eligible leads through repeated stop/start cycles with caller ID ${mode}`, async () => {
      const world = createWorld({ leads: 8 });
      world.session().status = "offline";
      world.rotation.reason = mode;
      world.rotation.enabled = mode !== "disabled";
      for (let cycle = 0; cycle < 3; cycle++) {
        const session = await world.agentSessionService.startSession({
          campaignId: "campaign-1",
          userId: "user-1",
          organizationId: "org-1",
          waitForEvents: true,
        });
        await world.runTick();
        assert.equal(
          world.session().currentLeadId,
          null,
          "no lead can be sent before its event stream is attached",
        );
        await world.agentSessionService.activateAfterEvents(
          session.id,
          session.startedAt,
        );
        for (let n = 0; n < 2; n++) {
          const before = world.of("call.initiate").length;
          await world.runTick();
          assert.equal(world.of("call.initiate").length, before + 1);
          const attemptId = world.of("call.initiate").at(-1)!.data.attemptId;
          assert.equal(
            world.of("call.initiate").at(-1)!.data.callerIdNumber,
            mode === "disabled" ? "+12125559998" : "+12125559999",
          );
          await world.callAttemptService.handleWebhookEvent(
            attemptId,
            "call.initiated",
            call(),
          );
          await world.callAttemptService.handleWebhookEvent(
            attemptId,
            "call.answered",
            call(),
          );
          await hangup(world, attemptId);
          await dispose(world, attemptId);
        }
        await world.agentSessionService.endSession(
          session.id,
          session.startedAt,
        );
        await world.agentSessionService.endSession(
          session.id,
          session.startedAt,
        );
        assert.equal(world.session().status, "offline");
        assert.ok([...world.leads.values()].every((l) => !l.lockedBy));
      }
      assert.equal(world.of("call.initiate").length, 6);
      assert.equal(
        new Set(world.of("call.initiate").map((e) => e.data.attemptId)).size,
        6,
      );
      assert.equal(
        [...world.leads.values()].filter((l) => l.status === "queued").length,
        2,
      );
    });
  }

  it("refuses to end a live call and retains its lead even when the heartbeat is stale", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await assert.rejects(
      world.agentSessionService.endSession("session-1"),
      /active call/,
    );
    world.session().lastHeartbeat = new Date(Date.now() - 60_000);
    assert.equal(await world.agentSessionService.cleanupStaleSessions(), 1);
    assert.equal(world.session().status, "offline");
    assert.equal(world.lead("lead-1").lockedBy, "session-1");
    await assert.rejects(
      world.agentSessionService.startSession({
        campaignId: "campaign-1",
        userId: "user-1",
        organizationId: "org-1",
      }),
      /on a call/,
    );
    await hangup(world, attemptId);
    await world.agentSessionService.startSession({
      campaignId: "campaign-1",
      userId: "user-1",
      organizationId: "org-1",
    });
    await world.runTick();
    assert.equal(world.session().status, "dialing");
  });

  it("rejects invalid callback dates before accepting any callback-triggering outcome", async () => {
    for (const outcome of ["interested", "follow_up", "callback_scheduled"]) {
      const { world, attemptId } = await dialedAndAnswered();
      await hangup(world, attemptId);
      await assert.rejects(
        world.callAttemptService.submitDisposition({
          callAttemptId: attemptId,
          disposition: {
            ...notInterested,
            code: outcome,
            canonicalOutcome: outcome,
            triggersCallback: true,
          } as never,
          callback: { scheduledAt: new Date(NaN) },
          campaignDefaults: { maxAttempts: 3, retryDelayMin: 60 },
          organizationId: "org-1",
        }),
        BadRequestException,
      );
      assert.deepEqual(world.outcomeWrites, []);
      assert.equal(world.attempts.get(attemptId)!.status, "ended");
    }
  });
  it("makes a stop request DNC even when the disposition would otherwise schedule or complete", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    const result = await world.callAttemptService.submitDisposition({
      callAttemptId: attemptId,
      disposition: {
        ...notInterested,
        code: "interested",
        canonicalOutcome: "interested",
        triggersCallback: true,
        triggersCompletion: true,
      } as never,
      callback: { scheduledAt: new Date(Date.now() + 86400000) },
      stopRequested: true,
      campaignDefaults: { maxAttempts: 3, retryDelayMin: 60 },
      organizationId: "org-1",
    });
    assert.equal(result.action, "dnc");
    assert.equal(world.lead("lead-1").status, "dnc");
    assert.equal(
      world.dncWrites.length,
      0,
      "accepted outcome owns the DNC write",
    );
  });

  it("persists a stop request when there is no linked call or canonical outcome", async () => {
    for (const without of ["call", "outcome"]) {
      const { world, attemptId } = await dialedAndAnswered();
      await hangup(world, attemptId);
      if (without === "call") world.attempts.get(attemptId)!.callId = null;
      const result = await world.callAttemptService.submitDisposition({
        callAttemptId: attemptId,
        disposition: {
          ...notInterested,
          ...(without === "outcome"
            ? { code: "custom_result", canonicalOutcome: null }
            : {}),
          triggersCompletion: true,
        } as never,
        stopRequested: true,
        campaignDefaults: { maxAttempts: 3, retryDelayMin: 60 },
        organizationId: "org-1",
      });
      assert.equal(result.action, "dnc");
      assert.equal(world.lead("lead-1").status, "dnc");
      assert.deepEqual(world.dncWrites, [
        {
          phoneNumber: world.lead("lead-1").contact.phoneNumber,
          userId: "user-1",
          organizationId: "org-1",
          reason: "Disposition: Not interested",
          source: "disposition",
          addedByUserId: "user-1",
        },
      ]);
    }
  });

  it("counts the attempt once and sends the agent on when the disposition and the hangup webhook race", async () => {
    for (const order of ["together", "hangup-first", "dispose-first"]) {
      const { world, attemptId } = await dialedAndAnswered();

      if (order === "together") {
        await Promise.all([
          dispose(world, attemptId),
          hangup(world, attemptId),
        ]);
      } else if (order === "hangup-first") {
        await hangup(world, attemptId);
        await dispose(world, attemptId);
      } else {
        await dispose(world, attemptId);
        await hangup(world, attemptId);
      }

      const lead = world.lead("lead-1");
      assert.equal(lead.attempts, 1, `${order}: attempts`);
      assert.equal(lead.status, "completed", `${order}: lead status`);
      assert.equal(world.session().status, "ready", `${order}: session status`);
      assert.equal(world.session().currentLeadId, null, `${order}: lead ref`);
      assert.equal(world.session().callsAttempted, 1, `${order}: stats`);
      assert.equal(world.session().totalTalkSec, 42, `${order}: talk time`);
      const stored = world.attempts.get(attemptId)!;
      assert.equal(stored.status, "dispositioned", `${order}: attempt`);
      assert.equal(stored.durationSec, 42, `${order}: duration`);
    }
  });

  it("records a workspace disposition's canonical outcome on the call and the attempt", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    const demoBooked = {
      ...notInterested,
      id: "disposition-demo",
      code: "demo_booked",
      label: "Demo booked",
      category: "positive",
      canonicalOutcome: "meeting_booked",
      triggersCompletion: true,
    };

    const result = await world.callAttemptService.submitDisposition({
      callAttemptId: attemptId,
      disposition: demoBooked as never,
      note: "Friday 10am",
      campaignDefaults: { maxAttempts: 3, retryDelayMin: 60 },
      organizationId: "org-1",
    });

    assert.equal(result.action, "completed");
    const stored = world.attempts.get(attemptId)!;
    assert.equal(stored.dispositionCode, "demo_booked");
    assert.equal(stored.dispositionOutcome, "meeting_booked");
    assert.deepEqual(world.outcomeWrites, [
      [
        "recordOutcome",
        "call-1",
        "meeting_booked",
        "Friday 10am",
        { id: "disposition-demo", name: "Demo booked" },
      ],
    ]);
  });

  it("records a custom-code campaign disposition without inventing an outcome", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    const busy = {
      ...notInterested,
      id: "legacy-busy",
      campaignId: "campaign-1",
      organizationId: null,
      userId: null,
      code: "busy",
      label: "Busy",
      canonicalOutcome: null,
    };

    await world.callAttemptService.submitDisposition({
      callAttemptId: attemptId,
      disposition: busy as never,
      campaignDefaults: { maxAttempts: 3, retryDelayMin: 60 },
      organizationId: "org-1",
    });

    assert.equal(world.attempts.get(attemptId)!.dispositionOutcome, null);
    assert.deepEqual(world.outcomeWrites, [
      [
        "recordDispositionWithoutOutcome",
        "call-1",
        { id: "legacy-busy", name: "Busy" },
        undefined,
      ],
    ]);
  });

  it("refuses another organization's disposition and leaves the lead as it was", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);

    await assert.rejects(
      world.callAttemptService.submitDisposition({
        callAttemptId: attemptId,
        disposition: { ...notInterested, organizationId: "org-2" } as never,
        campaignDefaults: { maxAttempts: 3, retryDelayMin: 60 },
        organizationId: "org-1",
      }),
      ForbiddenException,
    );
    assert.equal(world.attempts.get(attemptId)!.status, "ended");
    assert.equal(world.lead("lead-1").status, "wrap_up");
    assert.deepEqual(world.outcomeWrites, []);
  });

  it("emits the agent's next state before anything else, so it cannot land behind the next lead", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    world.events.length = 0;

    await dispose(world, attemptId);

    const [first] = world.of("session.state");
    assert.equal(first.data.status, "ready");
    assert.equal(first.data.attemptId, attemptId);
  });

  it("ignores a redelivered hangup", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    await hangup(world, attemptId);

    assert.equal(world.lead("lead-1").attempts, 1);
    assert.equal(world.session().callsAttempted, 1);
    assert.equal(world.session().totalTalkSec, 42);
    assert.equal(world.of("disposition.required").length, 1);
  });

  it("ignores lifecycle events from a leg that belongs to another user", async () => {
    const world = createWorld();
    await world.runTick();
    const attempt = [...world.attempts.values()][0];

    await world.callAttemptService.handleWebhookEvent(
      attempt.id,
      "call.initiated",
      call({ userId: "intruder" }),
    );
    await world.callAttemptService.handleWebhookEvent(
      attempt.id,
      "call.hangup",
      call({ userId: "intruder" }),
    );

    const stored = world.attempts.get(attempt.id)!;
    assert.equal(stored.callId, null);
    assert.equal(stored.status, "dialing");
    assert.equal(world.session().status, "dialing");
    assert.equal(world.lead("lead-1").attempts, 0);
  });

  it("closes the session after the lead when asked to", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);

    const result = await dispose(world, attemptId, true);

    assert.equal(result.sessionClosed, true);
    assert.equal(world.session().status, "offline");
    await world.runTick();
    assert.equal(world.of("call.initiate").length, 1);
  });

  it("refuses an outcome for an attempt whose lead has been dialed again since", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    // The session was ended mid-wrap-up; the lead went back and was dialed again.
    await world.agentSessionService.endSession("session-1");
    world.session().status = "ready";
    await world.runTick();
    assert.equal(world.attempts.size, 2);

    await assert.rejects(dispose(world, attemptId), /dialed again/);
  });
  it("does not attribute late metrics or close requests to a replacement using dispatch time", async () => {
    const { world, attemptId } = await dialedAndAnswered();
    await hangup(world, attemptId);
    const next = await world.agentSessionService.startSession({
      campaignId: "campaign-1",
      userId: "user-1",
      organizationId: "org-1",
      waitForEvents: true,
    });
    await world.agentSessionService.activateAfterEvents(
      next.id,
      next.startedAt,
    );
    world.attempts.get(attemptId)!.initiatedAt = new Date(Date.now() + 100_000);
    world.attempts.get(attemptId)!.durationSec = null;
    await world.callAttemptService.handleWebhookEvent(
      attemptId,
      "call.hangup",
      call({ answeredAt: new Date(Date.now() - 42_000), endedAt: new Date() }),
    );
    assert.equal(world.session().totalTalkSec, 0);
    const result = await dispose(world, attemptId, true);
    assert.equal(result.sessionClosed, false);
    assert.equal(world.session().status, "ready");
  });
});

describe("AgentSessionService.startSession", () => {
  const start = (world: ReturnType<typeof createWorld>) =>
    world.agentSessionService.startSession({
      campaignId: "campaign-1",
      userId: "user-1",
      organizationId: "org-1",
      waitForEvents: true,
    });

  it("requires the observed lock timestamp before canceling an assignment", async () => {
    const world = createWorld({ dialerMode: "preview" });
    await world.runTick();
    const attempt = [...world.attempts.values()][0];
    const input: Parameters<CallAttemptService["releaseUndialed"]>[0] = {
      agentSessionId: "session-1",
      agentUserId: "user-1",
      campaignLeadId: "lead-1",
      sessionStartedAt: world.session().startedAt,
      reservedAt: world.session().reservedAt,
      attemptId: attempt.id,
      leadLockedAt: undefined as unknown as Date,
      from: ["reserved"],
      to: "ready",
    };
    assert.equal(await world.callAttemptService.releaseUndialed(input), false);
    assert.equal(world.session().status, "reserved");
    assert.equal(world.lead("lead-1").lockedBy, "session-1");
    assert.equal(world.attempts.size, 1);
    assert.equal(
      await world.callAttemptService.releaseUndialed({
        ...input,
        leadLockedAt: world.lead("lead-1").lockedAt,
      }),
      true,
    );
    assert.equal(world.lead("lead-1").status, "queued");
  });

  it("does not release a replacement reservation when a skip finishes late", async () => {
    const world = createWorld({ dialerMode: "preview", leads: 1 });
    await world.runTick();
    const lockedAt = world.lead("lead-1").lockedAt!;
    const transition = world.sessionRepo.transitionIf;
    let replaced = false;
    world.sessionRepo.transitionIf = async (...args) => {
      if (replaced || args[1].undialedAttemptId === undefined)
        return transition(...args);
      replaced = true;
      await world.orchestrator.skipLead("session-1");
      const lead = await world.leadRepo.lockNextLead(
        "campaign-1",
        "session-1",
        3,
      );
      assert.ok(lead);
      world.lead("lead-1").lockedAt = new Date(lockedAt.getTime() + 1);
      assert.ok(
        await world.agentSessionService.claimForLead(
          "session-1",
          lead.id,
          world.session().startedAt,
        ),
      );
      await world.callAttemptService.createAttempt({
        campaignId: "campaign-1",
        campaignLeadId: lead.id,
        agentSessionId: "session-1",
        agentUserId: "user-1",
        sessionStartedAt: world.session().startedAt,
        reservedAt: world.session().reservedAt,
        leadLockedAt: world.lead("lead-1").lockedAt,
        attemptNumber: 1,
      });
      return transition(...args);
    };
    await assert.rejects(
      world.orchestrator.skipLead("session-1"),
      ConflictException,
    );
    assert.equal(world.session().status, "reserved");
    assert.equal(world.lead("lead-1").status, "locked");
    assert.equal(world.lead("lead-1").lockedBy, "session-1");
    assert.equal(world.attempts.size, 1);
  });

  it("fences a former worker at attempt creation and at dispatch after the same lead is reclaimed", async () => {
    for (const beforeCreate of [true, false]) {
      const world = createWorld({ leads: 1 });
      let replacementReservation: Date | undefined;
      let replacementLock: Date | undefined;
      const reclaim = () => {
        replacementReservation = new Date(
          world.session().reservedAt!.getTime() + 1,
        );
        replacementLock = new Date(
          world.lead("lead-1").lockedAt!.getTime() + 1,
        );
        world.session().reservedAt = replacementReservation;
        world.lead("lead-1").lockedAt = replacementLock;
      };
      if (beforeCreate) {
        const create = world.attemptRepo.create;
        world.attemptRepo.create = async (data) => {
          reclaim();
          return create(data);
        };
      } else {
        const transition = world.sessionRepo.transitionIf;
        world.sessionRepo.transitionIf = async (...args) => {
          if (args[2] === "dialing") reclaim();
          return transition(...args);
        };
      }
      await world.runTick();
      assert.ok(replacementReservation);
      assert.ok(replacementLock);
      assert.deepEqual(world.session().reservedAt, replacementReservation);
      assert.deepEqual(world.lead("lead-1").lockedAt, replacementLock);
      assert.equal(world.of("call.initiate").length, 0);
      assert.equal(world.session().status, "reserved");
      assert.equal(world.lead("lead-1").lockedBy, "session-1");
      assert.equal(world.attempts.size, 0);
    }
  });

  it(
    "ends an activation that commits after its stream has disconnected",
    { timeout: 5_000 },
    async () => {
      for (const dispatchBeforeCommitReturns of [false, true]) {
        const world = createWorld();
        const pending = await start(world);
        let attached = true;
        let written!: () => void;
        let release!: () => void;
        const readyWritten = new Promise<void>((resolve) => {
          written = resolve;
        });
        const commit = new Promise<void>((resolve) => {
          release = resolve;
        });
        const transition = world.sessionRepo.transitionIf;
        world.sessionRepo.transitionIf = async (...args) => {
          const moved = await transition(...args);
          if (args[2] === "ready") {
            written();
            await commit;
          }
          return moved;
        };
        const activating = world.agentSessionService.activateAfterEvents(
          pending.id,
          pending.startedAt,
          () => attached,
        );
        try {
          await within(
            Promise.race([
              readyWritten,
              activating.then(() => {
                throw new Error(
                  "Activation settled before readiness was written",
                );
              }),
            ]),
          );
          attached = false;
          if (dispatchBeforeCommitReturns) await world.runTick();
          release();
          await within(activating);
          assert.equal(world.session().status, "offline");
          assert.ok(world.session().endedAt);
          assert.equal(
            world.session().currentLeadId,
            dispatchBeforeCommitReturns ? "lead-1" : null,
          );
        } finally {
          release();
          await within(activating);
        }
      }
    },
  );

  it("does not activate a stream that closes before the readiness write", async (t) => {
    const world = createWorld();
    const pending = await start(world);
    const attached = false;
    const successfulReadyWhileDetached: boolean[] = [];
    const transition = world.sessionRepo.transitionIf;
    t.mock.method(
      world.sessionRepo,
      "transitionIf",
      async (...args: Parameters<typeof transition>) => {
        const moved = await transition(...args);
        if (moved && args[2] === "ready")
          successfulReadyWhileDetached.push(!attached);
        return moved;
      },
    );
    await world.agentSessionService.activateAfterEvents(
      pending.id,
      pending.startedAt,
      () => attached,
    );
    assert.deepEqual(successfulReadyWhileDetached, []);
    assert.equal(world.session().status, "offline");
  });

  it(
    "leaves a still-served incarnation running after losing stream setup ownership",
    { timeout: 3_000 },
    async () => {
      const world = createWorld();
      const pending = await start(world);
      let attached = true;
      let owned = true;
      let written!: () => void;
      let release!: () => void;
      const ready = new Promise<void>((resolve) => {
        written = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const transition = world.sessionRepo.transitionIf;
      world.sessionRepo.transitionIf = async (...args) => {
        const moved = await transition(...args);
        if (moved && args[2] === "ready") {
          written();
          await gate;
        }
        return moved;
      };
      const activating = world.agentSessionService.activateAfterEvents(
        pending.id,
        pending.startedAt,
        () => attached,
        async () => owned,
      );
      try {
        await within(
          Promise.race([
            ready,
            activating.then(() => {
              throw new Error("Activation settled before readiness");
            }),
          ]),
        );
        attached = false;
        owned = false;
        release();
        await within(activating);
        assert.equal(world.session().status, "ready");
        assert.equal(world.session().endedAt, null);
      } finally {
        release();
        await within(activating);
      }
    },
  );

  it("keeps a provider leg's assignment when it links before timeout cancellation", async () => {
    const world = createWorld();
    await world.runTick();
    const attempt = [...world.attempts.values()][0];
    attempt.initiatedAt = new Date(Date.now() - 100_000);
    const transition = world.sessionRepo.transitionIf;
    world.sessionRepo.transitionIf = async (...args) => {
      if (args[1].undialedAttemptId)
        await world.callAttemptService.handleWebhookEvent(
          attempt.id,
          "call.initiated",
          {
            id: "call-1",
            userId: "user-1",
            answeredAt: null,
            endedAt: null,
            hangupCause: null,
          },
        );
      return transition(...args);
    };
    const releases = world.leaseReleases.length;
    world.forceStalledSweep();
    await world.runTick();
    assert.equal(world.session().status, "dialing");
    assert.equal(world.session().currentLeadId, "lead-1");
    assert.equal(world.lead("lead-1").lockedBy, "session-1");
    assert.equal(world.attempts.get(attempt.id)!.callId, "call-1");
    assert.equal(world.leaseReleases.length, releases);
  });

  it("fences disconnect compensation when a successor attaches after lease renewal", async () => {
    const world = createWorld();
    const pending = await start(world);
    let attached = true;
    const transition = world.sessionRepo.transitionIf;
    world.sessionRepo.transitionIf = async (...args) => {
      const moved = await transition(...args);
      if (moved && args[2] === "ready") attached = false;
      return moved;
    };
    const end = world.sessionRepo.endIfUnchanged;
    let successors = 0;
    world.sessionRepo.endIfUnchanged = async (...args) => {
      successors++;
      const successor = await world.agentSessionService.claimEventStreamSetup(
        pending.id,
        pending.startedAt,
      );
      try {
        return await end(...args);
      } finally {
        await successor.release();
      }
    };
    await world.agentSessionService.activateAfterEvents(
      pending.id,
      pending.startedAt,
      () => attached,
    );
    assert.equal(successors, 1);
    assert.equal(world.session().status, "ready");
    assert.equal(world.session().endedAt, null);
  });

  it("does not let an expired setup writer overwrite a successor attachment", async () => {
    const world = createWorld();
    const pending = await start(world);
    const heartbeat = world.sessionRepo.heartbeat;
    let successorId: string | null = null;
    let stalled = false;
    world.sessionRepo.heartbeat = async (...args) => {
      if (args[2] && !stalled) {
        stalled = true;
        world.setupLeases.clear();
        const successor = await world.agentSessionService.claimEventStreamSetup(
          pending.id,
          pending.startedAt,
        );
        successorId = world.session().eventStreamId;
        await successor.release();
      }
      return heartbeat(...args);
    };
    await assert.rejects(
      world.agentSessionService.claimEventStreamSetup(
        pending.id,
        pending.startedAt,
      ),
      ConflictException,
    );
    assert.ok(successorId);
    assert.equal(world.session().eventStreamId, successorId);
  });

  it("compensates a disconnected activation after an ordinary heartbeat and an expired vacant setup lease", async () => {
    const world = createWorld();
    const pending = await start(world);
    const ownership = await world.agentSessionService.claimEventStreamSetup(
      pending.id,
      pending.startedAt,
    );
    let attached = true;
    const transition = world.sessionRepo.transitionIf;
    world.sessionRepo.transitionIf = async (...args) => {
      const moved = await transition(...args);
      if (moved && args[2] === "ready") {
        attached = false;
        world.setupLeases.clear();
        await world.agentSessionService.heartbeat(
          pending.id,
          pending.startedAt,
        );
      }
      return moved;
    };
    await world.agentSessionService.activateAfterEvents(
      pending.id,
      pending.startedAt,
      () => attached,
      ownership.renew,
      ownership.isSuperseded,
    );
    assert.equal(world.session().status, "offline");
    assert.ok(world.session().endedAt);
    await ownership.release();
  });

  it("compensates a disconnect while reading the committed activation snapshot", async () => {
    const world = createWorld();
    const pending = await start(world);
    let attached = true;
    const find = world.sessionRepo.findById;
    world.sessionRepo.findById = async (...args) => {
      const session = await find(...args);
      if (session?.status === "ready") attached = false;
      return session;
    };
    await world.agentSessionService.activateAfterEvents(
      pending.id,
      pending.startedAt,
      () => attached,
    );
    assert.equal(world.session().status, "offline");
    assert.ok(world.session().endedAt);
  });

  it(
    "defers disconnected reconciliation while the ended call's attempt awaits finalization",
    { timeout: 2_000 },
    async () => {
      const world = createWorld();
      await world.runTick();
      const attempt = [...world.attempts.values()][0];
      attempt.callId = "call-1";
      attempt.status = "answered";
      world.session().status = "offline";
      world.session().endedAt = new Date();
      world.attemptRepo.hasLiveCallForSession = async () => false;
      let passes = 0;
      const end = world.sessionRepo.endAssignmentIfUnchanged;
      world.sessionRepo.endAssignmentIfUnchanged = async (...args) => {
        passes++;
        return end(...args);
      };
      assert.equal(
        await world.agentSessionService.releaseEndedAssignment(
          "session-1",
          world.session().startedAt,
          "lead-1",
        ),
        false,
      );
      assert.equal(passes, 1);
      assert.equal(world.session().currentLeadId, "lead-1");
      attempt.status = "ended";
      world.lead("lead-1").attempts = 3;
      assert.equal(
        await world.agentSessionService.releaseEndedAssignment(
          "session-1",
          world.session().startedAt,
          "lead-1",
        ),
        true,
      );
      assert.equal(world.lead("lead-1").status, "exhausted");
    },
  );

  it("fences a delayed timeout release from a restarted session's replacement lead lock", async () => {
    for (const reserved of [false, true]) {
      const world = createWorld({
        leads: 1,
        dialerMode: reserved ? "preview" : "progressive",
      });
      await world.runTick();
      world.campaign.dialerMode = "progressive";
      if (reserved) world.session().reservedAt = new Date(Date.now() - 100_000);
      else
        [...world.attempts.values()][0].initiatedAt = new Date(
          Date.now() - 100_000,
        );
      const originalLock = world.lead("lead-1").lockedAt!;
      world.session().lastHeartbeat = new Date(Date.now() - 60_000);
      const transition = world.sessionRepo.transitionIf;
      let replaced = false;
      world.sessionRepo.transitionIf = async (...args) => {
        if (replaced || args[1].undialedAttemptId === undefined)
          return transition(...args);
        replaced = true;
        const replacement = await world.agentSessionService.startSession({
          campaignId: "campaign-1",
          userId: "user-1",
          organizationId: "org-1",
        });
        const lead = await world.leadRepo.lockNextLead(
          "campaign-1",
          "session-1",
          3,
        );
        assert.ok(lead);
        world.lead("lead-1").lockedAt = new Date(originalLock.getTime() + 1);
        assert.ok(
          await world.agentSessionService.claimForLead(
            "session-1",
            lead.id,
            replacement.startedAt,
          ),
        );
        return transition(...args);
      };
      world.forceStalledSweep();
      await world.runTick();
      assert.equal(world.session().status, "reserved");
      assert.equal(world.lead("lead-1").lockedBy, "session-1");
      assert.ok(world.lead("lead-1").lockedAt! > originalLock);
    }
  });

  it("keeps a reservation when an undialed attempt appears after the sweep observed none", async () => {
    const world = createWorld({ dialerMode: "preview" });
    await world.runTick();
    world.attempts.clear();
    world.campaign.dialerMode = "progressive";
    world.session().reservedAt = new Date(Date.now() - 100_000);
    const find = world.attemptRepo.findUndialedForSession;
    world.attemptRepo.findUndialedForSession = async (...args) => {
      const observed = await find(...args);
      await world.callAttemptService.createAttempt({
        campaignId: "campaign-1",
        campaignLeadId: "lead-1",
        agentSessionId: "session-1",
        agentUserId: "user-1",
        sessionStartedAt: world.session().startedAt,
        reservedAt: world.session().reservedAt,
        leadLockedAt: world.lead("lead-1").lockedAt,
        attemptNumber: 1,
      });
      return observed;
    };
    world.forceStalledSweep();
    await world.runTick();
    assert.equal(world.session().status, "reserved");
    assert.equal(world.session().currentLeadId, "lead-1");
    assert.equal(world.lead("lead-1").lockedBy, "session-1");
    assert.equal(world.attempts.size, 1);
  });

  it("keeps a restored account's session and stops account-disable retries", async () => {
    const world = createWorld();
    world.user.canCall = false;
    const end = world.sessionRepo.endForAccountDisable;
    let calls = 0;
    world.sessionRepo.endForAccountDisable = async (...args) => {
      calls++;
      world.user.canCall = true;
      return end(...args);
    };
    assert.equal(await world.agentSessionService.disableForUser("user-1"), 0);
    assert.equal(calls, 1);
    assert.equal(world.session().status, "ready");
    assert.equal(
      world
        .of("session.state")
        .filter((e) => e.data.reason === "account_disabled").length,
      0,
    );
  });

  it("rechecks explicit-stop live legs even when an unconfirmed dispatch was observed", async () => {
    const world = createWorld();
    await world.runTick();
    const attempt = [...world.attempts.values()][0];
    const end = world.sessionRepo.endIfUnchanged;
    const preservation: boolean[] = [];
    world.sessionRepo.endIfUnchanged = async (...args) => {
      preservation.push(args[1] === true);
      attempt.callId = "call-1";
      return end(...args);
    };
    await assert.rejects(
      world.agentSessionService.endSession("session-1"),
      ConflictException,
    );
    assert.equal(preservation[0], true);
    assert.equal(world.session().status, "dialing");
    assert.equal(world.session().currentLeadId, "lead-1");
    assert.equal(world.lead("lead-1").lockedBy, "session-1");
    assert.equal(world.attempts.get(attempt.id)!.callId, "call-1");
  });

  it("does not time out a newer dialing reservation for the same lead", async () => {
    const world = createWorld();
    await world.runTick();
    const attempt = [...world.attempts.values()][0];
    attempt.initiatedAt = new Date(Date.now() - 100_000);
    const originalReservedAt = world.session().reservedAt!.getTime();
    const find = world.attemptRepo.findUndialedForSession;
    world.attemptRepo.findUndialedForSession = async (...args) => {
      world.session().reservedAt = new Date(
        world.session().reservedAt!.getTime() + 1,
      );
      return find(...args);
    };
    world.forceStalledSweep();
    await world.runTick();
    assert.ok(world.session().reservedAt!.getTime() > originalReservedAt);
    assert.equal(world.session().status, "dialing");
    assert.equal(world.lead("lead-1").lockedBy, "session-1");
    assert.equal(world.attempts.size, 1);
  });

  it("rechecks the live event relay before activating a pending session", async () => {
    const world = createWorld();
    const pending = await start(world);
    world.sseBridge.isRelayReady = async () => false;
    await assert.rejects(
      world.agentSessionService.activateAfterEvents(
        pending.id,
        pending.startedAt,
      ),
      /relay is unavailable/,
    );
    assert.equal(world.session().status, "offline");
    assert.equal(world.session().endedAt, null);
    await world.runTick();
    assert.equal(world.of("call.initiate").length, 0);
    assert.equal(world.session().currentLeadId, null);
  });

  it("fences delayed stops, heartbeats and poller claims from the previous incarnation", async () => {
    const world = createWorld();
    const old = await start(world);
    await world.agentSessionService.endSession(old.id, old.startedAt);
    const next = await start(world);
    await world.agentSessionService.activateAfterEvents(
      next.id,
      next.startedAt,
    );
    await world.agentSessionService.endSession(old.id, old.startedAt);
    await assert.rejects(
      world.agentSessionService.heartbeat(old.id, old.startedAt),
      /replaced/,
    );
    await assert.rejects(
      world.agentSessionService.pause(old.id, old.startedAt),
      /replaced/,
    );
    assert.equal(
      await world.agentSessionService.claimForLead(
        old.id,
        "lead-1",
        old.startedAt,
      ),
      false,
    );
    await world.runTick();
    assert.equal(world.of("call.initiate").length, 1);
    assert.equal(world.session().status, "dialing");
  });

  it("does not let a stale-session sweep terminate a newly heartbeating session", async () => {
    const world = createWorld();
    world.session().lastHeartbeat = new Date(Date.now() - 60_000);
    const stale = { ...world.session() };
    world.sessionRepo.findStale = async () => [stale];
    await world.agentSessionService.heartbeat(stale.id, stale.startedAt);
    assert.equal(await world.agentSessionService.cleanupStaleSessions(), 0);
    assert.equal(world.session().status, "ready");
  });

  it("retains an uncertain sent dial until reconciliation, including legacy missing currentLeadId", async () => {
    const world = createWorld();
    await world.runTick();
    const pending = [...world.attempts.values()][0];
    world.session().currentLeadId = null;
    await world.agentSessionService.endSession("session-1");
    assert.equal(world.lead("lead-1").lockedBy, "session-1");
    await assert.rejects(start(world), /on a call/);
    pending.initiatedAt = new Date(Date.now() - 100_000);
    const next = await start(world);
    assert.equal(world.attempts.size, 0);
    assert.equal(world.lead("lead-1").lockedBy, null);
    await world.agentSessionService.activateAfterEvents(
      next.id,
      next.startedAt,
    );
    await world.runTick();
    assert.equal(world.of("call.initiate").length, 2);
  });

  it("releases a reserved lead on stop and honors changed settings when restarted", async () => {
    const world = createWorld({ dialerMode: "preview" });
    world.rotation.enabled = false;
    await world.runTick();
    await world.agentSessionService.endSession("session-1");
    assert.equal(world.lead("lead-1").lockedBy, null);
    assert.equal(world.attempts.size, 0);
    world.campaign.dialerMode = "progressive";
    world.campaign.numberPurchasedId = "new-number";
    const next = await start(world);
    await world.agentSessionService.activateAfterEvents(
      next.id,
      next.startedAt,
    );
    await world.runTick();
    assert.equal(world.of("call.initiate").length, 1);
    assert.equal(
      world.of("call.initiate")[0].data.callerIdNumber,
      "+14155559998",
    );
  });

  it("recovers a progressive worker interrupted after reservation, with or without an attempt", async () => {
    for (const withAttempt of [false, true]) {
      const world = createWorld({ dialerMode: "preview" });
      await world.runTick();
      if (!withAttempt) world.attempts.clear();
      world.campaign.dialerMode = "progressive";
      world.session().reservedAt = new Date(Date.now() - 100_000);
      world.forceStalledSweep();
      await world.runTick();
      assert.equal(world.session().status, "paused");
      assert.equal(world.lead("lead-1").lockedBy, null);
      assert.equal(world.attempts.size, 0);
      await world.agentSessionService.resume("session-1");
      await world.agentSessionService.resume("session-1");
      await world.runTick();
      assert.equal(world.of("call.initiate").length, 1);
    }
  });

  it("does not recover a newer reservation for the same lead selected by an older sweep", async () => {
    const world = createWorld({ dialerMode: "preview" });
    await world.runTick();
    world.campaign.dialerMode = "progressive";
    world.session().reservedAt = new Date(Date.now() - 100_000);
    const find = world.attemptRepo.findUndialedForSession;
    world.attemptRepo.findUndialedForSession = async (...args) => {
      world.session().reservedAt = new Date();
      return find(...args);
    };
    world.forceStalledSweep();
    await world.runTick();
    assert.equal(world.session().status, "reserved");
    assert.equal(world.lead("lead-1").lockedBy, "session-1");
    assert.equal(world.attempts.size, 1);
  });

  it("ends pending and active disabled sessions despite heartbeat-only changes", async () => {
    for (const pending of [true, false]) {
      const world = createWorld();
      if (pending) await start(world);
      world.user.canCall = false;
      const end = world.sessionRepo.endForAccountDisable;
      world.sessionRepo.endForAccountDisable = async (...args) => {
        world.session().lastHeartbeat = new Date(
          world.session().lastHeartbeat.getTime() + 1,
        );
        return end(...args);
      };
      assert.equal(await world.agentSessionService.disableForUser("user-1"), 1);
      assert.equal(world.session().status, "offline");
      assert.ok(world.session().endedAt);
      await assert.rejects(
        world.agentSessionService.activateAfterEvents(
          "session-1",
          world.session().startedAt,
        ),
      );
      assert.equal(world.session().status, "offline");
    }
  });

  it("reloads a changed assignment and recomputes preservation during account disable", async () => {
    const world = createWorld({ dialerMode: "preview" });
    await world.runTick();
    const attempt = [...world.attempts.values()][0];
    world.user.canCall = false;
    const end = world.sessionRepo.endForAccountDisable;
    const decisions: boolean[] = [];
    world.sessionRepo.endForAccountDisable = async (previous, preserve) => {
      decisions.push(preserve);
      if (decisions.length === 1) {
        Object.assign(world.session(), {
          status: "dialing",
          currentLeadId: "lead-2",
          reservedAt: new Date(),
        });
        Object.assign(attempt, {
          campaignLeadId: "lead-2",
          status: "dialing",
          initiatedAt: new Date(),
        });
        Object.assign(world.lead("lead-2"), {
          status: "locked",
          lockedBy: "session-1",
        });
      }
      return end(previous, preserve);
    };
    await world.agentSessionService.disableForUser("user-1");
    assert.deepEqual(decisions, [false, true]);
    assert.equal(world.session().status, "offline");
    assert.equal(world.session().currentLeadId, "lead-2");
    assert.equal(world.lead("lead-2").lockedBy, "session-1");
  });

  it("keeps a refused old attempt from pausing a replacement even if dispatch time changed", async () => {
    const world = createWorld();
    await world.runTick();
    const old = { ...[...world.attempts.values()][0] };
    const claimedAt = old.sessionStartedAt;
    world.session().lastHeartbeat = new Date(Date.now() - 60_000);
    world.attempts.get(old.id)!.initiatedAt = new Date(Date.now() - 100_000);
    const next = await start(world);
    await world.agentSessionService.activateAfterEvents(
      next.id,
      next.startedAt,
    );
    await world.runTick();
    world.attemptRepo.findById = async () => ({
      ...old,
      initiatedAt: new Date(Date.now() + 100_000),
    });
    await world.callAttemptService.handleDialRefused(old.id, "user-1", {
      reason: "CALLING_DISABLED",
      message: "refused",
    });
    assert.equal(claimedAt!.getTime() < next.startedAt.getTime(), true);
    assert.equal(world.session().status, "dialing");
    assert.equal(world.lead("lead-1").lockedBy, "session-1");
  });

  it("throttles closed-hours lookups while refreshing waiting reasons for reconnects", async (t) => {
    const world = createWorld({ leads: 0 });
    let now = Date.now();
    t.mock.method(Date, "now", () => now);
    world.complianceService.isWithinCallingWindow = () => false;
    const find = t.mock.method(world.sessionRepo, "findReadyByCampaign");
    await world.runTick();
    await world.runTick();
    assert.equal(find.mock.callCount(), 1);
    assert.equal(world.of("session.waiting").length, 1);
    const next = await start(world);
    await world.agentSessionService.activateAfterEvents(
      next.id,
      next.startedAt,
    );
    now += 5_001;
    await world.runTick();
    assert.equal(find.mock.callCount(), 2);
    assert.equal(
      world.of("session.waiting").length,
      2,
      "a new incarnation receives its waiting reason",
    );
    now += 5_001;
    await world.runTick();
    assert.equal(
      world.of("session.waiting").length,
      2,
      "unchanged reasons remain suppressed",
    );
    now += 15_001;
    await world.runTick();
    assert.equal(
      world.of("session.waiting").length,
      3,
      "reconnecting streams receive a periodic refresh",
    );
  });

  it("preserves healthy preview reservations and reports when no eligible leads exist", async () => {
    const preview = createWorld({ dialerMode: "preview" });
    await preview.runTick();
    preview.session().reservedAt = new Date(Date.now() - 100_000);
    preview.forceStalledSweep();
    await preview.runTick();
    assert.equal(preview.session().status, "reserved");
    assert.equal(preview.lead("lead-1").lockedBy, "session-1");

    const empty = createWorld({ leads: 0 });
    const next = await start(empty);
    await empty.agentSessionService.activateAfterEvents(
      next.id,
      next.startedAt,
    );
    await empty.runTick();
    assert.equal(empty.of("call.initiate").length, 0);
    assert.equal(
      empty.of("session.waiting")[0].data.reason,
      "no_eligible_leads",
    );
  });

  it("does not dispatch a lead between starting and attaching the event stream", async () => {
    const world = createWorld();
    world.session().status = "offline";
    await world.agentSessionService.startSession({
      campaignId: "campaign-1",
      userId: "user-1",
      organizationId: "org-1",
      waitForEvents: true,
    } as Parameters<AgentSessionService["startSession"]>[0]);

    // The start HTTP response, ticket request and SSE connection can take any
    // amount of time. A tick in that interval must not consume the only copy
    // of lead.assigned/call.initiate before the browser can receive it.
    await world.runTick();
    assert.equal(world.of("call.initiate").length, 0);
    assert.equal(world.session().currentLeadId, null);
    assert.equal(world.lead("lead-1").status, "queued");
  });

  it("allows only one concurrent start to replace a session", async () => {
    const world = createWorld();
    const results = await Promise.allSettled(
      Array.from({ length: 3 }, () =>
        world.agentSessionService.startSession({
          campaignId: "campaign-1",
          userId: "user-1",
          organizationId: "org-1",
        }),
      ),
    );
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  });

  it("takes over a session left open in another tab, handing its lead back", async () => {
    const world = createWorld({ dialerMode: "preview" });
    await world.runTick();
    assert.equal(world.session().status, "reserved");
    world.events.length = 0;
    const oldStartedAt = world.session().startedAt.toISOString();

    await world.agentSessionService.startSession({
      campaignId: "campaign-1",
      userId: "user-1",
      organizationId: "org-1",
    });

    assert.equal(world.session().status, "ready");
    assert.equal(world.session().currentLeadId, null);
    assert.equal(world.attempts.size, 0);
    assert.equal(world.lead("lead-1").status, "queued");
    const [offline] = world.of("session.state");
    assert.equal(offline.data.status, "offline");
    assert.equal(offline.data.reason, "taken_over");
    assert.equal(offline.data.sessionStartedAt, oldStartedAt);
  });

  it("refuses to take over a session that is on a call in another tab", async () => {
    const world = createWorld();
    await world.runTick();
    assert.equal(world.session().status, "dialing");

    await assert.rejects(
      world.agentSessionService.startSession({
        campaignId: "campaign-1",
        userId: "user-1",
        organizationId: "org-1",
      }),
      /on a call in another tab/,
    );
    assert.equal(world.session().status, "dialing");
  });
});
