import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  BadRequestException,
} from "@nestjs/common";
import {
  CurrentUser,
  CurrentUserData,
  createOwnershipContext,
} from "@ringee/platform";
import { CallbackService } from "@ringee/services";
import {
  CallbackStatus,
  utcClock,
  type CallbackBucket,
  type CallbackHistoryFilters,
} from "@ringee/database";
import {
  historyViewer,
  optionalAgentFilter,
  optionalChoice,
  optionalInstant,
  optionalText,
  optionalUuid,
} from "./history.query";
import { parsePagination } from "./public-api.query";

/** The query parameters of the callback list and its summary. */
interface CallbackListQuery {
  status?: string;
  page?: string;
  limit?: string;
  userId?: string;
  search?: string;
  line?: string;
  campaignId?: string;
  listId?: string;
  company?: string;
  callbackId?: string;
  /** An AI voice agent's id, `any` or `none` (people's callbacks). */
  agentId?: string;
  dateFrom?: string;
  dateTo?: string;
  bucket?: string;
  dayStart?: string;
  dayEnd?: string;
  sort?: string;
  include?: string;
}

const CALLBACK_STATUSES = Object.values(CallbackStatus) as CallbackStatus[];
const CALLBACK_BUCKETS: readonly CallbackBucket[] = [
  "overdue",
  "today",
  "upcoming",
  "completed",
];
/** A calendar day is 23 to 25 hours long; a little slack for the bounds. */
const MAX_DAY_MS = 26 * 60 * 60 * 1000;

/**
 * The callback list's filters, checked: whose callbacks (`historyViewer` — a
 * member is always narrowed to themselves), who places them (an AI voice
 * agent, any, or a person), a search, a line, a campaign, a list, a company,
 * a status, a date range, a tab and the viewer's day.
 */
function callbackHistoryFilters(
  user: CurrentUserData,
  query: CallbackListQuery,
): CallbackHistoryFilters {
  const viewer = historyViewer(user, query.userId);
  const now = new Date();
  const dayStart = optionalInstant(query.dayStart, "dayStart");
  const dayEnd = optionalInstant(query.dayEnd, "dayEnd");
  if (!dayStart !== !dayEnd)
    throw new BadRequestException("dayStart and dayEnd go together");
  if (
    dayStart &&
    dayEnd &&
    (dayEnd <= dayStart || dayEnd.getTime() - dayStart.getTime() > MAX_DAY_MS)
  )
    throw new BadRequestException("dayStart and dayEnd must bound one day");

  return {
    userId: viewer.userId,
    viewerMemberId: viewer.viewerMemberId,
    status: optionalChoice(query.status, "status", CALLBACK_STATUSES),
    search: optionalText(query.search, "search", 100),
    line: optionalText(query.line, "line", 32),
    campaignId: optionalUuid(query.campaignId, "campaignId"),
    listId: optionalUuid(query.listId, "listId"),
    company: optionalText(query.company, "company"),
    callbackId: optionalUuid(query.callbackId, "callbackId"),
    aiAgent: optionalAgentFilter(query.agentId),
    scheduledFrom: optionalInstant(query.dateFrom, "dateFrom"),
    scheduledTo: optionalInstant(query.dateTo, "dateTo"),
    bucket: optionalChoice(query.bucket, "bucket", CALLBACK_BUCKETS),
    // Overdue is measured on the server's clock; only "today" needs the
    // viewer's own day.
    clock: dayStart && dayEnd ? { now, dayStart, dayEnd } : utcClock(now),
  };
}

interface CreateCallbackBody {
  contactId: string;
  scheduledAt: string;
  note?: string;
  callId?: string;
}

@Controller("callbacks")
export class CallbackController {
  constructor(private readonly callbackService: CallbackService) {}

  /**
   * List callbacks visible to the current ownership context.
   * - Freelancer (no activeOrgId): personal callbacks only.
   * - Organization admin: every callback in the organization, or one
   *   member's with `userId`.
   * - Organization member: only their own (`resolveMemberFilter`), whatever
   *   `userId` they send.
   *
   * The Callbacks screen also searches, filters (number, campaign, list,
   * company, the AI voice agent that places it — `agentId`, `any` or
   * `none`), picks a tab (`bucket`) against the viewer's own day
   * (`dayStart`/`dayEnd`, which only the browser knows), orders "Next to
   * call" (`sort=next`) and asks for each callback's context
   * (`include=context`).
   */
  @Get()
  async listCallbacks(
    @CurrentUser() user: CurrentUserData,
    @Query() query: CallbackListQuery = {},
  ) {
    const ctx = createOwnershipContext(user);
    const { page, limit } = parsePagination(query.page, query.limit, {
      maxLimit: 100,
    });
    return this.callbackService.listForOwner(ctx, {
      ...callbackHistoryFilters(user, query),
      page: page ?? 1,
      limit: limit ?? 20,
      sort: optionalChoice(query.sort, "sort", ["next", "latest"] as const),
      includeContext: query.include === "context",
    });
  }

  /**
   * The counts above the Callbacks list, over every callback the filters
   * match: how many each tab holds, and within the chosen one how many are
   * overdue, due today and upcoming.
   */
  @Get("summary")
  async summary(
    @CurrentUser() user: CurrentUserData,
    @Query() query: CallbackListQuery = {},
  ) {
    return this.callbackService.summarizeHistory(
      createOwnershipContext(user),
      callbackHistoryFilters(user, query),
    );
  }

  /**
   * What the Callbacks filters offer: the people, AI voice agents, numbers,
   * campaigns, companies and statuses in the callbacks the caller may see in
   * the period, and the lists they may see. A member is offered only what is
   * in their own callbacks, and no other people.
   */
  @Get("filter-options")
  async filterOptions(
    @CurrentUser() user: CurrentUserData,
    @Query("dateFrom") dateFrom?: string,
    @Query("dateTo") dateTo?: string,
  ) {
    const viewer = historyViewer(user);
    return this.callbackService.historyFilterOptions(
      createOwnershipContext(user),
      {
        userId: viewer.userId,
        viewerMemberId: viewer.viewerMemberId,
        scheduledFrom: optionalInstant(dateFrom, "dateFrom"),
        scheduledTo: optionalInstant(dateTo, "dateTo"),
      },
      { includeUsers: viewer.seesTeam },
    );
  }

  /**
   * Schedule a standalone callback against a contact (optionally from a call).
   * Campaign-bound callbacks are created from the dialer's disposition flow,
   * not this endpoint.
   */
  @Post()
  async create(
    @CurrentUser() user: CurrentUserData,
    @Body() body: CreateCallbackBody,
  ) {
    if (!body.contactId) {
      throw new BadRequestException("contactId is required");
    }
    if (!body.scheduledAt) {
      throw new BadRequestException("scheduledAt is required");
    }

    const scheduledAt = new Date(body.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new BadRequestException("scheduledAt must be a valid ISO date");
    }
    if (scheduledAt.getTime() <= Date.now()) {
      throw new BadRequestException("scheduledAt must be in the future");
    }

    const ctx = createOwnershipContext(user);
    return this.callbackService.scheduleFromContact({
      userId: ctx.userId,
      organizationId: ctx.organizationId ?? null,
      contactId: body.contactId,
      callId: body.callId ?? null,
      scheduledAt,
      note: body.note,
    });
  }

  @Patch(":id/cancel")
  async cancel(@CurrentUser() user: CurrentUserData, @Param("id") id: string) {
    await this.callbackService.findOwnedById(id, createOwnershipContext(user));
    return this.callbackService.cancel(id);
  }

  @Patch(":id/complete")
  async complete(
    @CurrentUser() user: CurrentUserData,
    @Param("id") id: string,
  ) {
    await this.callbackService.findOwnedById(id, createOwnershipContext(user));
    return this.callbackService.markCompleted(id);
  }

  @Patch(":id/reschedule")
  async reschedule(
    @CurrentUser() user: CurrentUserData,
    @Param("id") id: string,
    @Body() body: { scheduledAt: string },
  ) {
    await this.callbackService.findOwnedById(id, createOwnershipContext(user));

    const scheduledAt = new Date(body.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new BadRequestException("scheduledAt must be a valid ISO date");
    }
    if (scheduledAt.getTime() <= Date.now()) {
      throw new BadRequestException("scheduledAt must be in the future");
    }

    return this.callbackService.reschedule(id, scheduledAt);
  }
}
