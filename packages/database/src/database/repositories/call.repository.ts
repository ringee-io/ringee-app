import { isDeepStrictEqual } from "node:util";
import { Injectable, Logger } from "@nestjs/common";
import {
  Prisma,
  AiVoiceAgentAnsweredBy,
  Call,
  CallStatus,
  CallOutcome,
  InboundDestinationType,
  MeetingStatus,
} from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { OwnershipContext, buildOwnershipFilter } from "@ringee/platform";
import {
  callAgentWhere,
  callLineWhere,
  contactInListWhere,
  contactSearchWhere,
  inboundCallWhere,
  listsHoldingContacts,
  outboundCallWhere,
  phoneDigitsOf,
  visibleListWhere,
  type HistoryAgentFilter,
} from "./history-filters";
import {
  acceptHumanOutcome,
  type HumanOutcomeAssignment,
} from "./pending-action-follow-up.persistence";
import { TRANSCRIPT_SEGMENT_ORDER } from "./call.transcription.repository";
import {
  assertCampaignAttemptAssignment,
  type CampaignAttemptAssignment,
} from "./call-attempt.repository";
import {
  VOICEMAIL_DROP_STATE_PREFIX,
  answeredCallWhere,
} from "./answered-call.sql";

/**
 * The relations the call-detail screen reads.
 *
 * Every relation is an explicit `select`, never `include: true`. A `Call` row
 * hangs off `User`, and that model carries `privateMetadata`, `customerId`,
 * `clientIp` and `userAgent` — none of which belong in a screen payload. The
 * rule here is that a field is listed because the detail screen renders it.
 *
 * Transcript segments are ordered by their offset into the call rather than by
 * insertion: a provider redelivers them out of order, and a transcript read
 * back in arrival order is unreadable.
 */
/** A call whose own leg or one of whose inbound ring legs has this session. */
function callSessionMatch(callSessionId: string): Prisma.CallWhereInput {
  return {
    OR: [
      { callSessionId },
      {
        ringAttempts: {
          some: {
            OR: [
              { providerCallSessionId: callSessionId },
              { recipientCallSessionId: callSessionId },
            ],
          },
        },
      },
    ],
  };
}

/** A JSON column read as an object; anything else (null, an array) as `{}`. */
function asJsonObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * The agent a call list names. Never the whole `User` row: it carries the
 * personal encryption key and private account metadata.
 */
const CALL_USER_SELECT = {
  select: { id: true, firstName: true, lastName: true, imageUrl: true },
} satisfies Prisma.UserDefaultArgs;

/** A meeting as the Activities detail names it. */
const HISTORY_MEETING_SELECT = {
  id: true,
  title: true,
  scheduledAt: true,
  duration: true,
  status: true,
} satisfies Prisma.MeetingSelect;

/** How many companies the Activities company filter offers at most. */
const HISTORY_OPTION_LIMIT = 500;

export type { HistoryAgentFilter } from "./history-filters";

/**
 * What a workspace's call history is narrowed to — the history screens, the
 * Activities screen and the MCP day summary all read calls through it.
 */
export interface CallHistoryFilters {
  status?: CallStatus[];
  outcome?: CallOutcome[];
  contactId?: string;
  dateFrom?: string;
  dateTo?: string;
  /** Only calls dialed as part of this campaign (via CallAttempt). */
  campaignId?: string;
  excludeCampaignCalls?: boolean;
  /** Narrow org-wide results to a single member (admin filter / member self). */
  userId?: string;
  /** A name, a company or a phone number, typed with or without signs. */
  search?: string;
  direction?: "inbound" | "outbound";
  /** One of the workspace's numbers: the line the call went through. */
  line?: string;
  /** Calls to the contacts of one list the viewer may see (LIST-001). */
  listId?: string;
  /** Calls to the contacts of one company, as stored. */
  company?: string;
  /** One call by id: a link into the history from another screen. */
  callId?: string;
  /**
   * Who handled the call: one AI voice agent (including the calls it took
   * over), any agent, or only people (CALL-016).
   */
  aiAgent?: HistoryAgentFilter;
  /**
   * Set when the viewer is an organization member: the lists and callbacks
   * shown with a call are narrowed to theirs (LIST-001).
   */
  viewerMemberId?: string;
}

/** The counts above the Activities list (`summarizeHistory`). */
export interface CallHistorySummary {
  tabs: { all: number; outbound: number; inbound: number };
  total: number;
  connected: number;
  talkSeconds: number;
  meetingsBooked: number;
}

/** The values the Activities filters offer (`historyFilterOptions`). */
export interface CallHistoryFilterOptions {
  users: { id: string; name: string }[];
  /** The AI voice agents that placed, answered or took over these calls. */
  agents: { id: string; name: string }[];
  lines: string[];
  campaigns: { id: string; name: string }[];
  lists: { id: string; name: string }[];
  companies: string[];
  outcomes: CallOutcome[];
}

/**
 * The calls of a workspace that a history query asks for. Each condition is
 * its own member of `AND`, so a search, a direction and a line — all of them
 * `OR`s — never overwrite one another.
 */
export function callHistoryWhere(
  ctx: OwnershipContext,
  filters: CallHistoryFilters = {},
): Prisma.CallWhereInput {
  const and: Prisma.CallWhereInput[] = [];

  const term = filters.search?.trim();
  if (term) {
    const digits = phoneDigitsOf(term);
    and.push({
      OR: [
        { contact: { OR: contactSearchWhere(term) } },
        ...(digits
          ? [
              { fromNumber: { contains: digits } },
              { toNumber: { contains: digits } },
            ]
          : []),
      ],
    });
  }
  if (filters.direction === "inbound") and.push(inboundCallWhere);
  if (filters.direction === "outbound") and.push(outboundCallWhere);
  if (filters.line) and.push(callLineWhere(filters.line));
  if (filters.listId) {
    and.push({
      contact: contactInListWhere(ctx, filters.listId, filters.viewerMemberId),
    });
  }
  if (filters.company) and.push({ contact: { company: filters.company } });
  if (filters.campaignId) {
    and.push({ callAttempts: { some: { campaignId: filters.campaignId } } });
  }
  if (filters.excludeCampaignCalls) and.push({ callAttempts: { none: {} } });
  if (filters.aiAgent) and.push(callAgentWhere(filters.aiAgent));

  return {
    ...buildOwnershipFilter(ctx),
    ...(filters.callId ? { id: filters.callId } : {}),
    ...(filters.userId ? { userId: filters.userId } : {}),
    ...(filters.status ? { status: { in: filters.status } } : {}),
    ...(filters.outcome ? { outcome: { in: filters.outcome } } : {}),
    ...(filters.contactId ? { contactId: filters.contactId } : {}),
    ...(filters.dateFrom || filters.dateTo
      ? {
          createdAt: {
            ...(filters.dateFrom ? { gte: new Date(filters.dateFrom) } : {}),
            ...(filters.dateTo ? { lte: new Date(filters.dateTo) } : {}),
          },
        }
      : {}),
    ...(and.length ? { AND: and } : {}),
  };
}

export const CALL_DETAIL_INCLUDE = {
  automationActions: {
    select: {
      id: true,
      kind: true,
      agentId: true,
      meetingId: true,
      scheduleVersion: true,
      scheduledAt: true,
      previousScheduledAt: true,
      createdAt: true,
      evidence: true,
    },
    orderBy: { createdAt: "asc" },
  },
  contact: {
    select: {
      id: true,
      name: true,
      fullName: true,
      phoneNumber: true,
      email: true,
      company: true,
      jobTitle: true,
    },
  },
  user: CALL_USER_SELECT,
  callerId: { select: { id: true, phoneNumber: true, isoCountry: true } },
  sipDevice: { select: { id: true, label: true, publicRef: true } },
  recordings: {
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      url: true,
      format: true,
      status: true,
      durationSec: true,
      createdAt: true,
    },
  },
  meetings: {
    orderBy: { scheduledAt: "desc" },
    select: {
      id: true,
      title: true,
      scheduledAt: true,
      duration: true,
      location: true,
      status: true,
    },
  },
  callbacks: {
    orderBy: { scheduledAt: "desc" },
    select: { id: true, scheduledAt: true, note: true, status: true },
  },
  callAttempts: {
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      attemptNumber: true,
      status: true,
      dispositionCode: true,
      dispositionNote: true,
      campaign: { select: { id: true, name: true, status: true } },
      disposition: {
        select: { id: true, code: true, label: true, color: true },
      },
    },
  },
  aiVoiceAgentCall: {
    select: {
      id: true,
      status: true,
      outcome: true,
      summary: true,
      sentiment: true,
      extractedData: true,
      variables: true,
      metadata: true,
      aiCostUsd: true,
      aiChargedCredits: true,
      // Answering-machine detection: what was asked for, what it found, and
      // what it was charged (AGENT-026, BILL-023).
      amdMode: true,
      answeredBy: true,
      amdChargedCredits: true,
      lastError: true,
      createdAt: true,
      agent: {
        select: {
          id: true,
          name: true,
          type: true,
          status: true,
          voiceLabel: true,
          voiceLanguage: true,
          companyName: true,
        },
      },
      meeting: {
        select: {
          id: true,
          title: true,
          scheduledAt: true,
          duration: true,
          location: true,
          status: true,
        },
      },
    },
  },
} satisfies Prisma.CallInclude;

/** A call with every relation the detail screen needs. */
export type CallDetail = Prisma.CallGetPayload<{
  include: typeof CALL_DETAIL_INCLUDE;
}>;

/**
 * The call detail an outbound Custom Integration event carries: the detail
 * screen's relations, plus what the screen loads on its own — the transcripts
 * with their segments, and the shareable recording. `Recording.url` points at
 * the encrypted archive, so the public copy is the only one an event can send.
 */
export const CALL_EVENT_DETAIL_INCLUDE = {
  ...CALL_DETAIL_INCLUDE,
  meetings: {
    ...CALL_DETAIL_INCLUDE.meetings,
    select: { ...CALL_DETAIL_INCLUDE.meetings.select, notes: true },
  },
  publicRecordings: {
    orderBy: { createdAt: "desc" },
    take: 1,
    select: { url: true, createdAt: true },
  },
  callTranscriptions: {
    orderBy: { createdAt: "asc" },
    select: {
      source: true,
      status: true,
      text: true,
      language: true,
      confidence: true,
      completedAt: true,
      segments: {
        orderBy: TRANSCRIPT_SEGMENT_ORDER,
        select: {
          text: true,
          speaker: true,
          track: true,
          startMs: true,
          endMs: true,
        },
      },
    },
  },
} satisfies Prisma.CallInclude;

export type CallEventDetail = Prisma.CallGetPayload<{
  include: typeof CALL_EVENT_DETAIL_INCLUDE;
}>;

/**
 * What a shared call's page can show, and what decides it (CALL-017): the
 * names, the outcome and its next step, whether a recording and a finished
 * transcript exist. The share service builds the public page from this and
 * only from the fields its link allows; nothing here leaves the server as is.
 */
export const CALL_SHARE_INCLUDE = {
  contact: {
    select: {
      name: true,
      fullName: true,
      firstName: true,
      lastName: true,
      company: true,
    },
  },
  user: { select: { firstName: true, lastName: true, blockedAt: true } },
  organization: { select: { name: true } },
  aiVoiceAgentCall: { select: { agent: { select: { name: true } } } },
  meetings: {
    orderBy: { scheduledAt: "desc" },
    select: { title: true, scheduledAt: true, status: true },
  },
  callbacks: {
    orderBy: { scheduledAt: "desc" },
    select: { scheduledAt: true, status: true },
  },
  recordings: {
    orderBy: { createdAt: "asc" },
    select: { status: true, url: true, durationSec: true },
  },
  publicRecordings: {
    orderBy: { createdAt: "desc" },
    take: 1,
    select: { url: true },
  },
  callTranscriptions: {
    orderBy: { createdAt: "asc" },
    select: {
      source: true,
      status: true,
      provider: true,
      language: true,
      startedAt: true,
      segments: {
        orderBy: TRANSCRIPT_SEGMENT_ORDER,
        select: {
          text: true,
          speaker: true,
          track: true,
          startMs: true,
        },
      },
    },
  },
} satisfies Prisma.CallInclude;

export type CallShareDetail = Prisma.CallGetPayload<{
  include: typeof CALL_SHARE_INCLUDE;
}>;

/** How long a `pending` call row still reads as a call about to start. */
const PENDING_CALL_LIVE_MS = 10 * 60_000;

/** The disposition a person picked, as a call records it (DISP-005). */
/** One line of a contact's call history (`recentWithContact`). */
export type RecentContactCall = Pick<
  Call,
  | "id"
  | "createdAt"
  | "direction"
  | "status"
  | "outcome"
  | "outcomeNote"
  | "durationSeconds"
>;

export interface RecordedDisposition {
  id: string;
  /** Snapshot: history keeps it after the disposition is renamed or deleted. */
  name: string;
}

@Injectable()
export class CallRepository {
  private readonly logger = new Logger(CallRepository.name);

  constructor(private readonly prisma: PrismaService) {}

  async createCall(
    ctx: OwnershipContext,
    data: Omit<Prisma.CallCreateInput, "user" | "organization">,
  ): Promise<Call> {
    return this.prisma.call.create({
      data: {
        ...data,
        user: { connect: { id: ctx.userId } },
        organization: ctx.organizationId
          ? { connect: { id: ctx.organizationId } }
          : undefined,
      },
    });
  }

  async findById(id: string): Promise<Call | null> {
    return this.prisma.call.findUnique({ where: { id } });
  }

  /**
   * {@link findById}, but only when the call belongs to the workspace — and,
   * with `filterUserId`, to that member, the scoping `findDetailForOwner` uses.
   */
  async findByIdForOwner(
    ctx: OwnershipContext,
    id: string,
    options: { filterUserId?: string } = {},
  ): Promise<Call | null> {
    return this.prisma.call.findFirst({
      where: {
        id,
        ...buildOwnershipFilter(ctx),
        ...(options.filterUserId ? { userId: options.filterUserId } : {}),
      },
    });
  }

  /**
   * Binds a pre-created row to its provider leg. Atomic: of two deliveries or
   * two legs racing for the same row, exactly one binds it.
   */
  async claimPendingCall(
    id: string,
    data: {
      callControlId: string;
      callSessionId: string | null;
      callLegId: string | null;
      connectionId: string | null;
      startedAt: Date | null;
    },
  ): Promise<boolean> {
    const result = await this.prisma.call.updateMany({
      where: { id, status: CallStatus.pending, callControlId: null },
      data: { ...data, status: CallStatus.ringing },
    });
    return result.count === 1;
  }

  /**
   * Creates an inbound call once per provider leg: a redelivered
   * `call.initiated` gets the row the first delivery created.
   */
  async createInboundOnce(
    ctx: OwnershipContext,
    data: Omit<Prisma.CallCreateInput, "user" | "organization">,
  ) {
    try {
      return { call: await this.createCall(ctx, data), created: true };
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== "P2002" ||
        !Array.isArray(error.meta?.target) ||
        !error.meta.target.includes("callControlId") ||
        !data.callControlId
      )
        throw error;
      const call = await this.findByControlId(data.callControlId);
      if (!call) throw error;
      return { call, created: false };
    }
  }

  /**
   * First answer wins: marks a live call answered only if nothing did yet, and
   * returns it when this call did. Null when it was already answered or ended.
   * `answeredByUserId` names the member the answer belongs to when the call
   * was offered to more than one (a ring group, a desk phone's owner).
   */
  async markAnsweredOnce(
    callControlId: string,
    answeredByUserId?: string | null,
  ): Promise<Call | null> {
    const { count } = await this.prisma.call.updateMany({
      where: { callControlId, answeredAt: null, endedAt: null },
      data: {
        status: CallStatus.answered,
        answeredAt: new Date(),
        ...(answeredByUserId ? { answeredByUserId } : {}),
      },
    });
    return count === 1 ? this.findByControlId(callControlId) : null;
  }

  /**
   * Elects the one endpoint that owns an inbound call, before it is answered.
   * Atomic: of several members clicking answer in the same instant, exactly
   * one `updateMany` matches an unclaimed, live row — so exactly one wins and
   * the rest are told the call was taken. Re-claiming by the winner is a win,
   * so a retried request is not read as a loss.
   */
  async claimInboundAnswer(
    callControlId: string,
    userId: string,
  ): Promise<{ won: boolean; call: Call | null }> {
    const { count } = await this.prisma.call.updateMany({
      // `answeredAt` matters as much as the winner's id: a call the provider
      // reported answered with no member behind it — a desk phone — still
      // has `answeredByUserId` null, and must not be claimable afterwards.
      where: {
        callControlId,
        answeredByUserId: null,
        OR: [{ answeredAt: null }, { inboundTransferState: "ringing" }],
        endedAt: null,
      },
      data: { answeredByUserId: userId },
    });
    const call = await this.findByControlId(callControlId);
    return { won: count === 1 || call?.answeredByUserId === userId, call };
  }

  /**
   * Hands an answered organization inbound call to the member who took it, so
   * it is in their history. Guarded so it can only follow a recorded answer:
   * the row must already be answered, by exactly this member, in an
   * organization. Idempotent.
   */
  async assignInboundToAnswerer(id: string, userId: string): Promise<boolean> {
    const { count } = await this.prisma.call.updateMany({
      where: {
        id,
        direction: "inbound",
        organizationId: { not: null },
        answeredAt: { not: null },
        answeredByUserId: userId,
        NOT: { userId },
      },
      data: { userId },
    });
    return count === 1;
  }

  async beginInboundTransfer(
    ctx: OwnershipContext,
    id: string,
    destination: { type: InboundDestinationType; id: string },
  ) {
    await this.prisma.call.updateMany({
      where: {
        id,
        ...buildOwnershipFilter(ctx),
        direction: "inbound",
        endedAt: null,
        inboundTransferState: null,
      },
      data: {
        inboundTransferDestinationType: destination.type,
        inboundTransferDestinationId: destination.id,
        ...(destination.type === "ring_group"
          ? { ringGroupId: destination.id }
          : {}),
        inboundTransferState: "preparing",
        inboundTransferRequestedAt: new Date(),
      },
    });
    return this.prisma.call.findFirst({
      where: { id, ...buildOwnershipFilter(ctx) },
    });
  }

  /**
   * `transitioned` is true only for the one request that moved the handoff
   * from preparing to ringing — the request that may ring its destination.
   */
  async markTransferRinging(callControlId: string) {
    const { count } = await this.prisma.call.updateMany({
      where: {
        callControlId,
        endedAt: null,
        inboundTransferState: "preparing",
      },
      data: { inboundTransferState: "ringing" },
    });
    return {
      call: await this.findByControlId(callControlId),
      transitioned: count > 0,
    };
  }

  /**
   * Hands a transfer that could ring nobody back to the AI conversation. Only
   * a handoff still in flight with no winner is reset, so a connected or
   * failed transfer is never reopened.
   */
  async resetInboundTransfer(id: string): Promise<boolean> {
    const { count } = await this.prisma.call.updateMany({
      where: {
        id,
        endedAt: null,
        answeredByRingAttemptId: null,
        inboundTransferState: { in: ["preparing", "ringing"] },
      },
      data: {
        inboundTransferState: null,
        inboundTransferDestinationType: null,
        inboundTransferDestinationId: null,
        inboundTransferRequestedAt: null,
        ringGroupId: null,
      },
    });
    return count === 1;
  }

  /** Bounded watchdog candidates; lifecycle completion still belongs to CallService. */
  findStalledInboundTransfers(before: Date, limit: number) {
    return this.prisma.call.findMany({
      where: {
        direction: "inbound",
        endedAt: null,
        callControlId: { not: null },
        inboundTransferState: { in: ["preparing", "ringing", "failed"] },
        inboundTransferRequestedAt: { lt: before },
      },
      orderBy: { inboundTransferRequestedAt: "asc" },
      take: limit,
    });
  }

  async failStalledInboundTransfer(id: string, before: Date) {
    const { count } = await this.prisma.call.updateMany({
      where: {
        id,
        direction: "inbound",
        endedAt: null,
        inboundTransferState: { in: ["preparing", "ringing", "failed"] },
        inboundTransferRequestedAt: { lt: before },
      },
      data: {
        inboundTransferState: "failed",
        errorMessage: "The transfer timed out.",
      },
    });
    return count === 1;
  }

  async claimInboundEndpoint(
    callId: string,
    attemptId: string,
    userId: string,
  ) {
    await this.prisma.call.updateMany({
      where: {
        id: callId,
        endedAt: null,
        answeredByRingAttemptId: null,
        AND: [
          { OR: [{ answeredByUserId: null }, { answeredByUserId: userId }] },
          {
            OR: [
              { inboundTransferState: null },
              { inboundTransferState: "ringing" },
            ],
          },
        ],
      },
      data: { answeredByRingAttemptId: attemptId, answeredByUserId: userId },
    });
    const call = await this.findById(callId);
    return {
      won:
        !!call &&
        !call.endedAt &&
        call.inboundTransferState !== "failed" &&
        call.answeredByRingAttemptId === attemptId,
      call,
    };
  }

  /** Closes the caller's own external carrier pre-dial that never got a leg. */
  async failPendingExternalCall(
    ctx: OwnershipContext,
    id: string,
    errorMessage: string,
  ) {
    return this.prisma.call.updateMany({
      where: {
        id,
        ...buildOwnershipFilter(ctx),
        userId: ctx.userId,
        status: CallStatus.pending,
        callControlId: null,
        externalSipEndpointId: { not: null },
      },
      data: { status: CallStatus.failed, endedAt: new Date(), errorMessage },
    });
  }

  /** A crashed/closed browser cannot abandon its expired carrier pre-dial. */
  async expirePendingExternalCalls(before: Date): Promise<number> {
    const { count } = await this.prisma.call.updateMany({
      where: {
        status: CallStatus.pending,
        callControlId: null,
        externalSipEndpointId: { not: null },
        createdAt: { lt: before },
      },
      data: {
        status: CallStatus.failed,
        endedAt: new Date(),
        errorMessage: "The call authorization expired before the call started.",
      },
    });
    return count;
  }

  /**
   * Adopt a pre-created call (e.g. an SDK `source="sdk"` row created at
   * authorize time) by attaching the telephony identifiers the Telnyx webhook
   * discovered when the WebRTC leg actually connected. Used instead of a second
   * `createCall` so the SDK's up-front row is the one that lives on.
   */
  async attachTelephony(
    id: string,
    data: {
      callControlId: string;
      /** The provider's own id for the call, when it reports one of its own. */
      providerCallId?: string | null;
      callSessionId?: string | null;
      callLegId?: string | null;
      connectionId?: string | null;
      startedAt?: string | Date | null;
      /**
       * Set for a leg Ringee did not place itself: a provider-originated call
       * reports when it was answered on its own callback, and `completeCall`
       * reads `answeredAt` to decide whether the call ever connected.
       */
      answeredAt?: string | Date | null;
      status?: CallStatus;
      callerIdId?: string | null;
    },
  ): Promise<Call> {
    return this.prisma.call.update({
      where: { id },
      data: {
        callControlId: data.callControlId,
        providerCallId: data.providerCallId ?? undefined,
        callSessionId: data.callSessionId ?? undefined,
        callLegId: data.callLegId ?? undefined,
        connectionId: data.connectionId ?? undefined,
        startedAt: data.startedAt ? new Date(data.startedAt) : undefined,
        answeredAt: data.answeredAt ? new Date(data.answeredAt) : undefined,
        status: data.status ?? undefined,
        callerId: data.callerIdId
          ? { connect: { id: data.callerIdId } }
          : undefined,
        updatedAt: new Date(),
      },
    });
  }

  async findByControlId(callControlId: string): Promise<Call | null> {
    return this.prisma.call.findUnique({ where: { callControlId } });
  }

  async findManyByIds(ids: string[]): Promise<Call[]> {
    if (ids.length === 0) return [];
    return this.prisma.call.findMany({ where: { id: { in: ids } } });
  }

  /**
   * The latest calls with one contact, newest first, and how many there are
   * in all — the history the Call page shows before the next call. `userId`
   * narrows it to one member's calls (`resolveMemberFilter`).
   */
  async recentWithContact(
    ctx: OwnershipContext,
    contactId: string,
    options: { userId?: string; take: number },
  ): Promise<{ total: number; calls: RecentContactCall[] }> {
    const where: Prisma.CallWhereInput = {
      ...buildOwnershipFilter(ctx),
      contactId,
      ...(options.userId ? { userId: options.userId } : {}),
      // A dial refused before a carrier leg existed is not a call that
      // happened.
      callControlId: { not: null },
    };
    const [total, calls] = await Promise.all([
      this.prisma.call.count({ where }),
      this.prisma.call.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: options.take,
        select: {
          id: true,
          createdAt: true,
          direction: true,
          status: true,
          outcome: true,
          outcomeNote: true,
          durationSeconds: true,
        },
      }),
    ]);
    return { total, calls };
  }

  /**
   * The workspace's latest outbound call to each of `toNumbers` since
   * `since`, per user who placed it.
   */
  async latestOutboundTo(
    ctx: OwnershipContext,
    toNumbers: string[],
    since: Date,
  ): Promise<{ toNumber: string; userId: string | null; at: Date }[]> {
    if (toNumbers.length === 0) return [];
    const rows = await this.prisma.call.groupBy({
      by: ["toNumber", "userId"],
      where: {
        ...buildOwnershipFilter(ctx),
        direction: "outbound",
        toNumber: { in: toNumbers },
        // Authorization creates a pending row before a carrier leg exists.
        // A failed preflight must not consume a list entry or a follow-up.
        callControlId: { not: null },
        createdAt: { gte: since },
      },
      _max: { createdAt: true },
    });
    return rows.flatMap((row) =>
      row._max.createdAt
        ? [
            {
              toNumber: row.toNumber,
              userId: row.userId,
              at: row._max.createdAt,
            },
          ]
        : [],
    );
  }

  /**
   * The member of the organization who last placed a call to any of
   * `toNumbers` before `before`. Only current members count: someone who has
   * left is passed over for whoever called before them. Null when none did.
   */
  async latestOutboundCallerTo(
    ctx: OwnershipContext & { organizationId: string },
    toNumbers: string[],
    before: Date,
  ): Promise<string | null> {
    if (toNumbers.length === 0) return null;
    const call = await this.prisma.call.findFirst({
      where: {
        ...buildOwnershipFilter(ctx),
        // Rows written before directions were normalized say `outgoing`.
        direction: { in: ["outbound", "outgoing"] },
        toNumber: { in: toNumbers },
        // An authorization row without a carrier leg is not a placed call.
        callControlId: { not: null },
        createdAt: { lt: before },
        user: {
          organizationMemberships: {
            some: { organizationId: ctx.organizationId },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      select: { userId: true },
    });
    return call?.userId ?? null;
  }

  async findBySessionId(callSessionId: string): Promise<Call[]> {
    return this.prisma.call.findMany({
      where: {
        OR: [
          { callSessionId },
          {
            ringAttempts: {
              some: {
                OR: [
                  { providerCallSessionId: callSessionId },
                  { recipientCallSessionId: callSessionId },
                ],
              },
            },
          },
        ],
      },
    });
  }

  async findOneBySessionId(callSessionId: string): Promise<Call | null> {
    return this.prisma.call.findFirst({
      where: callSessionMatch(callSessionId),
    });
  }

  /**
   * {@link findOneBySessionId} within the workspace. `participantUserId`
   * further limits it to calls that member placed, answered or was rung for —
   * an organization member's view, which still covers an inbound call another
   * member owns but they picked up.
   */
  async findOneBySessionIdForOwner(
    ctx: OwnershipContext,
    callSessionId: string,
    participantUserId?: string,
  ): Promise<Call | null> {
    return this.prisma.call.findFirst({
      where: {
        ...buildOwnershipFilter(ctx),
        AND: [
          callSessionMatch(callSessionId),
          ...(participantUserId
            ? [
                {
                  OR: [
                    { userId: participantUserId },
                    { answeredByUserId: participantUserId },
                    { ringAttempts: { some: { userId: participantUserId } } },
                  ],
                },
              ]
            : []),
        ],
      },
    });
  }

  /**
   * Writes a server-sent voicemail drop's pending row, unless the workspace
   * already has a drop to the number that is not over: still `pending` (its
   * dial may have gone out without an answer saying so) or ringing / playing.
   * Check and write are one step under a lock on the workspace and number, so
   * two sends racing for one number cannot both get a row — and both dial.
   *
   * Only drops younger than `since` stand in the way, so one whose end never
   * arrived cannot block the number for good. Returns the row written, or the
   * drop that is still unfinished.
   */
  async createVoicemailDropUnlessUnfinished(
    ctx: OwnershipContext,
    data: Omit<Prisma.CallCreateInput, "user" | "organization">,
    since: Date,
  ): Promise<
    | { created: Call; unfinished?: undefined }
    | { created?: undefined; unfinished: Pick<Call, "id" | "status"> }
  > {
    const workspace = ctx.organizationId
      ? `org:${ctx.organizationId}`
      : `user:${ctx.userId}`;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`voicemail-drop:${workspace}:${data.toNumber}`}, 0))`;
      const unfinished = await tx.call.findFirst({
        where: {
          ...buildOwnershipFilter(ctx),
          direction: "outbound",
          toNumber: data.toNumber,
          endedAt: null,
          status: {
            in: [
              CallStatus.pending,
              CallStatus.ringing,
              CallStatus.answered,
              CallStatus.recording,
            ],
          },
          clientState: { startsWith: VOICEMAIL_DROP_STATE_PREFIX },
          createdAt: { gte: since },
        },
        select: { id: true, status: true },
        orderBy: { createdAt: "desc" },
      });
      if (unfinished) return { unfinished };
      const created = await tx.call.create({
        data: {
          ...data,
          user: { connect: { id: ctx.userId } },
          organization: ctx.organizationId
            ? { connect: { id: ctx.organizationId } }
            : undefined,
        },
      });
      return { created };
    });
  }

  /**
   * Closes a pre-created row whose dial was refused, or never sent, as
   * `failed` — only while it is still `pending` with no leg bound, so a
   * webhook that bound it in between is never overwritten.
   */
  async failPendingCall(id: string, errorMessage: string): Promise<boolean> {
    const { count } = await this.prisma.call.updateMany({
      where: { id, status: CallStatus.pending, callControlId: null },
      data: { status: CallStatus.failed, endedAt: new Date(), errorMessage },
    });
    return count === 1;
  }

  /**
   * A lead already talking to this workspace, on either side of the call.
   *
   * A `pending` row counts only while it is young: no sweep closes a pre-dial
   * that never got a leg, so an old one would block the number forever.
   */
  async hasActiveWithNumber(
    ctx: OwnershipContext,
    phoneNumber: string,
    excludeId?: string,
  ): Promise<boolean> {
    const pendingSince = new Date(Date.now() - PENDING_CALL_LIVE_MS);
    const count = await this.prisma.call.count({
      where: {
        ...buildOwnershipFilter(ctx),
        ...(excludeId ? { id: { not: excludeId } } : {}),
        endedAt: null,
        AND: [
          {
            OR: [
              {
                status: {
                  in: [
                    CallStatus.ringing,
                    CallStatus.answered,
                    CallStatus.recording,
                  ],
                },
              },
              { status: CallStatus.pending, createdAt: { gte: pendingSince } },
            ],
          },
          {
            OR: [
              { direction: "outbound", toNumber: phoneNumber },
              { direction: "inbound", fromNumber: phoneNumber },
            ],
          },
        ],
      },
    });
    return count > 0;
  }

  async findActiveByOwner(ctx: OwnershipContext): Promise<Call[]> {
    const ownershipFilter = buildOwnershipFilter(ctx);
    return this.prisma.call.findMany({
      where: {
        ...ownershipFilter,
        status: {
          in: [
            CallStatus.pending,
            CallStatus.ringing,
            CallStatus.answered,
            CallStatus.recording,
          ],
        },
      },
    });
  }

  /**
   * Every live call placed BY this user, regardless of workspace. Unlike
   * {@link findActiveByOwner} this deliberately ignores the ownership context:
   * an account-level enforcement action (ban, forced disconnect) must reach the
   * user's personal calls and their calls in any organization alike.
   */
  async findActiveByUserId(userId: string): Promise<Call[]> {
    return this.prisma.call.findMany({
      where: {
        userId,
        endedAt: null,
        status: {
          in: [
            CallStatus.pending,
            CallStatus.ringing,
            CallStatus.answered,
            CallStatus.recording,
          ],
        },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Every call that still claims to be live, across all users, whose row is
   * older than the cutoff for its status. These are candidates for the stale
   * call sweep: a call this old is almost always a `call.hangup` webhook that
   * never arrived, and while the row stands it keeps occupying its owner's
   * single call slot.
   */
  async findStuckActive(params: {
    ringingBefore: Date;
    connectedBefore: Date;
    limit?: number;
  }): Promise<Call[]> {
    return this.prisma.call.findMany({
      where: {
        endedAt: null,
        OR: [
          {
            status: CallStatus.ringing,
            createdAt: { lt: params.ringingBefore },
          },
          {
            status: { in: [CallStatus.answered, CallStatus.recording] },
            createdAt: { lt: params.connectedBefore },
          },
        ],
      },
      orderBy: { createdAt: "asc" },
      take: params.limit ?? 100,
    });
  }

  /**
   * Close a call that was terminated by the platform rather than by a hangup
   * webhook. Kept idempotent: a late `call.hangup` may still arrive and will
   * simply overwrite the timings with the provider's own values.
   */
  async markForciblyEnded(id: string, errorMessage: string): Promise<Call> {
    const call = await this.prisma.call.findUnique({ where: { id } });
    const endedAt = new Date();
    const startedAt = call?.startedAt ?? call?.createdAt ?? endedAt;

    // Same rule as completeCall: an outbound leg that ends without ever firing
    // `call.answered` never connected, so it is a no_answer. Without this a
    // force-closed call would sit outcome-less forever and never surface in
    // dashboards/CRM (answered is measured from `outcome`, not `answeredAt`).
    const neverConnected =
      !!call &&
      !call.answeredAt &&
      !call.outcome &&
      call.direction !== "inbound" &&
      call.direction !== "incoming";

    return this.prisma.call.update({
      where: { id },
      data: {
        status: CallStatus.completed,
        endedAt,
        durationSeconds:
          call?.durationSeconds ??
          Math.max(
            0,
            Math.floor((endedAt.getTime() - startedAt.getTime()) / 1000),
          ),
        errorMessage,
        ...(neverConnected ? { outcome: CallOutcome.no_answer } : {}),
      },
    });
  }

  async updateStatus(callControlId: string, status: CallStatus): Promise<Call> {
    return this.prisma.call.update({
      where: { callControlId },
      data: {
        status,
        answeredAt: status === CallStatus.answered ? new Date() : undefined,
        updatedAt: new Date(),
      },
    });
  }

  /**
   * Close a call from its `call.hangup` webhook. Returns `null` when the row
   * does not exist yet — the provider does not guarantee webhook ordering, so
   * a hangup can genuinely arrive before the call was persisted. The caller is
   * responsible for replaying it (see CallService.parkOrphanCallEvent);
   * swallowing it here would leave the row `ringing` forever.
   */
  async completeCall(
    callControlId: string,
    /**
     * When the leg was placed, if the provider reported it. Null keeps the
     * `startedAt` the row already has: a caller that substitutes "now" for a
     * timestamp the provider never sent turns every call into a zero-second
     * one, and the duration below is computed from exactly these two values.
     */
    startedAt: string | Date | null | undefined,
    endedAt: string | Date | null | undefined,
    hangupCause?: string,
    /**
     * The terminal state already decided by the lifecycle owner. Ordinary
     * hangups complete; an explicit provider failure remains failed.
     */
    terminalStatus:
      | typeof CallStatus.completed
      | typeof CallStatus.failed = CallStatus.completed,
  ): Promise<Call | null> {
    const call = await this.findByControlId(callControlId);

    if (!call) {
      this.logger.warn(
        `call.hangup for unknown call ${callControlId} — nothing to complete`,
      );
      return null;
    }

    // Never trust the provider's timestamps blindly: a missing/malformed
    // start_time used to produce an Invalid Date, which made the update throw
    // and left the call stuck in `ringing` — permanently occupying the user's
    // single call slot.
    const endedAtDate = this.parseDate(endedAt) ?? new Date();
    // An outbound call that ends without ever firing `call.answered` never
    // connected — auto-disposition it as no_answer so it surfaces in
    // dashboards/CRM as unanswered. Never overwrite an agent-set outcome, and
    // leave inbound calls alone (a missed inbound is not a "no contesta").
    const update = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT "id" FROM "Call" WHERE "id" = ${call.id}::uuid FOR UPDATE`;
      const current = await tx.call.findUniqueOrThrow({
        where: { id: call.id },
      });
      const startedAtDate =
        this.parseDate(startedAt) ?? current.startedAt ?? current.createdAt;
      const durationSeconds = Math.max(
        0,
        Math.floor((endedAtDate.getTime() - startedAtDate.getTime()) / 1000),
      );
      const neverConnected =
        !current.answeredAt &&
        !current.outcome &&
        current.direction !== "inbound" &&
        current.direction !== "incoming";
      // Read under the lock: a concurrent outcome save or provider failure
      // committed while waiting must never be overwritten by the earlier snapshot.
      const persistedTerminalStatus =
        current.status === CallStatus.failed
          ? CallStatus.failed
          : terminalStatus;
      return tx.call.update({
        where: { callControlId },
        data: {
          status: persistedTerminalStatus,
          endedAt: endedAtDate,
          startedAt: startedAtDate,
          durationSeconds,
          ...(hangupCause ? { hangupCause } : {}),
          ...(neverConnected ? { outcome: CallOutcome.no_answer } : {}),
        },
      });
    };
    return this.prisma.$transaction(async (tx) => {
      // Outcome saves lock Contact before Call; hangup must use the same order.
      if (call.contactId)
        await tx.$queryRaw`SELECT "id" FROM "Contact" WHERE "id" = ${call.contactId}::uuid FOR UPDATE`;
      const completed = await update(tx);
      if (!call.contactId || (!call.userId && !call.organizationId))
        return completed;
      await tx.contact.updateMany({
        where: {
          id: call.contactId!,
          ...buildOwnershipFilter({
            userId: call.userId ?? "",
            organizationId: call.organizationId,
          }),
          deletedAt: null,
          OR: [{ lastCallAt: null }, { lastCallAt: { lt: call.createdAt } }],
        },
        data: { lastCallAt: call.createdAt },
      });
      return completed;
    });
  }

  /** `null` for a missing/unparseable provider timestamp. */
  private parseDate(value: string | Date | null | undefined): Date | null {
    if (!value) return null;
    const parsed = value instanceof Date ? value : new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  async updateControlState(
    callControlId: string,
    params: {
      clientState?: string;
      lastCommandId?: string;
      lastEventType?: string;
      errorMessage?: string | null;
      inboundTransferState?: string;
      sipDeviceId?: string;
    },
  ): Promise<Call> {
    return this.prisma.call.update({
      where: { callControlId },
      data: {
        ...params,
        updatedAt: new Date(),
      },
    });
  }

  /**
   * Notes a carrier event Ringee does not act on, on the call it belongs to.
   * The carrier sends events in parallel, so one (`call.bridged`) can arrive
   * before the `call.initiated` that creates the row, or belong to a leg Ringee
   * never stored. Neither is an error: false, and the webhook still succeeds
   * instead of a 500 that makes the carrier redeliver it.
   */
  async logEvent(
    callControlId: string,
    eventType: string,
    details?: any,
  ): Promise<boolean> {
    const { count } = await this.prisma.call.updateMany({
      where: { callControlId },
      data: {
        lastEventType: eventType,
        directionMeta:
          details && Object.keys(details).length > 0
            ? { ...details, timestamp: new Date().toISOString() }
            : Prisma.JsonNull,
      },
    });
    return count > 0;
  }

  /**
   * Records an outcome — with the disposition that produced it, when a person
   * picked one — and says whether it changed anything. An unchanged outcome,
   * disposition and note are not written again. Semantic outcome revisions
   * change only with the outcome, note or commitment, independently of other
   * call updates. Source locking makes simultaneous identical saves change
   * the row once; follow-up acceptance shares the same transaction.
   *
   * A disposition always names the outcome it was recorded with (DISP-005): an
   * outcome written without one replaces the call's disposition only when the
   * outcome itself changes. Booking a meeting on a call dispositioned "Demo
   * booked" (meeting_booked) keeps it; logging "not_interested" over it does not.
   */
  async recordOutcome(
    callId: string,
    outcome: CallOutcome,
    outcomeNote?: string,
    disposition?: RecordedDisposition,
    assignment?: HumanOutcomeAssignment,
    stopRequest?: {
      requested: boolean;
      persist: (tx: Prisma.TransactionClient) => Promise<void>;
    },
    campaignAssignment?: CampaignAttemptAssignment,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const seed = await tx.call.findUniqueOrThrow({ where: { id: callId } });
      // Shared contact/source order with automatic dispatch. Source revisions
      // and objective acceptance commit together, including simultaneous saves.
      if (seed.contactId)
        await tx.$queryRaw`SELECT "id" FROM "Contact" WHERE "id" = ${seed.contactId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "Call" WHERE "id" = ${callId}::uuid FOR UPDATE`;
      const current = await tx.call.findUniqueOrThrow({
        where: { id: callId },
      });
      const changedHumanMeaning =
        current.outcome !== outcome ||
        (outcomeNote !== undefined && current.outcomeNote !== outcomeNote) ||
        assignment?.hasNewCommitment;
      let commitment =
        assignment &&
        (changedHumanMeaning || current.outcomeCommitment !== null)
          ? assignment.commitment
          : current.outcome === outcome
            ? current.outcomeCommitment
            : null;
      if (stopRequest) {
        commitment = {
          ...(commitment &&
          typeof commitment === "object" &&
          !Array.isArray(commitment)
            ? commitment
            : {}),
          stopRequested: stopRequest.requested,
        };
      }
      const semanticChange =
        current.outcome !== outcome ||
        (outcomeNote !== undefined && current.outcomeNote !== outcomeNote) ||
        !isDeepStrictEqual(current.outcomeCommitment, commitment);
      const changed =
        semanticChange ||
        Boolean(
          disposition &&
            (current.dispositionId !== disposition.id ||
              current.dispositionName !== disposition.name),
        );
      if (campaignAssignment)
        await assertCampaignAttemptAssignment(tx, {
          ...campaignAssignment,
          // An unchanged accepted save is a replay of the current meaning.
          // A correction must still own the disposition revision it read.
          dispositionedAt: changed
            ? campaignAssignment.dispositionedAt
            : undefined,
        });
      const call = changed
        ? await tx.call.update({
            where: { id: callId },
            data: {
              outcome,
              ...(outcomeNote !== undefined ? { outcomeNote } : {}),
              ...(disposition
                ? {
                    dispositionId: disposition.id,
                    dispositionName: disposition.name,
                  }
                : current.outcome !== outcome
                  ? { dispositionId: null, dispositionName: null }
                  : {}),
              outcomeCommitment:
                commitment === null ? Prisma.DbNull : commitment,
              ...(semanticChange ? { outcomeRevision: { increment: 1 } } : {}),
            },
          })
        : current;
      // Booking writes also correct the human source, even without enrollment
      // input. Close its obsolete objective without claiming AI booking success.
      // In either workspace type: a personal source is looked up by its owner.
      const acceptance =
        assignment ??
        (semanticChange &&
        outcome === "meeting_booked" &&
        call.userId &&
        call.contactId &&
        call.source !== "ai_voice_agent"
          ? {
              organizationId: call.organizationId,
              userId: call.userId,
              actorUserId: call.userId,
              commitment: commitment ?? {},
              hasNewCommitment: false,
              objective: null,
              closeContact: false,
              closeReason: "cancelled" as const,
              scheduledAt: new Date(),
            }
          : undefined);
      const followUp = acceptance
        ? await acceptHumanOutcome(tx, call, semanticChange, acceptance)
        : null;
      await stopRequest?.persist(tx);
      return { call, changed, followUp };
    });
  }

  /**
   * Writes an AI voice agent's outcome onto its call, unless a member took the
   * call over — the disposition is theirs then. Conditional on the row, so an
   * analysis can never overwrite a takeover it raced. Null when nothing was
   * written. A different outcome takes a person's disposition with it, as in
   * `recordOutcome`.
   *
   * The guards are conditions of both writes, as in
   * `AiVoiceAgentCallRepository.updateOutcomeIfChanged`: `protectToolActions`
   * leaves a call a tool recorded a meeting action on, `keepOutcomes` are
   * outcomes never replaced with another, and `unlessAnsweredBy` are the
   * verdicts of the call's agent call on which neither write lands.
   */
  async updateOutcomeUnlessTakenOver(
    callId: string,
    outcome: CallOutcome,
    guards: {
      protectToolActions?: boolean;
      keepOutcomes?: readonly CallOutcome[];
      unlessAnsweredBy?: readonly AiVoiceAgentAnsweredBy[];
    } = {},
  ): Promise<Call | null> {
    const others = (guards.keepOutcomes ?? []).filter(
      (kept) => kept !== outcome,
    );
    const verdicts = [...(guards.unlessAnsweredBy ?? [])];
    const kept: Prisma.CallWhereInput[] = [
      ...(others.length
        ? [{ OR: [{ outcome: null }, { outcome: { notIn: others } }] }]
        : []),
      ...(verdicts.length
        ? [
            {
              OR: [
                { aiVoiceAgentCall: { is: null } },
                {
                  aiVoiceAgentCall: {
                    is: {
                      OR: [
                        { answeredBy: null },
                        { answeredBy: { notIn: verdicts } },
                      ],
                    },
                  },
                },
              ],
            },
          ]
        : []),
    ];
    const protectToolActions = guards.protectToolActions ?? false;
    const moved = await this.prisma.call.updateMany({
      where: {
        id: callId,
        answeredByUserId: null,
        ...(protectToolActions ? { automationActions: { none: {} } } : {}),
        AND: [
          { OR: [{ outcome: null }, { outcome: { not: outcome } }] },
          ...kept,
        ],
      },
      data: {
        outcome,
        dispositionId: null,
        dispositionName: null,
        outcomeRevision: { increment: 1 },
      },
    });
    if (moved.count === 1) return this.findById(callId);
    // The call already holds this outcome: return it without a new revision.
    // Only that — an outcome another writer saved in between is left alone.
    const { count } = await this.prisma.call.updateMany({
      where: {
        id: callId,
        outcome,
        answeredByUserId: null,
        ...(protectToolActions ? { automationActions: { none: {} } } : {}),
        ...(kept.length ? { AND: kept } : {}),
      },
      data: { outcome },
    });
    return count === 1 ? this.findById(callId) : null;
  }

  /**
   * Records a campaign disposition whose custom code names no outcome — and
   * its note — without touching the outcome. History still shows what the
   * agent picked, and the note still reaches the CRM call-log. Like
   * `recordOutcome`, it writes only a change: `updatedAt` stays put when the
   * same disposition and note are saved again.
   */
  async recordDispositionWithoutOutcome(
    callId: string,
    disposition: RecordedDisposition,
    outcomeNote?: string,
  ): Promise<Call> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Call" WHERE "id" = ${callId}::uuid FOR UPDATE`;
      const current = await tx.call.findUniqueOrThrow({
        where: { id: callId },
      });
      const noteChanged =
        outcomeNote !== undefined && outcomeNote !== current.outcomeNote;
      if (
        !noteChanged &&
        current.dispositionId === disposition.id &&
        current.dispositionName === disposition.name
      )
        return current;
      return tx.call.update({
        where: { id: callId },
        data: {
          dispositionId: disposition.id,
          dispositionName: disposition.name,
          ...(noteChanged
            ? { outcomeNote, outcomeRevision: { increment: 1 } }
            : {}),
        },
      });
    });
  }

  /**
   * Links a contact that became known after the call row was written. Both
   * rows must be in `ctx`'s workspace, and a contact already linked is never
   * replaced, so a late or repeated write is a no-op.
   */
  async attachContact(
    ctx: OwnershipContext,
    callId: string,
    contactId: string,
  ): Promise<boolean> {
    const ownership = buildOwnershipFilter(ctx);
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, deletedAt: null, ...ownership },
      select: { id: true },
    });
    if (!contact) return false;
    const { count } = await this.prisma.call.updateMany({
      where: { id: callId, contactId: null, ...ownership },
      data: { contactId },
    });
    return count === 1;
  }

  async deleteCall(callControlId: string): Promise<void> {
    await this.prisma.call.delete({ where: { callControlId } });
  }

  async listByOwnerPaginated(
    ctx: OwnershipContext,
    options: CallHistoryFilters & {
      page?: number;
      limit?: number;
      includeMeetings?: boolean;
      includeTranscriptions?: boolean;
      /** Shareable recording references for programmable call reads (DP-103). */
      includePublicRecordings?: boolean;
      /**
       * What the Activities screen shows beside each call: its campaign, the
       * lists that hold its contact, the meeting it led to and the callback
       * it scheduled.
       */
      includeActivityContext?: boolean;
      orderBy?: "createdAt" | "startedAt" | "endedAt";
      sortDirection?: "asc" | "desc";
    } = {},
  ): Promise<{
    data: Call[];
    total: number;
    page: number;
    totalPages: number;
  }> {
    const {
      page = 1,
      limit = 20,
      includeMeetings,
      includeTranscriptions,
      includeActivityContext,
      orderBy = "createdAt",
      sortDirection = "desc",
    } = options;

    const skip = (Number(page) - 1) * Number(limit);
    const where = callHistoryWhere(ctx, options);

    const [data, total] = await Promise.all([
      this.prisma.call.findMany({
        where,
        skip,
        take: +limit,
        // UUID is the deterministic tie-breaker for calls created in the same
        // instant. The history detail navigator uses this exact ordering.
        orderBy: [{ [orderBy]: sortDirection }, { id: sortDirection }],
        include: {
          contact: includeActivityContext
            ? {
                select: {
                  id: true,
                  name: true,
                  firstName: true,
                  lastName: true,
                  phoneNumber: true,
                  email: true,
                  company: true,
                  // The meeting already booked with them, whichever call
                  // booked it: the screen offers to book one only when
                  // there is none.
                  meetings: {
                    where: {
                      status: {
                        in: [
                          MeetingStatus.scheduled,
                          MeetingStatus.rescheduled,
                        ],
                      },
                      scheduledAt: { gte: new Date() },
                    },
                    orderBy: { scheduledAt: "asc" },
                    take: 1,
                    select: HISTORY_MEETING_SELECT,
                  },
                },
              }
            : includeMeetings
              ? {
                  include: {
                    meetings: { orderBy: { scheduledAt: "desc" }, take: 1 },
                  },
                }
              : true,
          user: CALL_USER_SELECT,
          recordings: true,
          ...(options.includePublicRecordings
            ? { publicRecordings: CALL_EVENT_DETAIL_INCLUDE.publicRecordings }
            : {}),
          // Which agent placed the call. Always selected, and deliberately
          // narrow: the history table only needs to name the agent, and the
          // rest of an agent call (summary, transcript, extracted data) is
          // what the detail screen is for.
          aiVoiceAgentCall: {
            select: {
              id: true,
              outcome: true,
              // So the list can say an agent call reached a voicemail, which
              // its outcome (`no_answer`) does not tell apart (AGENT-026).
              answeredBy: true,
              agent: { select: { id: true, name: true, type: true } },
            },
          },
          ...(includeTranscriptions ? { callTranscriptions: true } : {}),
          ...(includeActivityContext
            ? {
                meetings: {
                  where: { status: { not: MeetingStatus.cancelled } },
                  orderBy: { scheduledAt: "desc" },
                  take: 1,
                  select: HISTORY_MEETING_SELECT,
                },
                callAttempts: {
                  orderBy: { createdAt: "desc" },
                  take: 1,
                  select: { campaign: { select: { id: true, name: true } } },
                },
                // An org member reads only their own callbacks.
                callbacks: {
                  where: options.viewerMemberId
                    ? { userId: options.viewerMemberId }
                    : {},
                  orderBy: { createdAt: "desc" },
                  take: 1,
                  select: {
                    id: true,
                    scheduledAt: true,
                    note: true,
                    status: true,
                  },
                },
              }
            : includeMeetings
              ? { meetings: { orderBy: { scheduledAt: "desc" }, take: 1 } }
              : {}),
        },
      }),
      this.prisma.call.count({ where }),
    ]);

    const rows = includeActivityContext
      ? await this.withContactLists(ctx, data, options.viewerMemberId)
      : data;

    return {
      data: rows,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    };
  }

  /** Each call, with the lists the viewer may see that hold its contact. */
  private async withContactLists<T extends { contactId: string | null }>(
    ctx: OwnershipContext,
    calls: T[],
    viewerMemberId?: string,
  ): Promise<(T & { lists: { id: string; name: string }[] })[]> {
    const lists = await listsHoldingContacts(
      this.prisma,
      ctx,
      calls.flatMap((call) => (call.contactId ? [call.contactId] : [])),
      viewerMemberId,
    );
    return calls.map((call) => ({
      ...call,
      lists: (call.contactId && lists.get(call.contactId)) || [],
    }));
  }

  /**
   * The counts above the Activities list, over every call the filters match —
   * not one page. `tabs` ignore the direction filter, so each tab can say how
   * many calls it holds; the rest count within it.
   *
   * Connected is CALL-012's answered call, and talk time adds up the length
   * of those calls only. Meetings booked counts the calls that booked one: a
   * meeting on the call, or the outcome that says so.
   */
  async summarizeHistory(
    ctx: OwnershipContext,
    filters: CallHistoryFilters,
  ): Promise<CallHistorySummary> {
    const { direction, ...rest } = filters;
    const base = callHistoryWhere(ctx, rest);
    const scoped = direction ? callHistoryWhere(ctx, filters) : base;
    const answered: Prisma.CallWhereInput = {
      AND: [scoped, ...answeredCallWhere()],
    };

    // One snapshot for every count: a call written between two of them would
    // otherwise make the tabs disagree, and outbound (all − inbound) negative.
    const [all, inbound, connected, talk, meetingsBooked, total] =
      await this.prisma.$transaction(
        [
          this.prisma.call.count({ where: base }),
          this.prisma.call.count({ where: { AND: [base, inboundCallWhere] } }),
          this.prisma.call.count({ where: answered }),
          this.prisma.call.aggregate({
            where: answered,
            _sum: { durationSeconds: true },
          }),
          this.prisma.call.count({
            where: {
              AND: [
                scoped,
                {
                  OR: [
                    { outcome: CallOutcome.meeting_booked },
                    {
                      meetings: {
                        some: { status: { not: MeetingStatus.cancelled } },
                      },
                    },
                  ],
                },
              ],
            },
          }),
          ...(direction ? [this.prisma.call.count({ where: scoped })] : []),
        ],
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );

    return {
      tabs: { all, outbound: all - inbound, inbound },
      total: total ?? all,
      connected,
      talkSeconds: talk._sum.durationSeconds ?? 0,
      meetingsBooked,
    };
  }

  /**
   * What the Activities filters offer: the values present in the calls the
   * viewer may see in the period, plus the lists they may see (LIST-001).
   * `users` is filled only when asked — for whoever runs the workspace.
   */
  async historyFilterOptions(
    ctx: OwnershipContext,
    filters: Pick<
      CallHistoryFilters,
      "userId" | "dateFrom" | "dateTo" | "viewerMemberId"
    >,
    options: { includeUsers: boolean },
  ): Promise<CallHistoryFilterOptions> {
    const where = callHistoryWhere(ctx, {
      userId: filters.userId,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
    });

    const [
      userRows,
      agents,
      outLines,
      inLines,
      campaigns,
      companies,
      outcomes,
      lists,
    ] = await Promise.all([
      options.includeUsers
        ? this.prisma.call.groupBy({
            by: ["userId"],
            where: { AND: [where, { userId: { not: null } }] },
          })
        : Promise.resolve([]),
      this.agentsInCalls(ctx, where),
      this.prisma.call.groupBy({
        by: ["fromNumber"],
        where: { AND: [where, outboundCallWhere] },
      }),
      this.prisma.call.groupBy({
        by: ["toNumber"],
        where: { AND: [where, inboundCallWhere] },
      }),
      this.prisma.campaign.findMany({
        where: { callAttempts: { some: { call: where } } },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      this.prisma.contact.findMany({
        where: { calls: { some: where }, company: { not: null } },
        distinct: ["company"],
        select: { company: true },
        orderBy: { company: "asc" },
        take: HISTORY_OPTION_LIMIT,
      }),
      this.prisma.call.groupBy({
        by: ["outcome"],
        where: { AND: [where, { outcome: { not: null } }] },
      }),
      this.prisma.contactList.findMany({
        where: visibleListWhere(ctx, filters.viewerMemberId),
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
    ]);

    const userIds = userRows.flatMap((row) => (row.userId ? [row.userId] : []));
    const users = userIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, firstName: true, lastName: true },
        })
      : [];

    return {
      users: users
        .map((user) => ({
          id: user.id,
          // Empty for someone who never gave a name; the screen says so.
          name: [user.firstName, user.lastName]
            .filter(Boolean)
            .join(" ")
            .trim(),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      agents,
      lines: [
        ...new Set([
          ...outLines.map((row) => row.fromNumber),
          ...inLines.map((row) => row.toNumber),
        ]),
      ]
        .filter(Boolean)
        .sort(),
      campaigns,
      lists,
      companies: companies.flatMap((row) =>
        row.company?.trim() ? [row.company] : [],
      ),
      outcomes: outcomes
        .flatMap((row) => (row.outcome ? [row.outcome] : []))
        .sort(),
    };
  }

  /**
   * The AI voice agents in the calls a viewer may see in a period, for the
   * call history's agent filter — the same agents the Activities filters
   * offer, without the rest of its options.
   */
  async historyAgentOptions(
    ctx: OwnershipContext,
    filters: Pick<CallHistoryFilters, "userId" | "dateFrom" | "dateTo">,
  ): Promise<{ id: string; name: string }[]> {
    return this.agentsInCalls(
      ctx,
      callHistoryWhere(ctx, {
        userId: filters.userId,
        dateFrom: filters.dateFrom,
        dateTo: filters.dateTo,
      }),
    );
  }

  /**
   * The workspace's AI voice agents that placed, answered or took over one of
   * `calls` (AGENT-021), by name. An agent deleted since stays: its calls are
   * still in the history.
   */
  private agentsInCalls(
    ctx: OwnershipContext,
    calls: Prisma.CallWhereInput,
  ): Promise<{ id: string; name: string }[]> {
    return this.prisma.aiVoiceAgent.findMany({
      where: {
        ...buildOwnershipFilter(ctx),
        OR: [
          { calls: { some: { call: { is: calls } } } },
          { participations: { some: { agentCall: { call: { is: calls } } } } },
        ],
      },
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
  }

  /**
   * The calls immediately around `id` in the filtered history order.
   *
   * History is newest-first, so `previousId` is the nearest newer call and
   * `nextId` the nearest older one. The current call is loaded through the same
   * ownership/member/date predicate first: an id outside that result set never
   * becomes an anchor for probing another workspace's calls.
   */
  async findNavigationForOwner(
    ctx: OwnershipContext,
    id: string,
    options: {
      filterUserId?: string;
      dateFrom?: string;
      dateTo?: string;
      aiAgent?: HistoryAgentFilter;
    } = {},
  ): Promise<{
    previousId: string | null;
    nextId: string | null;
    position: number;
    total: number;
  } | null> {
    const scopedWhere: Prisma.CallWhereInput = {
      ...buildOwnershipFilter(ctx),
      ...(options.filterUserId ? { userId: options.filterUserId } : {}),
      ...(options.dateFrom || options.dateTo
        ? {
            createdAt: {
              ...(options.dateFrom ? { gte: new Date(options.dateFrom) } : {}),
              ...(options.dateTo ? { lte: new Date(options.dateTo) } : {}),
            },
          }
        : {}),
      ...(options.aiAgent ? { AND: [callAgentWhere(options.aiAgent)] } : {}),
    };

    const current = await this.prisma.call.findFirst({
      where: { ...scopedWhere, id },
      select: { id: true, createdAt: true },
    });
    if (!current) return null;

    const newerWhere: Prisma.CallWhereInput = {
      ...scopedWhere,
      OR: [
        { createdAt: { gt: current.createdAt } },
        { createdAt: current.createdAt, id: { gt: current.id } },
      ],
    };
    const olderWhere: Prisma.CallWhereInput = {
      ...scopedWhere,
      OR: [
        { createdAt: { lt: current.createdAt } },
        { createdAt: current.createdAt, id: { lt: current.id } },
      ],
    };

    const [previous, next, total, newerCount] = await Promise.all([
      this.prisma.call.findFirst({
        where: newerWhere,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true },
      }),
      this.prisma.call.findFirst({
        where: olderWhere,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true },
      }),
      this.prisma.call.count({ where: scopedWhere }),
      this.prisma.call.count({ where: newerWhere }),
    ]);

    return {
      previousId: previous?.id ?? null,
      nextId: next?.id ?? null,
      position: newerCount + 1,
      total,
    };
  }

  /**
   * Everything the call-detail screen shows, in one owner-scoped read.
   *
   * The ownership filter is applied in the `where`, not checked afterwards, so
   * a call from another workspace is indistinguishable from one that does not
   * exist — the id alone never proves the caller may see the row.
   *
   * `filterUserId` carries the same member scoping the list uses: an
   * organization member may only open their own calls, an admin any call in
   * the workspace. Passing it here rather than re-deriving it keeps one rule.
   */
  async findDetailForOwner(
    ctx: OwnershipContext,
    id: string,
    options: { filterUserId?: string } = {},
  ): Promise<CallDetail | null> {
    return this.prisma.call.findFirst({
      where: {
        id,
        ...buildOwnershipFilter(ctx),
        ...(options.filterUserId ? { userId: options.filterUserId } : {}),
      },
      include: CALL_DETAIL_INCLUDE,
    });
  }

  /**
   * A call as sharing reads it (CALL-017), with the same scoping as
   * `findDetailForOwner`: another workspace's call, and a teammate's for a
   * member, read as missing.
   */
  async findShareDetailForOwner(
    ctx: OwnershipContext,
    id: string,
    options: { filterUserId?: string } = {},
  ): Promise<CallShareDetail | null> {
    return this.prisma.call.findFirst({
      where: {
        id,
        ...buildOwnershipFilter(ctx),
        ...(options.filterUserId ? { userId: options.filterUserId } : {}),
      },
      include: CALL_SHARE_INCLUDE,
    });
  }

  /**
   * The call detail an outbound event carries, in one owner-scoped read. As
   * with `findDetailForOwner`, another workspace's call reads as missing.
   */
  async findEventDetailForOwner(
    ctx: OwnershipContext,
    id: string,
    memberUserId?: string,
  ): Promise<CallEventDetail | null> {
    const workspace = buildOwnershipFilter(ctx);
    const memberScope =
      ctx.organizationId && memberUserId
        ? { ...workspace, userId: memberUserId }
        : undefined;
    return this.prisma.call.findFirst({
      where: { id, ...(memberScope ?? workspace) },
      include: {
        ...CALL_EVENT_DETAIL_INCLUDE,
        ...(memberScope && {
          callbacks: {
            ...CALL_EVENT_DETAIL_INCLUDE.callbacks,
            where: memberScope,
          },
          meetings: {
            ...CALL_EVENT_DETAIL_INCLUDE.meetings,
            where: memberScope,
          },
        }),
      },
    });
  }

  async updateCost(
    callControlId: string,
    totalCost: number,
    costMeta: any,
  ): Promise<Call> {
    return this.prisma.call.update({
      where: { callControlId },
      data: {
        totalCost,
        costMeta,
      },
    });
  }

  /**
   * The outbound desk-phone call a provider leg of `callSessionId` belongs to.
   * A desk phone dials out through two legs of one call session — the
   * handset's parked leg, which is the row, and the PSTN leg Ringee's transfer
   * opened — so the second is found by its session on the device's own
   * connection, never by a control id the row does not hold.
   */
  async findDeskPhoneCallBySession(
    callSessionId: string,
    connectionId: string,
  ): Promise<Call | null> {
    return this.prisma.call.findFirst({
      where: {
        callSessionId,
        connectionId,
        source: "sip_device",
        direction: "outbound",
      },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Records what one provider leg of a call cost, once. A call priced on more
   * than one leg keeps each leg's breakdown under `costMeta.legs.<leg>`, and
   * `totalCost` is their sum. The row is locked for the read and the write,
   * so two legs settling at the same moment both land.
   *
   * A row priced before costs were kept per leg (a `totalCost` with no `legs`)
   * counts as already holding `legacyLeg`, so a late redelivery of that leg's
   * cost cannot add it twice. Returns false when the leg was already recorded.
   */
  async recordLegCost(
    callId: string,
    leg: string,
    amount: number,
    meta: Record<string, unknown>,
    legacyLeg?: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Call" WHERE "id" = ${callId}::uuid FOR UPDATE`;
      const current = await tx.call.findUniqueOrThrow({
        where: { id: callId },
        select: { totalCost: true, costMeta: true },
      });
      const costMeta = asJsonObject(current.costMeta);
      const legs = asJsonObject(costMeta.legs);
      const legacy = current.totalCost != null && costMeta.legs === undefined;
      if (leg in legs || (legacy && leg === legacyLeg)) return false;
      await tx.call.update({
        where: { id: callId },
        data: {
          totalCost: (current.totalCost ?? 0) + amount,
          costMeta: {
            ...costMeta,
            legs: { ...legs, [leg]: meta },
          } as Prisma.InputJsonValue,
        },
      });
      return true;
    });
  }

  async listWithRecordings(params: {
    ctx: OwnershipContext;
    dateFrom?: Date;
    dateTo?: Date;
    page?: number;
    limit?: number;
    /** Narrow org-wide results to a single member (admin filter / member self). */
    filterUserId?: string;
  }): Promise<{
    data: Call[];
    total: number;
    page: number;
    totalPages: number;
  }> {
    const {
      ctx,
      dateFrom,
      dateTo,
      page = 1,
      limit = 20,
      filterUserId,
    } = params;
    const skip = (Number(page) - 1) * Number(limit);

    const ownershipFilter = buildOwnershipFilter(ctx);
    const where: Prisma.CallWhereInput = {
      ...ownershipFilter,
      ...(filterUserId ? { userId: filterUserId } : {}),
      createdAt: {
        gte: dateFrom,
        lte: dateTo,
      },
      recordings: {
        some: {},
      },
    };

    const [data, total] = await Promise.all([
      this.prisma.call.findMany({
        where,
        skip,
        take: Number(limit),
        orderBy: { createdAt: "desc" },
        include: {
          recordings: true,
          contact: true,
          user: CALL_USER_SELECT,
        },
      }),
      this.prisma.call.count({ where }),
    ]);

    return {
      data,
      total,
      page: Number(page),
      totalPages: Math.ceil(total / limit),
    };
  }
}
