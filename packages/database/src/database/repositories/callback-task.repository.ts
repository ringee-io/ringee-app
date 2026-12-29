import { workspaceOwnershipSql } from "./workspace-scope";
import type { OwnershipContext } from "@ringee/platform";
import { automaticContactDispatchAvailable } from "./contact.repository";
import {
  lockAgreedCallbackMeeting,
  recordAgreedCallbackAction,
} from "./meeting-action.persistence";
import {
  lockFollowUp,
  observeFollowUp,
  appendFollowUpEvent,
} from "./pending-action-follow-up.persistence";
import { Injectable, Logger } from "@nestjs/common";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "crypto";
import {
  buildOwnershipFilter,
  isInWorkspace,
  workspaceOf,
} from "@ringee/platform";
import { PrismaService } from "../prisma.service";
import {
  assertCampaignAttemptAssignment,
  type CampaignAttemptAssignment,
} from "./call-attempt.repository";
import {
  CallbackAgentKind,
  CallbackTask,
  CallbackStatus,
  CallOutcome,
  Prisma,
} from "@prisma/client";
import {
  callLineWhere,
  contactInListWhere,
  contactSearchWhere,
  inboundCallWhere,
  listsHoldingContacts,
  outboundCallWhere,
  visibleCallWhere,
  visibleListWhere,
  type HistoryAgentFilter,
} from "./history-filters";

export interface CallbackTaskWithContext extends CallbackTask {
  contact: {
    id: string;
    name: string | null;
    phoneNumber: string;
    company: string | null;
    /** With `includeContext`. */
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
  };
  campaignLead: {
    id: string;
    campaignId: string;
    campaign: { id: string; name: string };
  } | null;
  user: {
    id: string;
    firstName: string | null;
    lastName: string | null;
    imageUrl: string | null;
  };
  /**
   * The call it was scheduled from, with `includeContext` — null when the
   * viewer may not open that call (CALL-016).
   */
  call?: {
    id: string;
    direction: string | null;
    fromNumber: string;
    toNumber: string;
    createdAt: Date;
  } | null;
  /** The lists the viewer may see that hold the contact, with `includeContext`. */
  lists?: { id: string; name: string }[];
  /**
   * With `includeContext`: still to call and past its time, on the server's
   * clock — the same test as the overdue tab (CALL-016).
   */
  overdue?: boolean;
}

export interface CallbackOwnerFilter {
  userId: string;
  organizationId?: string | null;
  memberScopeUserId?: string;
}

function callbackOwnerWhere(owner: CallbackOwnerFilter) {
  return {
    ...buildOwnershipFilter(owner),
    ...(owner.organizationId &&
      owner.memberScopeUserId && { userId: owner.memberScopeUserId }),
  };
}

/** A callback nobody has started to call yet. */
export const WAITING_CALLBACK_STATUSES: CallbackStatus[] = [
  CallbackStatus.scheduled,
  CallbackStatus.due,
];

/** A callback still to call: nobody has completed, missed or cancelled it. */
export const PENDING_CALLBACK_STATUSES: CallbackStatus[] = [
  ...WAITING_CALLBACK_STATUSES,
  CallbackStatus.in_progress,
];

/** The Callbacks screen's tabs, besides "All". */
export type CallbackBucket = "overdue" | "today" | "upcoming" | "completed";

/**
 * The viewer's clock: now, and the bounds of their today in their own time
 * zone, which only the browser knows.
 */
export interface CallbackClock {
  now: Date;
  dayStart: Date;
  dayEnd: Date;
}

/** A clock on UTC days, for a caller that did not say where it is. */
export function utcClock(now: Date): CallbackClock {
  const dayStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  return {
    now,
    dayStart,
    dayEnd: new Date(dayStart.getTime() + 24 * 60 * 60 * 1000 - 1),
  };
}

/**
 * What the Callbacks screen narrows a workspace's callbacks to, and what the
 * day summaries (MCP, extension, mobile) read through the same list.
 */
export interface CallbackHistoryFilters {
  status?: CallbackStatus;
  /** Narrow an org-wide list to a single member's callbacks. */
  userId?: string;
  /** Only callbacks scheduled at or after this instant. */
  scheduledFrom?: Date;
  /** Only callbacks scheduled at or before this instant. */
  scheduledTo?: Date;
  /** A name, a company, a phone number (with or without signs) or the note. */
  search?: string;
  /** The workspace number of the call it was scheduled from. */
  line?: string;
  campaignId?: string;
  /** Callbacks to the contacts of one list the viewer may see (LIST-001). */
  listId?: string;
  /** Callbacks to the contacts of one company, as stored. */
  company?: string;
  /** One callback by id: a link into the list from another screen. */
  callbackId?: string;
  /**
   * Who places it: one AI voice agent, any agent, or a person (CALL-016,
   * `callbackAgentWhere`).
   */
  aiAgent?: HistoryAgentFilter;
  bucket?: CallbackBucket;
  /** Required for the overdue, today and upcoming buckets. */
  clock?: CallbackClock;
  /**
   * Set when the viewer is an organization member: the lists shown and
   * filtered by are theirs (LIST-001).
   */
  viewerMemberId?: string;
}

/** The counts above the Callbacks list (`summarizeHistory`). */
export interface CallbackHistorySummary {
  tabs: {
    all: number;
    overdue: number;
    today: number;
    upcoming: number;
    completed: number;
  };
  total: number;
  overdue: number;
  today: number;
  upcoming: number;
}

/** The values the Callbacks filters offer (`historyFilterOptions`). */
export interface CallbackHistoryFilterOptions {
  users: { id: string; name: string }[];
  /** The AI voice agents that place these callbacks. */
  agents: { id: string; name: string }[];
  lines: string[];
  campaigns: { id: string; name: string }[];
  lists: { id: string; name: string }[];
  companies: string[];
  statuses: CallbackStatus[];
}

/** How many companies the Callbacks company filter offers at most. */
const HISTORY_OPTION_LIMIT = 500;

/**
 * How many callbacks people scheduled on agents' calls one view tells apart
 * from the agents' own (`personCallbacksOnAgentCalls`). Their ids go back to
 * the database as a list, so a view with more is refused, never guessed.
 */
const PERSON_CALLBACK_EXCEPTION_LIMIT = 20_000;

/**
 * An agent filter over more callbacks people scheduled on agents' calls than
 * one request tells apart (`PERSON_CALLBACK_EXCEPTION_LIMIT`): a shorter
 * period is needed.
 */
export class AgentFilterTooBroadError extends Error {
  constructor() {
    super(
      `More than ${PERSON_CALLBACK_EXCEPTION_LIMIT} callbacks people scheduled on AI voice agents' calls in one view`,
    );
    this.name = "AgentFilterTooBroadError";
  }
}

/**
 * One of the Callbacks tabs. Overdue, today and upcoming hold only what is
 * still to call; a callback due earlier today is both overdue and today's.
 */
export function callbackBucketWhere(
  bucket: CallbackBucket,
  clock: CallbackClock,
): Prisma.CallbackTaskWhereInput {
  const open: Prisma.CallbackTaskWhereInput = {
    status: { in: PENDING_CALLBACK_STATUSES },
  };
  switch (bucket) {
    case "overdue":
      return { AND: [open, { scheduledAt: { lt: clock.now } }] };
    case "today":
      return {
        AND: [
          open,
          { scheduledAt: { gte: clock.dayStart, lte: clock.dayEnd } },
        ],
      };
    case "upcoming":
      return { AND: [open, { scheduledAt: { gt: clock.dayEnd } }] };
    case "completed":
      return { status: CallbackStatus.completed };
  }
}

/**
 * The callbacks an agent filter keeps (CALL-016): the ones an AI voice agent
 * places, or — `none` — the ones a person owes.
 *
 * An agent's callback is assigned to it (`agentId`: a handoff, a follow-up
 * objective, a qualification), or one it scheduled on its own call with
 * `schedule_callback`, which names no agent: it reuses its agent call's id and
 * is placed by that call's agent (AGENT-014). Such a callback is recognised by
 * the call it came from, an agent call — save the ones in `personCallbackIds`,
 * which a person scheduled from an agent's call and are theirs. Telling those
 * apart compares the two ids, which only SQL can do
 * (`CallbackTaskRepository.personCallbacksOnAgentCalls`).
 */
export function callbackAgentWhere(
  filter: HistoryAgentFilter,
  personCallbackIds: readonly string[] = [],
): Prisma.CallbackTaskWhereInput {
  const people = personCallbackIds.length ? [...personCallbackIds] : null;
  const scheduledOnAgentCall = (
    agentCall: Prisma.AiVoiceAgentCallWhereInput | null,
  ): Prisma.CallbackTaskWhereInput => ({
    agentId: null,
    agentCallbackKind: null,
    call: {
      is: {
        aiVoiceAgentCall: agentCall ? { is: agentCall } : { isNot: null },
      },
    },
    ...(people ? { id: { notIn: people } } : {}),
  });

  switch (filter.kind) {
    case "agent":
      return {
        OR: [
          { agentId: filter.agentId },
          scheduledOnAgentCall({ agentId: filter.agentId }),
        ],
      };
    case "any":
      return {
        OR: [
          { agentId: { not: null } },
          { agentCallbackKind: { not: null } },
          scheduledOnAgentCall(null),
        ],
      };
    case "none":
      return {
        agentId: null,
        agentCallbackKind: null,
        OR: [
          { callId: null },
          { call: { is: { aiVoiceAgentCall: { is: null } } } },
          ...(people ? [{ id: { in: people } }] : []),
        ],
      };
  }
}

/**
 * The callbacks of a workspace that a list or a count asks for. Each
 * condition is its own member of `AND`, so a search and a line — both `OR`s —
 * never overwrite one another. `personCallbackIds` is what an agent filter
 * needs besides (`callbackAgentWhere`).
 */
export function callbackHistoryWhere(
  owner: CallbackOwnerFilter,
  filters: CallbackHistoryFilters = {},
  personCallbackIds: readonly string[] = [],
): Prisma.CallbackTaskWhereInput {
  const and: Prisma.CallbackTaskWhereInput[] = [];

  const term = filters.search?.trim();
  if (term) {
    and.push({
      OR: [
        { contact: { OR: contactSearchWhere(term) } },
        { note: { contains: term, mode: "insensitive" } },
      ],
    });
  }
  if (filters.line) and.push({ call: { is: callLineWhere(filters.line) } });
  if (filters.campaignId) {
    and.push({ campaignLead: { is: { campaignId: filters.campaignId } } });
  }
  if (filters.listId) {
    and.push({
      contact: contactInListWhere(
        owner,
        filters.listId,
        filters.viewerMemberId,
      ),
    });
  }
  if (filters.company) and.push({ contact: { company: filters.company } });
  if (filters.aiAgent) {
    and.push(callbackAgentWhere(filters.aiAgent, personCallbackIds));
  }
  if (filters.bucket) {
    and.push(
      callbackBucketWhere(
        filters.bucket,
        filters.clock ?? utcClock(new Date()),
      ),
    );
  }

  return {
    ...buildOwnershipFilter(owner),
    ...(filters.callbackId ? { id: filters.callbackId } : {}),
    ...(filters.userId ? { userId: filters.userId } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.scheduledFrom || filters.scheduledTo
      ? {
          scheduledAt: {
            ...(filters.scheduledFrom ? { gte: filters.scheduledFrom } : {}),
            ...(filters.scheduledTo ? { lte: filters.scheduledTo } : {}),
          },
        }
      : {}),
    ...(and.length ? { AND: and } : {}),
  };
}

/** A callback one user still owes, with who to call. */
export interface OwedCallback {
  id: string;
  scheduledAt: Date;
  note: string | null;
  contact: {
    id: string;
    name: string | null;
    phoneNumber: string;
    company: string | null;
    timezone: string | null;
    deletedAt: Date | null;
  };
}

export interface CreateCallbackTaskInput {
  id?: string;
  userId: string;
  organizationId?: string | null;
  contactId: string;
  callId?: string | null;
  campaignLeadId?: string | null;
  scheduledAt: Date;
  note?: string;
}

/** A callback an AI voice agent places itself, for a handoff request. */
export interface CreateAgentCallbackInput extends CreateCallbackTaskInput {
  /** The request's workspace: null for a personal one, owned by `userId`. */
  organizationId: string | null;
  agentCallbackKind: CallbackAgentKind;
  agentId: string;
  handoffId: string;
  /** Replay-safe creation key: the same key returns the same row. */
  agentCallbackKey: string;
}

/** Open, as far as the callback worker is concerned. */
const OPEN_CALLBACK_STATUSES: CallbackStatus[] = [
  CallbackStatus.scheduled,
  CallbackStatus.due,
  CallbackStatus.in_progress,
];

/**
 * What an agent filter needs besides the filters (`callbackAgentWhere`): the
 * callbacks people scheduled on agents' calls within the view. Every count
 * that applies the filter reads them here — the Callbacks screen and the
 * dashboard's KPIs. Past `PERSON_CALLBACK_EXCEPTION_LIMIT` the view is
 * refused (`AgentFilterTooBroadError`), never guessed.
 */
export async function agentFilterExceptions(
  prisma: Pick<PrismaService, "$queryRaw">,
  owner: CallbackOwnerFilter,
  filters?: Pick<
    CallbackHistoryFilters,
    "aiAgent" | "userId" | "scheduledFrom" | "scheduledTo"
  >,
  counted: CountedCallbacks = {},
): Promise<string[]> {
  if (!filters?.aiAgent) return [];
  const people = await personCallbacksOnAgentCalls(
    prisma,
    owner,
    {
      ...filters,
      // One agent's view only needs the ones on that agent's calls.
      agentId:
        filters.aiAgent.kind === "agent" ? filters.aiAgent.agentId : undefined,
    },
    counted,
  );
  if (!people) throw new AgentFilterTooBroadError();
  return people;
}

/**
 * What a count leaves out besides its view. The exceptions leave those
 * callbacks out too, so callbacks it would never count cannot use up
 * `PERSON_CALLBACK_EXCEPTION_LIMIT`.
 */
export interface CountedCallbacks {
  /** Cancelled callbacks are not counted. */
  notCancelled?: boolean;
  /** One campaign's callbacks; null for those outside every campaign. */
  campaignId?: string | null;
  /** Callbacks scheduled from a call with this outcome. */
  callOutcome?: CallOutcome;
}

function countedCallbacksSql(counted: CountedCallbacks): Prisma.Sql {
  const conditions: Prisma.Sql[] = [];
  if (counted.notCancelled) {
    conditions.push(
      Prisma.sql`AND cb."status" <> ${CallbackStatus.cancelled}::"CallbackStatus"`,
    );
  }
  if (counted.campaignId === null) {
    conditions.push(Prisma.sql`AND cb."campaignLeadId" IS NULL`);
  } else if (counted.campaignId) {
    conditions.push(Prisma.sql`AND EXISTS (
      SELECT 1 FROM "CampaignLead" cl
      WHERE cl."id" = cb."campaignLeadId"
        AND cl."campaignId" = ${counted.campaignId}::uuid
    )`);
  }
  if (counted.callOutcome) {
    conditions.push(Prisma.sql`AND EXISTS (
      SELECT 1 FROM "Call" c
      WHERE c."id" = cb."callId"
        AND c."outcome" = ${counted.callOutcome}::"CallOutcome"
    )`);
  }
  return conditions.length ? Prisma.join(conditions, " ") : Prisma.empty;
}

const exceptionLogger = new Logger("CallbackTaskRepository");

/**
 * The callbacks a person scheduled from an AI voice agent's call, within
 * what the view shows: the workspace, its period, the person and the agent
 * it is narrowed to. An agent's own `schedule_callback` reuses its agent
 * call's id (AGENT-014); these do not, so they are a person's like any
 * other. Comparing the two ids needs SQL. Null past
 * `PERSON_CALLBACK_EXCEPTION_LIMIT`: too many to send back as a list.
 */
async function personCallbacksOnAgentCalls(
  prisma: Pick<PrismaService, "$queryRaw">,
  owner: CallbackOwnerFilter,
  scope: Pick<
    CallbackHistoryFilters,
    "userId" | "scheduledFrom" | "scheduledTo"
  > & {
    agentId?: string;
  },
  counted: CountedCallbacks = {},
): Promise<string[] | null> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT cb."id"
    FROM "CallbackTask" cb
    JOIN "AiVoiceAgentCall" ac ON ac."callId" = cb."callId"
    WHERE ${workspaceOwnershipSql(owner, "cb")}
      AND cb."agentId" IS NULL
      AND cb."agentCallbackKind" IS NULL
      AND cb."id" <> ac."id"
      ${scope.userId ? Prisma.sql`AND cb."userId" = ${scope.userId}::uuid` : Prisma.empty}
      ${scope.agentId ? Prisma.sql`AND ac."agentId" = ${scope.agentId}::uuid` : Prisma.empty}
      ${scope.scheduledFrom ? Prisma.sql`AND cb."scheduledAt" >= (${scope.scheduledFrom}::timestamptz AT TIME ZONE 'UTC')` : Prisma.empty}
      ${scope.scheduledTo ? Prisma.sql`AND cb."scheduledAt" <= (${scope.scheduledTo}::timestamptz AT TIME ZONE 'UTC')` : Prisma.empty}
      ${countedCallbacksSql(counted)}
    LIMIT ${PERSON_CALLBACK_EXCEPTION_LIMIT + 1}
  `;
  if (rows.length > PERSON_CALLBACK_EXCEPTION_LIMIT) {
    exceptionLogger.warn(
      `More than ${PERSON_CALLBACK_EXCEPTION_LIMIT} person callbacks on agent calls in one view`,
    );
    return null;
  }
  return rows.map((row) => row.id);
}

@Injectable()
export class CallbackTaskRepository {
  private readonly logger = new Logger(CallbackTaskRepository.name);

  constructor(private readonly prisma: PrismaService) {}

  async create(
    data: CreateCallbackTaskInput,
    campaign?: { leadId: string; assignment?: CampaignAttemptAssignment },
  ): Promise<CallbackTask> {
    const creationKey = campaign?.assignment?.dispositionedAt
      ? `campaign:${campaign.assignment.attemptId}:${campaign.assignment.dispositionedAt.toISOString()}`
      : null;
    const create = (tx: Prisma.TransactionClient) =>
      tx.callbackTask.create({
        data: {
          id: data.id,
          creationKey,
          userId: data.userId,
          organizationId: data.organizationId ?? null,
          contactId: data.contactId,
          callId: data.callId ?? null,
          campaignLeadId: data.campaignLeadId ?? null,
          scheduledAt: data.scheduledAt,
          note: data.note,
        },
      });
    if (!campaign) return create(this.prisma);
    return this.prisma.$transaction(async (tx) => {
      // Match human-outcome acceptance before acquiring the assignment locks.
      await tx.$queryRaw`SELECT id FROM "Contact" WHERE id = ${data.contactId}::uuid FOR UPDATE`;
      if (data.callId)
        await tx.$queryRaw`SELECT id FROM "Call" WHERE id = ${data.callId}::uuid FOR UPDATE`;
      if (campaign.assignment)
        await assertCampaignAttemptAssignment(tx, campaign.assignment);
      const existing = creationKey
        ? await tx.callbackTask.findUnique({
            where: { creationKey },
          })
        : null;
      if (existing) return existing;
      const callback = await create(tx);
      await tx.campaignLead.updateMany({
        where: { id: campaign.leadId },
        data: { status: "scheduled", lockedBy: null, lockedAt: null },
      });
      return callback;
    });
  }

  /**
   * Creates a callback under a deterministic id and recovers the existing row
   * when the provider replays the same tool call concurrently.
   */
  async createOnce(
    data: CreateCallbackTaskInput & { id: string },
  ): Promise<{ callback: CallbackTask; created: boolean }> {
    try {
      return { callback: await this.create(data), created: true };
    } catch (error) {
      const target =
        error instanceof Prisma.PrismaClientKnownRequestError
          ? error.meta?.target
          : null;
      const duplicateId =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002" &&
        Array.isArray(target) &&
        target.includes("id");
      if (!duplicateId) throw error;

      const existing = await this.findById(data.id);
      if (!existing) throw error;
      return { callback: existing, created: false };
    }
  }

  /**
   * Creates an agent callback under its creation key, and returns the row a
   * replayed tool call already created instead of a second callback.
   */
  findQualificationCallback(
    sourceCallId: string,
  ): Promise<CallbackTask | null> {
    return this.prisma.callbackTask.findUnique({
      where: { qualificationSourceCallId: sourceCallId },
    });
  }

  /** The existing per-contact dispatch fence also covers qualification callbacks. */
  async commitQualificationDispatch(
    ctx: OwnershipContext,
    input: {
      callbackId: string;
      claimToken: string;
      sourceCallId: string;
      expectedSourceUpdatedAt: Date;
      expectedQualificationResult?: object | null;
      agentCallId: string;
      timezone: string;
      now: Date;
      callingWindowOpen: (now: Date) => boolean;
    },
  ): Promise<"committed" | "defer" | "refused"> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AiVoiceAgentCall" WHERE "id" = ${input.sourceCallId}::uuid AND ${workspaceOwnershipSql(ctx)} FOR UPDATE`;
      const source = await tx.aiVoiceAgentCall.findFirst({
        where: { id: input.sourceCallId, ...buildOwnershipFilter(ctx) },
      });
      if (
        !source ||
        source.updatedAt.getTime() !==
          input.expectedSourceUpdatedAt.getTime() ||
        (input.expectedQualificationResult !== undefined &&
          !isDeepStrictEqual(
            source.qualificationResult,
            input.expectedQualificationResult,
          )) ||
        !source.contactId
      )
        return "refused";
      const [callback] = await tx.$queryRaw<
        CallbackTask[]
      >`SELECT * FROM "CallbackTask" WHERE "id" = ${input.callbackId}::uuid AND "qualificationSourceCallId" = ${source.id}::uuid AND "claimToken" = ${input.claimToken}::uuid AND "status" = 'in_progress' FOR UPDATE`;
      if (!callback) return "refused";
      let committedAt = input.now;
      if (
        !(await automaticContactDispatchAvailable(tx, {
          workspace: ctx,
          contactId: source.contactId,
          timezone: input.timezone,
          now: input.now,
          callbackId: callback.id,
          agreed: callback.agentCallbackKind === "agreed",
          dailyLimit: 2,
          admit: (now) => {
            committedAt = now;
            return (
              !!callback.leaseExpiresAt &&
              callback.leaseExpiresAt > now &&
              input.callingWindowOpen(now)
            );
          },
        }))
      )
        return "defer";
      await tx.callbackTask.update({
        where: { id: callback.id },
        data: {
          dispatchCommittedAt: callback.dispatchCommittedAt ?? committedAt,
          agentCallId: input.agentCallId,
        },
      });
      return "committed";
    });
  }

  /** Same callback queue and lease engine, bound to an authorized qualification. */
  async createQualificationCallbackOnce(
    ctx: OwnershipContext,
    input: {
      sourceCallId: string;
      expectedUpdatedAt: Date;
      expectedQualificationResult?: object | null;
      agentId: string;
      contactId: string;
      callId: string;
      scheduledAt: Date;
      key: string;
      kind: CallbackAgentKind;
      note?: string;
    },
  ): Promise<CallbackTask> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AiVoiceAgentCall" WHERE "id" = ${input.sourceCallId}::uuid AND ${workspaceOwnershipSql(ctx)} FOR UPDATE`;
      const source = await tx.aiVoiceAgentCall.findFirst({
        where: { id: input.sourceCallId, ...buildOwnershipFilter(ctx) },
      });
      if (
        !source ||
        source.contactId !== input.contactId ||
        source.callId !== input.callId ||
        source.agentId !== input.agentId
      )
        throw new Error("Callback source mismatch");
      const existing = await tx.callbackTask.findUnique({
        where: { qualificationSourceCallId: source.id },
      });
      if (existing) return existing;
      if (
        source.updatedAt.getTime() !== input.expectedUpdatedAt.getTime() ||
        (input.expectedQualificationResult !== undefined &&
          !isDeepStrictEqual(
            source.qualificationResult,
            input.expectedQualificationResult,
          ))
      )
        throw new Error("Qualification changed before callback creation");
      return tx.callbackTask.create({
        data: {
          userId: source.userId,
          organizationId: source.organizationId,
          contactId: input.contactId,
          callId: input.callId,
          agentId: input.agentId,
          qualificationSourceCallId: source.id,
          scheduledAt: input.scheduledAt,
          agentCallbackKind: input.kind,
          agentCallbackKey: input.key,
          note: input.note,
        },
      });
    });
  }

  async createAgentCallbackOnce(
    data: CreateAgentCallbackInput,
  ): Promise<{ callback: CallbackTask; created: boolean }> {
    try {
      const callback = await this.prisma.$transaction(async (tx) => {
        // An agreed time records a meeting action: its meeting is locked first.
        if (data.agentCallbackKind === "agreed" && data.callId)
          await lockAgreedCallbackMeeting(tx, data.handoffId);
        // Creation and suspension use the same order and lock. A callback
        // cannot appear after pause/closure under an old service decision.
        await tx.$queryRaw`SELECT "id" FROM "AiVoiceAgentHandoff" WHERE "id" = ${data.handoffId}::uuid FOR UPDATE`;
        const handoff = await tx.aiVoiceAgentHandoff.findUnique({
          where: { id: data.handoffId },
        });
        if (
          !handoff ||
          handoff.organizationId !== data.organizationId ||
          handoff.userId !== data.userId ||
          handoff.contactId !== data.contactId ||
          handoff.destinationAgentId !== data.agentId
        )
          throw new Error("Callback source mismatch");
        const seed = await tx.pendingActionFollowUp.findUnique({
          where: { handoffId: data.handoffId },
        });
        const objective = seed ? await lockFollowUp(tx, seed.id) : null;
        const existing = await tx.callbackTask.findUnique({
          where: { agentCallbackKey: data.agentCallbackKey },
        });
        if (existing) return existing;
        if (
          objective &&
          (objective.mode !== "automatic" ||
            ["paused", "blocked", "resolved", "closed"].includes(
              objective.state,
            ))
        )
          throw new Error("Follow-up is not accepting automatic work");
        if (
          objective &&
          (objective.attemptCount >= objective.maxAttempts ||
            (data.agentCallbackKind === "recovery" &&
              objective.recoveryCount >= objective.maxRecoveries))
        )
          throw new Error("Follow-up contact policy exhausted");
        const created = await tx.callbackTask.create({
          data: {
            followUpId: objective?.id,
            userId: data.userId,
            organizationId: data.organizationId,
            contactId: data.contactId,
            callId: data.callId ?? null,
            scheduledAt: data.scheduledAt,
            note: data.note,
            agentCallbackKind: data.agentCallbackKind,
            agentId: data.agentId,
            handoffId: data.handoffId,
            agentCallbackKey: data.agentCallbackKey,
          },
        });
        await recordAgreedCallbackAction(tx, created);
        await observeFollowUp(tx, data.handoffId, {
          key: `callback:${created.id}:scheduled`,
          kind:
            data.agentCallbackKind === "agreed"
              ? "callback_agreed"
              : "recovery_scheduled",
          actorType: data.agentCallbackKind === "agreed" ? "agent" : "system",
          actorId: data.agentId,
          evidence: {
            callbackId: created.id,
            scheduledAt: data.scheduledAt.toISOString(),
            timingBasis:
              data.agentCallbackKind === "agreed" ? "agreed" : "policy",
          },
        });
        return created;
      });
      return { callback, created: true };
    } catch (error) {
      const target =
        error instanceof Prisma.PrismaClientKnownRequestError
          ? error.meta?.target
          : null;
      const duplicateKey =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002" &&
        (Array.isArray(target)
          ? target.includes("agentCallbackKey")
          : String(target ?? "").includes("agentCallbackKey"));
      if (!duplicateKey) throw error;
      const existing = await this.prisma.callbackTask.findUnique({
        where: { agentCallbackKey: data.agentCallbackKey },
      });
      if (!existing) throw error;
      return { callback: existing, created: false };
    }
  }

  async findById(id: string): Promise<CallbackTask | null> {
    return this.prisma.callbackTask.findUnique({ where: { id } });
  }

  async findByIdForOwner(owner: CallbackOwnerFilter, id: string) {
    return this.prisma.callbackTask.findFirst({
      where: { id, ...callbackOwnerWhere(owner) },
    });
  }

  /**
   * List callbacks visible to the given owner context.
   * - Org context: returns every callback in the organization (narrowed to one
   *   member with `userId`).
   * - Freelancer context: returns the user's personal callbacks (organizationId IS NULL).
   *
   * Every order ends on the id, so a page never repeats or skips a callback
   * when several share a time.
   */
  async listForOwner(
    owner: CallbackOwnerFilter,
    options?: CallbackHistoryFilters & {
      page?: number;
      limit?: number;
      /**
       * `next`: the callbacks still to call first, soonest first, then the
       * rest of the history (the Callbacks screen's "Next to call");
       * `latest`: the latest scheduled first. Without one, soonest first.
       */
      sort?: "next" | "latest";
      /**
       * What the Callbacks screen shows beside each callback: the contact's
       * email, the call it came from and the lists that hold the contact.
       */
      includeContext?: boolean;
    },
  ): Promise<{
    data: CallbackTaskWithContext[];
    meta: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const { page = 1, limit = 20, sort, includeContext } = options || {};
    const where = callbackHistoryWhere(
      owner,
      options,
      await agentFilterExceptions(this.prisma, owner, options),
    );
    const skip = (page - 1) * limit;

    const find = (
      segment: Prisma.CallbackTaskWhereInput,
      orderBy: Prisma.CallbackTaskOrderByWithRelationInput[],
      segmentSkip: number,
      take: number,
    ) =>
      take > 0
        ? this.prisma.callbackTask.findMany({
            where: segment,
            // The worker's fencing token is not something a client may see.
            omit: { claimToken: true },
            include: {
              contact: {
                select: {
                  id: true,
                  name: true,
                  phoneNumber: true,
                  company: true,
                  ...(includeContext
                    ? { firstName: true, lastName: true, email: true }
                    : {}),
                },
              },
              campaignLead: {
                select: {
                  id: true,
                  campaignId: true,
                  campaign: { select: { id: true, name: true } },
                },
              },
              user: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  imageUrl: true,
                },
              },
            },
            orderBy,
            skip: segmentSkip,
            take,
          })
        : Promise.resolve([]);

    let total: number;
    let data: Awaited<ReturnType<typeof find>>;
    if (sort === "next") {
      // Two segments, each in its own order: what is still to call, then the
      // rest. The page is cut across them.
      const ascending: Prisma.CallbackTaskOrderByWithRelationInput[] = [
        { scheduledAt: "asc" },
        { id: "asc" },
      ];
      const open: Prisma.CallbackTaskWhereInput = {
        AND: [where, { status: { in: PENDING_CALLBACK_STATUSES } }],
      };
      const closed: Prisma.CallbackTaskWhereInput = {
        AND: [where, { status: { notIn: PENDING_CALLBACK_STATUSES } }],
      };
      const [openTotal, closedTotal] = await Promise.all([
        this.prisma.callbackTask.count({ where: open }),
        this.prisma.callbackTask.count({ where: closed }),
      ]);
      total = openTotal + closedTotal;
      const openTake = Math.max(0, Math.min(limit, openTotal - skip));
      const [openRows, closedRows] = await Promise.all([
        find(open, ascending, Math.min(skip, openTotal), openTake),
        find(
          closed,
          ascending,
          Math.max(0, skip - openTotal),
          limit - openTake,
        ),
      ]);
      data = [...openRows, ...closedRows];
    } else {
      const direction = sort === "latest" ? "desc" : "asc";
      [total, data] = await Promise.all([
        this.prisma.callbackTask.count({ where }),
        find(
          where,
          [{ scheduledAt: direction }, { id: direction }],
          skip,
          limit,
        ),
      ]);
    }

    let rows = data as CallbackTaskWithContext[];
    if (includeContext) {
      const callIds = [
        ...new Set(rows.flatMap((row) => (row.callId ? [row.callId] : []))),
      ];
      const [lists, calls] = await Promise.all([
        listsHoldingContacts(
          this.prisma,
          owner,
          rows.map((row) => row.contactId),
          options?.viewerMemberId,
        ),
        // The call each came from, only if the viewer may open it.
        callIds.length
          ? this.prisma.call.findMany({
              where: {
                id: { in: callIds },
                ...visibleCallWhere(owner, options?.viewerMemberId),
              },
              select: {
                id: true,
                direction: true,
                fromNumber: true,
                toNumber: true,
                createdAt: true,
              },
            })
          : Promise.resolve([]),
      ]);
      const visibleCalls = new Map(calls.map((call) => [call.id, call]));
      const now = (options?.clock ?? utcClock(new Date())).now;
      rows = rows.map((row) => ({
        ...row,
        call: (row.callId && visibleCalls.get(row.callId)) || null,
        lists: lists.get(row.contactId) ?? [],
        overdue:
          PENDING_CALLBACK_STATUSES.includes(row.status) &&
          row.scheduledAt < now,
      }));
    }

    return {
      data: rows,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * The counts above the Callbacks list, over every callback the filters
   * match — not one page. `tabs` ignore the tab being looked at, so each tab
   * says how many it holds; the rest count within it.
   */
  async summarizeHistory(
    owner: CallbackOwnerFilter,
    filters: CallbackHistoryFilters,
  ): Promise<CallbackHistorySummary> {
    const clock = filters.clock ?? utcClock(new Date());
    const { bucket, ...rest } = filters;
    const people = await agentFilterExceptions(this.prisma, owner, filters);
    const base = callbackHistoryWhere(owner, { ...rest, clock }, people);
    const scoped = bucket
      ? callbackHistoryWhere(owner, { ...filters, clock }, people)
      : base;
    const count = (
      where: Prisma.CallbackTaskWhereInput,
      within?: CallbackBucket,
    ) =>
      this.prisma.callbackTask.count({
        where: within
          ? { AND: [where, callbackBucketWhere(within, clock)] }
          : where,
      });

    const [all, overdue, today, upcoming, completed] = await Promise.all([
      count(base),
      count(base, "overdue"),
      count(base, "today"),
      count(base, "upcoming"),
      count(base, "completed"),
    ]);
    const [total, overdueIn, todayIn, upcomingIn] = bucket
      ? await Promise.all([
          count(scoped),
          count(scoped, "overdue"),
          count(scoped, "today"),
          count(scoped, "upcoming"),
        ])
      : [all, overdue, today, upcoming];

    return {
      tabs: { all, overdue, today, upcoming, completed },
      total,
      overdue: overdueIn,
      today: todayIn,
      upcoming: upcomingIn,
    };
  }

  /**
   * What the Callbacks filters offer: the values present in the callbacks
   * the viewer may see in the period, plus the lists they may see
   * (LIST-001). `users` is filled only when asked — for whoever runs the
   * workspace.
   */
  async historyFilterOptions(
    owner: CallbackOwnerFilter,
    filters: Pick<
      CallbackHistoryFilters,
      "userId" | "scheduledFrom" | "scheduledTo" | "viewerMemberId"
    >,
    options: { includeUsers: boolean },
  ): Promise<CallbackHistoryFilterOptions> {
    const where = callbackHistoryWhere(owner, {
      userId: filters.userId,
      scheduledFrom: filters.scheduledFrom,
      scheduledTo: filters.scheduledTo,
    });
    // The calls these callbacks came from that the viewer may open: a line
    // is offered once, however many calls went through it.
    const calls: Prisma.CallWhereInput = {
      AND: [
        { callbacks: { some: where } },
        visibleCallWhere(owner, filters.viewerMemberId),
      ],
    };

    const [
      userRows,
      agents,
      outLines,
      inLines,
      campaigns,
      companies,
      statuses,
      lists,
    ] = await Promise.all([
      options.includeUsers
        ? this.prisma.callbackTask.groupBy({ by: ["userId"], where })
        : Promise.resolve([]),
      this.agentsPlacing(owner, where, filters),
      this.prisma.call.groupBy({
        by: ["fromNumber"],
        where: { AND: [calls, outboundCallWhere] },
      }),
      this.prisma.call.groupBy({
        by: ["toNumber"],
        where: { AND: [calls, inboundCallWhere] },
      }),
      this.prisma.campaign.findMany({
        where: { leads: { some: { callbacks: { some: where } } } },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      this.prisma.contact.findMany({
        where: { callbacks: { some: where }, company: { not: null } },
        distinct: ["company"],
        select: { company: true },
        orderBy: { company: "asc" },
        take: HISTORY_OPTION_LIMIT,
      }),
      this.prisma.callbackTask.groupBy({ by: ["status"], where }),
      this.prisma.contactList.findMany({
        where: visibleListWhere(owner, filters.viewerMemberId),
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
    ]);

    const userIds = userRows.map((row) => row.userId);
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
      statuses: statuses.map((row) => row.status),
    };
  }

  /**
   * The workspace's AI voice agents that place one of `callbacks`
   * (`callbackAgentWhere`), by name. An agent deleted since stays: its
   * callbacks are still in the list.
   */
  private async agentsPlacing(
    owner: CallbackOwnerFilter,
    callbacks: Prisma.CallbackTaskWhereInput,
    scope: Pick<
      CallbackHistoryFilters,
      "userId" | "scheduledFrom" | "scheduledTo"
    >,
  ): Promise<{ id: string; name: string }[]> {
    // Past the limit an agent whose calls carry only people's callbacks may
    // be offered: one option too many, never a callback put on the wrong side.
    const people =
      (await personCallbacksOnAgentCalls(this.prisma, owner, scope)) ?? [];
    return this.prisma.aiVoiceAgent.findMany({
      where: {
        ...buildOwnershipFilter(owner),
        OR: [
          { callbacks: { some: callbacks } },
          {
            calls: {
              some: {
                call: {
                  is: {
                    callbacks: {
                      some: {
                        AND: [
                          callbacks,
                          { agentId: null, agentCallbackKind: null },
                          ...(people.length ? [{ id: { notIn: people } }] : []),
                        ],
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
  }

  /**
   * The callbacks one user still owes in a workspace, scheduled up to
   * `scheduledTo` — overdue ones included, soonest first. Campaign callbacks
   * are left out: when one comes due the campaign re-queues its lead, so a
   * manual call as well would reach the contact twice.
   */
  async listOwedByUser(
    owner: CallbackOwnerFilter,
    options: { scheduledTo: Date; limit: number },
  ): Promise<OwedCallback[]> {
    return this.prisma.callbackTask.findMany({
      where: {
        userId: owner.userId,
        organizationId: owner.organizationId ?? null,
        status: { in: [CallbackStatus.scheduled, CallbackStatus.due] },
        campaignLeadId: null,
        // A callback assigned to an AI voice agent is placed by the agent: a
        // person calling as well would reach the contact twice (CALL-013).
        agentCallbackKind: null,
        scheduledAt: { lte: options.scheduledTo },
      },
      select: {
        id: true,
        scheduledAt: true,
        note: true,
        contact: {
          select: {
            id: true,
            name: true,
            phoneNumber: true,
            company: true,
            timezone: true,
            deletedAt: true,
          },
        },
      },
      orderBy: { scheduledAt: "asc" },
      take: options.limit,
    });
  }

  /**
   * Which of `contactIds` have a callback still open in the workspace —
   * anyone's, whenever it is scheduled, campaign and voice agent ones
   * included, and one being placed right now: the next call to them is
   * already agreed.
   */
  async findContactsWithOpenCallback(
    workspace: { userId?: string; organizationId?: string | null },
    contactIds: string[],
  ): Promise<Set<string>> {
    if (contactIds.length === 0) return new Set();
    const rows = await this.prisma.callbackTask.findMany({
      where: {
        ...workspace,
        contactId: { in: contactIds },
        status: {
          in: [
            CallbackStatus.scheduled,
            CallbackStatus.due,
            CallbackStatus.in_progress,
          ],
        },
      },
      select: { contactId: true },
      distinct: ["contactId"],
    });
    const assigned = await this.prisma.pendingAction.findMany({
      where: {
        ...workspace,
        contactId: { in: contactIds },
        followUp: { is: { state: { notIn: ["resolved", "closed"] } } },
      },
      select: { contactId: true },
    });
    return new Set([
      ...rows.map((row) => row.contactId),
      ...assigned.flatMap((row) => (row.contactId ? [row.contactId] : [])),
    ]);
  }

  /**
   * Person and legacy agent callbacks that are due. Agent callbacks for a
   * handoff request are claimed apart, under a lease (`claimDueAgentCallbacks`).
   */
  async findDue(): Promise<CallbackTask[]> {
    return this.prisma.callbackTask.findMany({
      where: {
        status: CallbackStatus.scheduled,
        scheduledAt: { lte: new Date() },
        agentCallbackKind: null,
      },
      orderBy: { scheduledAt: "asc" },
    });
  }

  /**
   * Claims the agent callbacks that are due, plus any whose worker died
   * holding the lease (AGENT-021).
   *
   * One statement with `FOR UPDATE SKIP LOCKED`, so concurrent ticks split
   * the work. A reclaimed row keeps its `dialTries`: the service reconciles an
   * earlier try by its key before it would ever dial again.
   */
  claimDueAgentCallbacks(
    now: Date,
    leaseUntil: Date,
    limit: number,
  ): Promise<CallbackTask[]> {
    return this.prisma.$queryRaw<CallbackTask[]>`
      UPDATE "CallbackTask"
      SET "status" = 'in_progress'::"CallbackStatus",
          "claimToken" = ${randomUUID()}::uuid,
          "leaseExpiresAt" = (${leaseUntil}::timestamptz AT TIME ZONE 'UTC'),
          "attemptCount" = "attemptCount" + 1,
          "updatedAt" = (now() AT TIME ZONE 'UTC')
      WHERE "id" IN (
        SELECT "id"
        FROM "CallbackTask"
        WHERE "agentCallbackKind" IS NOT NULL
          AND ("followUpId" IS NULL OR "dispatchCommittedAt" IS NOT NULL OR EXISTS (
            SELECT 1 FROM "PendingActionFollowUp" f
            WHERE f."id" = "CallbackTask"."followUpId" AND f."mode" = 'automatic'
              AND f."state" IN ('scheduled', 'in_progress', 'waiting', 'recovering')
              AND f."expiresAt" > (${now}::timestamptz AT TIME ZONE 'UTC')
          ))
          AND (
            ("status" IN ('scheduled', 'due')
              AND "scheduledAt" <= (${now}::timestamptz AT TIME ZONE 'UTC')
              AND ("notBefore" IS NULL
                OR "notBefore" <= (${now}::timestamptz AT TIME ZONE 'UTC')))
            OR ("status" = 'in_progress'
              AND "leaseExpiresAt" < (${now}::timestamptz AT TIME ZONE 'UTC'))
          )
        ORDER BY "scheduledAt" ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING *
    `;
  }

  /**
   * Reserves the next dial key of a claimed agent callback. A reclaimed
   * reservation keeps the same try number, so its key stays the same.
   */
  async beginAgentDial(
    id: string,
    claimToken: string,
    now: Date,
    leaseUntil: Date,
  ): Promise<CallbackTask | null> {
    const where = {
      id,
      status: CallbackStatus.in_progress,
      claimToken,
      leaseExpiresAt: { gt: now },
    };
    const [row] = await this.prisma.callbackTask.updateManyAndReturn({
      where: { ...where, dialReservedAt: null },
      data: {
        dialTries: { increment: 1 },
        dialReservedAt: now,
        leaseExpiresAt: leaseUntil,
      },
    });
    return row ?? this.prisma.callbackTask.findFirst({ where });
  }

  /** Serialized with objective controls and source versions. Committed steps
   * remain recoverable even when a person pauses/closes the objective next. */
  async commitFollowUpDispatch(input: {
    callbackId: string;
    claimToken: string;
    followUpId: string;
    expectedRevision: number;
    agentId: string;
    meetingId?: string;
    meetingVersion?: number;
    contactUpdatedAt?: Date;
    to: string;
    placement: { agentCallId: string; callId: string };
    now: Date;
  }): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      if (input.meetingId)
        await tx.$queryRaw`SELECT "id" FROM "Meeting" WHERE "id" = ${input.meetingId}::uuid FOR UPDATE`;
      const seed = await tx.pendingActionFollowUp.findUnique({
        where: { id: input.followUpId },
        include: { handoff: true, action: true },
      });
      if (seed?.action.contactId)
        await tx.$queryRaw`SELECT "id" FROM "Contact" WHERE "id" = ${seed.action.contactId}::uuid FOR NO KEY UPDATE`;
      if (seed?.sourceType === "human_call_outcome") {
        if (seed.action.contactId)
          await tx.$queryRaw`SELECT "id" FROM "Contact" WHERE "id" = ${seed.action.contactId}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT "id" FROM "Call" WHERE "id" = ${seed.sourceId}::uuid FOR UPDATE`;
      }
      const automationId = seed?.handoff?.automationId ?? seed?.automationId;
      if (automationId)
        await tx.$queryRaw`SELECT "id" FROM "AiVoiceAgentAutomation" WHERE "id" = ${automationId}::uuid FOR UPDATE`;
      const objective = await lockFollowUp(tx, input.followUpId);
      // Read after the lock: an objective that expired while this waited for
      // it is not dispatched on the time the caller read before.
      const lockedAt = new Date();
      // A database wait must not carry an expired calling-window decision to the provider.
      if (lockedAt.getTime() - input.now.getTime() > 30_000) return false;
      if (
        !objective ||
        objective.revision !== input.expectedRevision ||
        objective.mode !== "automatic" ||
        !["scheduled", "in_progress", "waiting", "recovering"].includes(
          objective.state,
        ) ||
        objective.expiresAt <= lockedAt ||
        objective.agentId !== input.agentId
      )
        return false;
      const action = await tx.pendingAction.findUniqueOrThrow({
        where: { id: objective.pendingActionId },
      });
      // Everything below is read inside the objective's own workspace, as it
      // was persisted: an organization, or the owner's personal workspace —
      // whose rows all share a null organization with every other freelancer.
      const workspace = workspaceOf(action);
      const owned = buildOwnershipFilter(workspace);
      const handoff = objective.handoffId
        ? await tx.aiVoiceAgentHandoff.findUnique({
            where: { id: objective.handoffId },
          })
        : null;
      const human = objective.sourceType === "human_call_outcome";
      if (
        !human &&
        (!handoff ||
          handoff.requestStatus !== "pending" ||
          !isInWorkspace(workspace, handoff))
      )
        return false;
      const meeting = input.meetingId
        ? await tx.meeting.findFirst({
            where: {
              id: input.meetingId,
              ...owned,
              contactId: action.contactId!,
              scheduleVersion: input.meetingVersion,
              // A meeting that took place leaves nothing to reschedule.
              status: { not: "completed" },
            },
          })
        : null;
      const automation = await tx.aiVoiceAgentAutomation.findFirst({
        where: {
          id: automationId ?? "00000000-0000-0000-0000-000000000000",
          ...owned,
          enabled: true,
          agentId: input.agentId,
        },
      });
      const agent = await tx.aiVoiceAgent.findFirst({
        where: {
          id: input.agentId,
          ...owned,
          status: "active",
          deletedAt: null,
          providerAssistantId: { not: null },
          toolSecretHash: { not: null },
        },
      });
      const contact = await tx.contact.findFirst({
        where: {
          id: action.contactId!,
          ...owned,
          deletedAt: null,
          ...(input.contactUpdatedAt
            ? { updatedAt: input.contactUpdatedAt }
            : {}),
        },
      });
      // An organization's configuring and responsible members must still
      // belong to it; a personal workspace has one person, its owner.
      const members = workspace.organizationId
        ? await tx.organizationMembership.findMany({
            where: {
              organizationId: workspace.organizationId,
              userId: {
                in: [objective.configuredByUserId, objective.responsibleUserId],
              },
            },
            select: { userId: true },
          })
        : [{ userId: workspace.userId }];
      const user = await tx.user.findFirst({
        where: {
          id: objective.configuredByUserId,
          canCall: true,
          blockedAt: null,
        },
      });
      // The workspace's own list (CMP-005): an organization's, or the owner's.
      const onDnc = await tx.dNCEntry.findFirst({
        where: { ...owned, phoneNumber: input.to },
        select: { id: true },
      });
      if (
        (!human && !meeting) ||
        !automation ||
        !agent ||
        !contact ||
        !user ||
        onDnc ||
        ![objective.configuredByUserId, objective.responsibleUserId].every(
          (id) => members.some((member) => member.userId === id),
        )
      )
        return false;
      if (
        objective.activeCallbackId &&
        objective.activeCallbackId !== input.callbackId
      )
        return false;
      const callback = await tx.callbackTask.findFirst({
        where: {
          id: input.callbackId,
          followUpId: objective.id,
          handoffId: handoff?.id ?? null,
          agentId: input.agentId,
          claimToken: input.claimToken,
          status: "in_progress",
          leaseExpiresAt: { gt: input.now },
        },
      });
      if (!callback || callback.dispatchCommittedAt) return false;
      if (human) {
        const source = await tx.call.findFirst({
          where: {
            id: objective.sourceId,
            ...owned,
            userId: objective.responsibleUserId,
            contactId: action.contactId,
            outcomeRevision: objective.sourceRevision,
            OR: [{ source: null }, { source: { not: "ai_voice_agent" } }],
          },
        });
        const settings = automation.settings as {
          humanFollowUp?: { enabled?: boolean };
        } | null;
        const calendar = objective.calendarId
          ? await tx.calendar.findFirst({
              where: {
                id: objective.calendarId,
                ...owned,
                archivedAt: null,
              },
            })
          : null;
        if (
          !source ||
          !calendar ||
          settings?.humanFollowUp?.enabled !== true ||
          callback.sourceRevision !== objective.sourceRevision ||
          objective.objectiveType !== "book_meeting"
        )
          return false;
        // Other committed executions retain contact ownership even when a newer
        // source revision supersedes their objective.
        const active = await tx.callbackTask.findFirst({
          where: {
            id: { not: callback.id },
            ...owned,
            contactId: action.contactId!,
            dispatchCommittedAt: { not: null },
            agentCall: {
              is: {
                OR: [
                  {
                    status: {
                      in: ["created", "initiating", "ringing", "in_progress"],
                    },
                  },
                  { providerCallControlId: null, status: { not: "failed" } },
                ],
              },
            },
          },
        });
        if (
          active ||
          (await tx.campaignLead.count({
            where: {
              contactId: action.contactId!,
              campaign: owned,
              lockedBy: { not: null },
              status: { in: ["locked", "dialing", "in_call", "wrap_up"] },
            },
          }))
        )
          return false;
      }

      const dispatchCalendar = await tx.calendar.findFirst({
        where: {
          id:
            objective.calendarId ??
            handoff?.calendarId ??
            "00000000-0000-0000-0000-000000000000",
          ...owned,
        },
      });
      if (
        !(await automaticContactDispatchAvailable(tx, {
          workspace,
          contactId: action.contactId!,
          timezone: dispatchCalendar?.timezone ?? "UTC",
          now: input.now,
          callbackId: callback.id,
          agreed: callback.agentCallbackKind === "agreed",
          dailyLimit: 2,
        }))
      )
        return false;
      const firstAttempt = callback.objectiveAttempt === null;
      if (
        firstAttempt &&
        (objective.attemptCount >= objective.maxAttempts ||
          (callback.agentCallbackKind === "recovery" &&
            objective.recoveryCount >= objective.maxRecoveries))
      )
        return false;
      const placedRow = await tx.aiVoiceAgentCall.findFirst({
        where: {
          id: input.placement.agentCallId,
          callId: input.placement.callId,
          ...owned,
          userId: objective.configuredByUserId,
          agentId: input.agentId,
          ...(human ? { contactId: action.contactId } : {}),
          toNumber: input.to,
        },
      });
      if (!placedRow) return false;
      if (human)
        await tx.aiVoiceAgentCall.update({
          where: { id: placedRow.id },
          data: { calendarId: objective.calendarId },
        });
      // Claims can be reclaimed without locking the objective. Fence the write
      // itself, not just the preceding read, against that newer worker.
      const committed = await tx.callbackTask.updateMany({
        where: {
          id: callback.id,
          claimToken: input.claimToken,
          status: "in_progress",
          leaseExpiresAt: { gt: new Date() },
          dispatchCommittedAt: null,
        },
        data: {
          dispatchCommittedAt: input.now,
          objectiveAttempt:
            callback.objectiveAttempt ?? objective.attemptCount + 1,
          agentCallId: input.placement.agentCallId,
        },
      });
      if (committed.count !== 1) return false;
      const updated = await tx.pendingActionFollowUp.update({
        where: { id: objective.id },
        data: {
          state: "in_progress",
          reason: "dispatch_committed",
          activeCallbackId: callback.id,
          nextAction: "reconcile_call",
          nextActionAt: new Date(input.now.getTime() + 5 * 60_000),
          revision: { increment: 1 },
          lastActionAt: input.now,
          ...(firstAttempt
            ? {
                attemptCount: { increment: 1 },
                ...(callback.agentCallbackKind === "recovery"
                  ? { recoveryCount: { increment: 1 } }
                  : {}),
              }
            : {}),
        },
      });
      await appendFollowUpEvent(tx, updated, {
        key: `callback:${callback.id}:d${callback.dialTries}:dispatch`,
        kind: "dispatch_committed",
        actorType: "agent",
        actorId: input.agentId,
        evidence: {
          callbackId: callback.id,
          attempt: callback.objectiveAttempt ?? objective.attemptCount + 1,
        },
        at: input.now,
      });
      return true;
    });
  }

  /** The dial's commit point: still this worker's, still in its lease. */
  async holdsAgentClaim(
    id: string,
    claimToken: string,
    now: Date,
  ): Promise<boolean> {
    const count = await this.prisma.callbackTask.count({
      where: {
        id,
        status: CallbackStatus.in_progress,
        claimToken,
        leaseExpiresAt: { gt: now },
      },
    });
    return count === 1;
  }

  /** Ends a claimed agent callback, only while the claim is still this one. */
  async finishAgentCallback(
    id: string,
    claimToken: string,
    status: CallbackStatus,
    data: {
      reason?: string | null;
      lastError?: string | null;
      agentCallId?: string | null;
      now: Date;
    },
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const seed = await tx.callbackTask.findUnique({ where: { id } });
      if (seed?.followUpId) await lockFollowUp(tx, seed.followUpId);
      const { count } = await tx.callbackTask.updateMany({
        where: { id, status: CallbackStatus.in_progress, claimToken },
        data: {
          status,
          claimToken: null,
          leaseExpiresAt: null,
          ...(status === CallbackStatus.completed
            ? { completedAt: data.now }
            : {}),
          ...(data.reason ? { reason: data.reason } : {}),
          ...(data.lastError
            ? { lastError: data.lastError.slice(0, 2000) }
            : {}),
          ...(data.agentCallId ? { agentCallId: data.agentCallId } : {}),
        },
      });
      if (count && seed?.handoffId)
        await observeFollowUp(tx, seed.handoffId, {
          key: `callback:${id}:d${seed.dialTries}:finished:${status}`,
          kind: "callback_finished",
          evidence: { callbackId: id, status, reason: data.reason ?? null },
          at: data.now,
        });
      return count === 1;
    });
  }

  /** Hands a claimed agent callback back for later — a deferral. */
  async deferAgentCallback(
    id: string,
    claimToken: string,
    notBefore: Date,
    reason: string,
    unplaced = false,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const seed = await tx.callbackTask.findUnique({ where: { id } });
      if (seed?.followUpId) await lockFollowUp(tx, seed.followUpId);
      const { count } = await tx.callbackTask.updateMany({
        where: { id, status: CallbackStatus.in_progress, claimToken },
        data: {
          status: CallbackStatus.scheduled,
          claimToken: null,
          leaseExpiresAt: null,
          notBefore,
          reason,
          ...(unplaced
            ? { dialReservedAt: null, dispatchCommittedAt: null }
            : {}),
        },
      });
      if (count && seed?.handoffId)
        await observeFollowUp(tx, seed.handoffId, {
          key: `callback:${id}:d${seed.dialTries}:deferred:${reason}:${notBefore.getTime()}`,
          kind: "callback_deferred",
          evidence: {
            callbackId: id,
            reason,
            notBefore: notBefore.toISOString(),
          },
        });
      return count === 1;
    });
  }

  /** The agent callbacks of one handoff request, newest first. */
  listForHandoff(handoffId: string): Promise<CallbackTask[]> {
    return this.prisma.callbackTask.findMany({
      where: { handoffId },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Withdraws what a request still has scheduled, once the request no longer
   * needs it. A callback a worker is placing right now is left to its claim.
   */
  async cancelOpenForHandoff(
    handoffId: string,
    reason: string,
  ): Promise<number> {
    const { count } = await this.prisma.callbackTask.updateMany({
      where: {
        handoffId,
        status: { in: [CallbackStatus.scheduled, CallbackStatus.due] },
      },
      data: { status: CallbackStatus.cancelled, reason },
    });
    return count;
  }

  /** Whether the request has a callback still to be placed or being placed. */
  async hasOpenForHandoff(handoffId: string): Promise<boolean> {
    const count = await this.prisma.callbackTask.count({
      where: { handoffId, status: { in: OPEN_CALLBACK_STATUSES } },
    });
    return count > 0;
  }

  /**
   * Atomically claims an automated callback before it starts a billable call.
   * A retried scheduler tick therefore cannot place the same callback twice.
   */
  async claimScheduled(id: string): Promise<CallbackTask | null> {
    const [claimed] = await this.prisma.callbackTask.updateManyAndReturn({
      where: {
        id,
        status: CallbackStatus.scheduled,
        scheduledAt: { lte: new Date() },
      },
      data: {
        status: CallbackStatus.in_progress,
        attemptCount: { increment: 1 },
      },
    });
    return claimed ?? null;
  }

  /** Resolve an automated callback claim without touching an unclaimed row. */
  async updateClaimed(
    id: string,
    data: {
      status: CallbackStatus;
      completedAt?: Date;
    },
  ): Promise<CallbackTask | null> {
    const [updated] = await this.prisma.callbackTask.updateManyAndReturn({
      where: { id, status: CallbackStatus.in_progress },
      data,
    });
    return updated ?? null;
  }

  /** The equivalent CAS for callbacks that only become due for a human. */
  async markDueIfScheduled(id: string): Promise<CallbackTask | null> {
    const [updated] = await this.prisma.callbackTask.updateManyAndReturn({
      where: {
        id,
        status: CallbackStatus.scheduled,
        scheduledAt: { lte: new Date() },
      },
      data: { status: CallbackStatus.due },
    });
    return updated ?? null;
  }

  /**
   * Cancels a callback unless a worker is placing it right now. The status is
   * compared in the write itself: a claim taken after the caller read the row
   * is never overwritten, so a call already ringing cannot be followed by a
   * second one. Null when the row was being placed.
   *
   * With `ifStillAt`, only one that still waits for that time: null too when it
   * was called, finished or moved since.
   */
  async cancelUnlessBeingPlaced(
    id: string,
    owner: CallbackOwnerFilter,
    ifStillAt?: Date,
  ): Promise<CallbackTask | null> {
    const [cancelled] = await this.prisma.callbackTask.updateManyAndReturn({
      where: {
        id,
        ...callbackOwnerWhere(owner),
        followUpId: null,
        ...(ifStillAt
          ? {
              status: { in: WAITING_CALLBACK_STATUSES },
              scheduledAt: ifStillAt,
            }
          : { status: { not: CallbackStatus.in_progress } }),
      },
      data: { status: CallbackStatus.cancelled },
    });
    return cancelled ?? null;
  }

  /**
   * Moves an agent callback only while its status still matches the read —
   * compare-and-set, like `beginAgentDial`. A new time is a new dial:
   * the dial and claim state start over, so the next try draws
   * keys of its own. Null when the status changed in the meantime, or the time
   * did and `ifStillAt` names the one it had to be at.
   */
  async rescheduleAgentCallback(
    id: string,
    scheduledAt: Date,
    expectedStatus: CallbackStatus,
    recordAgreedReceipt = false,
    owner?: CallbackOwnerFilter,
    ifStillAt?: Date,
  ): Promise<CallbackTask | null> {
    return this.prisma.$transaction(async (tx) => {
      const seed = await tx.callbackTask.findUnique({
        where: { id, ...(owner && callbackOwnerWhere(owner)) },
      });
      if (!seed) return null;
      // An agreed time has a receipt; moving it must record the new one.
      if (
        !recordAgreedReceipt &&
        seed?.agentCallbackKind === "agreed" &&
        seed.handoffId &&
        seed.callId
      )
        return null;
      // The receipt below records a meeting action: meeting before objective.
      if (
        recordAgreedReceipt &&
        seed?.agentCallbackKind === "agreed" &&
        seed.handoffId &&
        seed.callId
      )
        await lockAgreedCallbackMeeting(tx, seed.handoffId);
      const objective = seed?.followUpId
        ? await lockFollowUp(tx, seed.followUpId)
        : null;
      if (
        objective &&
        (objective.mode !== "automatic" ||
          ["paused", "blocked", "resolved", "closed"].includes(objective.state))
      )
        return null;
      const [moved] = await tx.callbackTask.updateManyAndReturn({
        where: {
          id,
          ...(owner && { ...callbackOwnerWhere(owner), followUpId: null }),
          agentCallbackKind: { not: null },
          dispatchCommittedAt: null,
          status: expectedStatus,
          ...(expectedStatus === "completed" ? { followUpId: null } : {}),
          ...(ifStillAt && { scheduledAt: ifStillAt }),
        },
        data: {
          scheduledAt,
          status: CallbackStatus.scheduled,
          completedAt: null,
          attemptCount: 0,
          notBefore: null,
          dialTries: 0,
          dialReservedAt: null,
          claimToken: null,
          leaseExpiresAt: null,
          reason: null,
        },
      });
      if (moved?.handoffId)
        await observeFollowUp(tx, moved.handoffId, {
          key: `callback:${id}:rescheduled:${scheduledAt.getTime()}`,
          kind: "callback_agreed",
          evidence: {
            callbackId: id,
            scheduledAt: scheduledAt.toISOString(),
            timingBasis: "agreed",
          },
        });
      if (moved && recordAgreedReceipt)
        await recordAgreedCallbackAction(tx, moved);
      return moved ?? null;
    });
  }

  async completeUnlessBeingPlaced(
    id: string,
    owner: CallbackOwnerFilter,
  ): Promise<CallbackTask | null> {
    const [completed] = await this.prisma.callbackTask.updateManyAndReturn({
      where: {
        id,
        ...callbackOwnerWhere(owner),
        followUpId: null,
        status: {
          notIn: [CallbackStatus.in_progress, CallbackStatus.completed],
        },
      },
      data: { status: CallbackStatus.completed, completedAt: new Date() },
    });
    return (
      completed ??
      this.prisma.callbackTask.findFirst({
        where: {
          id,
          ...callbackOwnerWhere(owner),
          followUpId: null,
          status: CallbackStatus.completed,
        },
      })
    );
  }

  async rescheduleHumanCallback(
    id: string,
    owner: CallbackOwnerFilter,
    scheduledAt: Date,
    expectedStatus: CallbackStatus,
    ifStillAt?: Date,
  ): Promise<CallbackTask | null> {
    const [moved] = await this.prisma.callbackTask.updateManyAndReturn({
      where: {
        id,
        ...callbackOwnerWhere(owner),
        agentCallbackKind: null,
        followUpId: null,
        status: expectedStatus,
        ...(ifStillAt && { scheduledAt: ifStillAt }),
      },
      data: {
        scheduledAt,
        status: CallbackStatus.scheduled,
        completedAt: null,
        attemptCount: 0,
      },
    });
    return moved ?? null;
  }

  async updateStatus(
    id: string,
    status: CallbackStatus,
    completedAt?: Date,
  ): Promise<CallbackTask> {
    return this.prisma.callbackTask.update({
      where: { id },
      data: { status, ...(completedAt ? { completedAt } : {}) },
    });
  }

  async update(
    id: string,
    data: Partial<
      Pick<
        CallbackTask,
        | "scheduledAt"
        | "note"
        | "status"
        | "completedAt"
        | "attemptCount"
        | "notBefore"
        | "dialTries"
        | "dialReservedAt"
        | "claimToken"
        | "leaseExpiresAt"
        | "reason"
      >
    >,
  ): Promise<CallbackTask> {
    return this.prisma.callbackTask.update({ where: { id }, data });
  }

  async findByCampaignLead(campaignLeadId: string): Promise<CallbackTask[]> {
    return this.prisma.callbackTask.findMany({
      where: { campaignLeadId },
      orderBy: { scheduledAt: "desc" },
    });
  }

  async findByContact(contactId: string): Promise<CallbackTask[]> {
    return this.prisma.callbackTask.findMany({
      where: { contactId },
      orderBy: { scheduledAt: "desc" },
    });
  }
}
