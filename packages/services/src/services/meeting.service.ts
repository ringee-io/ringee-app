import {
  forwardRef,
  Inject,
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  Logger,
} from "@nestjs/common";
import {
  MeetingRepository,
  MeetingAutomationAction,
  CallRepository,
  Meeting,
  MeetingAttendanceInput,
  MeetingAttendanceOutcome,
  MeetingEmailDeliveryRepository,
  MeetingEmailDeliveryStatus,
  MeetingEmailKind,
  MeetingExternalSyncStatus,
  MeetingMoveOutcome,
  MeetingStatus,
  CallOutcome,
  Call,
  OrganizationRepository,
  ReminderSubjectType,
} from "@ringee/database";
import { automationAdmissionFilter } from "./voice-agents/automations/automation-access";
import { OwnershipContext, workspaceOf } from "@ringee/platform";
import {
  CalendarService,
  ResolvedCalendar,
  validateMeetingDurationMinutes,
  RINGEE_CALENDAR_TITLE_PREFIX,
} from "./calendar.service";
import { CrmCallLogService } from "./crm/crm-call-log.service";
import { CrmMeetingSyncService } from "./crm/crm-meeting-sync.service";
import { ReminderService } from "./reminders/reminder.service";
import { zonedClock } from "./reminders/reminder-call-schedule";
import { ContactRepository } from "@ringee/database";
import { CustomIntegrationOutboundService } from "./custom-integrations/custom-integration-outbound.service";
import { buildMeetingEventData } from "./custom-integrations/custom-integration-event-builders";
import { PendingActionService } from "./ai-pipeline/pending-action.service";
import { PipelineFanoutService } from "./ai-pipeline";
import { ContactService } from "./contact.service";
import {
  DispositionService,
  isCallOutcome,
} from "./outbound/disposition.service";
import { captureJourneyException } from "./analytics/journey-exceptions";

/** How far apart a failing automation-action repair is retried. */
const MAINTENANCE_RETRY_MIN_MS = 60_000;
const MAINTENANCE_RETRY_MAX_MS = 30 * 60_000;

@Injectable()
export class MeetingService {
  private readonly logger = new Logger(MeetingService.name);

  constructor(
    private readonly meetingRepo: MeetingRepository,
    private readonly callRepo: CallRepository,
    private readonly calendarService: CalendarService,
    private readonly crmMeetingSync: CrmMeetingSyncService,
    @Inject(forwardRef(() => ReminderService))
    private readonly reminderService: ReminderService,
    private readonly contactRepo: ContactRepository,
    private readonly customIntegrationOutbound: CustomIntegrationOutboundService,
    private readonly pipelineFanout: PipelineFanoutService,
    private readonly crmCallLog: CrmCallLogService,
    private readonly contactService: ContactService,
    private readonly dispositions: DispositionService,
    private readonly emailDeliveries: MeetingEmailDeliveryRepository,
    private readonly organizations: OrganizationRepository,
    private readonly pendingActions: PendingActionService,
  ) {}

  /** Scheduled by Temporal every five minutes. Ringee changes are published
   * first; only settled versions accept subsequent edits from Google. */
  async syncGoogleCalendars(): Promise<void> {
    const now = Date.now();
    const range = {
      start: new Date(now - 30 * 86_400_000),
      end: new Date(now + 365 * 86_400_000),
    };
    let afterCalendarId: string | undefined;
    let failures = 0;
    for (;;) {
      const calendars =
        await this.calendarService.listGoogleConnectedCalendars(
          afterCalendarId,
        );
      if (!calendars.length) break;
      for (const calendar of calendars) {
        afterCalendarId = calendar.id;
        const ctx = workspaceOf(calendar);
        try {
          const resolved = await this.calendarService.resolveCalendar(ctx, {
            calendarId: calendar.id,
            allowArchived: true,
          });
          let afterMeetingId: string | undefined;
          for (;;) {
            const meetings = await this.meetingRepo.listForCalendarSync(
              ctx,
              resolved.scope,
              range,
              afterMeetingId,
            );
            if (!meetings.length) break;
            for (const meeting of meetings) {
              afterMeetingId = meeting.id;
              try {
                if (
                  meeting.status === "cancelled" ||
                  !meeting.externalEventId ||
                  meeting.externalSyncStatus !== "synced"
                ) {
                  await this.retryExternalSync(ctx, meeting.id);
                } else {
                  await this.pullExternalMeetingChange(ctx, meeting);
                }
              } catch {
                failures += 1;
                this.logger.warn(
                  `Calendar synchronization failed for meeting ${meeting.id}`,
                );
              }
            }
          }
          if (!calendar.archivedAt)
            await this.calendarService.refreshExternalEvents(
              ctx,
              resolved,
              range.start,
              range.end,
            );
        } catch {
          failures += 1;
          this.logger.warn(
            `Calendar synchronization failed for calendar ${calendar.id}`,
          );
        }
      }
    }
    if (failures)
      throw new Error(
        `Calendar synchronization: ${failures} operations need retry`,
      );
  }

  private async pullExternalMeetingChange(
    ctx: OwnershipContext,
    meeting: Meeting,
  ): Promise<void> {
    const event = await this.calendarService.readExternalMeetingEvent(
      ctx,
      meeting,
    );
    if (!event) return;
    const bounds = event.deleted
      ? null
      : this.calendarService.externalEventBounds(event);
    if (!event.deleted && !bounds)
      throw new Error("Invalid external meeting time");
    const scheduleChanged =
      event.deleted ||
      bounds?.start.getTime() !== meeting.scheduledAt.getTime() ||
      (bounds &&
        Math.ceil((bounds.end.getTime() - bounds.start.getTime()) / 60_000) !==
          meeting.duration);
    const title = event.title.startsWith(RINGEE_CALENDAR_TITLE_PREFIX)
      ? event.title.slice(RINGEE_CALENDAR_TITLE_PREFIX.length)
      : event.title;
    const duration = bounds
      ? Math.ceil((bounds.end.getTime() - bounds.start.getTime()) / 60_000)
      : meeting.duration;
    // Location is not read back: Ringee never writes it to the event, and the
    // event's location is its Meet link first, so importing it would revert
    // a location edited in Ringee on the next run.
    if (
      !event.deleted &&
      bounds?.start.getTime() === meeting.scheduledAt.getTime() &&
      duration === meeting.duration &&
      title === (meeting.title ?? "Meeting via Ringee")
    )
      return;
    const updated = await this.meetingRepo.applyExternalCalendarChange(
      ctx,
      meeting,
      {
        cancelled: event.deleted,
        scheduledAt: bounds?.start,
        duration,
        title,
        scheduleChanged: !!scheduleChanged,
      },
    );
    if (!updated) return;
    if (event.deleted) {
      await this.reminderService.cancelForSubject(
        ReminderSubjectType.meeting,
        meeting.id,
      );
      await this.reminderService.cancelMeetingCalls(
        meeting.id,
        "external_calendar_cancelled",
      );
    } else if (scheduleChanged) {
      // The event is already at this time; afterMove only replans reminders
      // because applyExternalCalendarChange kept the external state synced.
      await this.afterMove(ctx, updated);
    }
  }

  private async enqueueMeetingCreated(meeting: Meeting): Promise<void> {
    const ctx = {
      userId: meeting.userId,
      organizationId: meeting.organizationId,
    };
    const contact = await this.contactRepo.findById(meeting.contactId);
    void this.customIntegrationOutbound.enqueue({
      ctx,
      eventEnum: "meeting_created",
      subjectId: meeting.id,
      data: buildMeetingEventData(meeting, contact),
    });
  }

  /** `changed`: the write moved the outcome or its note (`recordOutcome`). */
  private async enqueueOutcomeUpdated(
    call: Call,
    changed: boolean,
    meetingUrl?: string | null,
  ): Promise<void> {
    // AI Pipeline: fan out the finalized outcome to enabled pipelines (counters
    // + Layer 1 rule actions). Fire-and-forget; never blocks the outcome write.
    this.pipelineFanout.handleCallFinalized(call.id);

    // CRM: fold the finalized outcome + notes + duration (+ meeting link, when
    // a meeting was booked) into the held call-log note and push it now.
    void this.crmCallLog
      .enqueueOutcomeUpdate(call.id, { meetingUrl: meetingUrl ?? null })
      .catch((err: Error) =>
        this.logger.warn(
          `crm outcome update failed for call ${call.id}: ${err.message}`,
        ),
      );

    // Custom Integrations only hear of a change: saving the same disposition
    // again — a retried request, a second meeting on a booked call — is not a
    // new outcome.
    if (changed)
      void this.customIntegrationOutbound.enqueueCallOutcomeUpdated(call);
  }

  private ensureOrganization(ctx: OwnershipContext): void {
    if (!ctx.organizationId) {
      throw new ForbiddenException("Meetings require an organization");
    }
  }

  async createMeeting(
    ctx: OwnershipContext & { memberScopeUserId?: string },
    dto: {
      contactId: string;
      callId?: string;
      title?: string;
      scheduledAt: string;
      duration?: number;
      location?: string;
      notes?: string;
      attendeeEmail?: string;
      calendarProvider?: "google" | "microsoft";
      /**
       * Legacy external destination override, kept so an AI agent configured
       * before Ringee calendars existed keeps pushing events to the Google
       * account it was pointed at. It never selects which calendar is booked.
       */
      calendarIntegrationId?: string | null;
      /**
       * Which Ringee calendar to book on. Omitted means the workspace's global
       * calendar, which is what every existing consumer gets.
       */
      calendarId?: string | null;
      /**
       * A calendar the caller already resolved. Booking paths that offered
       * times from a calendar pass the same resolution back here, so the times
       * offered and the row written can never come from two different ones.
       */
      resolvedCalendar?: ResolvedCalendar;
      requireAvailableSlot?: boolean;
      /**
       * IANA zone used to validate a human-picked Ringee availability slot.
       * Defaults to the resolved calendar's own zone.
       */
      bookingTimeZone?: string;
      /** Voice-agent call claimed atomically with this protected booking. */
      agentCallId?: string;
      expectedQualificationUpdatedAt?: Date;
      expectedQualificationResult?: object | null;
      actorAgentId?: string;
      /**
       * The member the meeting is with. Omitted, it is whoever is booking —
       * "the member who scheduled it is proposed automatically" (CAL-003). The
       * caller has checked a member it names belongs to the workspace.
       */
      responsibleUserId?: string | null;
    },
  ): Promise<Meeting> {
    if (typeof dto.scheduledAt !== "string" || !dto.scheduledAt.trim()) {
      throw new BadRequestException(
        "scheduledAt must be a valid date and time.",
      );
    }
    let scheduledAt: Date;
    try {
      scheduledAt = new Date(dto.scheduledAt);
    } catch {
      throw new BadRequestException(
        "scheduledAt must be a valid date and time.",
      );
    }
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new BadRequestException(
        "scheduledAt must be a valid date and time.",
      );
    }
    const duration = validateMeetingDurationMinutes(dto.duration ?? 30);

    // The contact and call a meeting links must be the workspace's own: the
    // meeting would expose them, and booking marks the call meeting_booked.
    const contact = await this.contactRepo.findByIdForOwner(ctx, dto.contactId);
    if (!contact) throw new NotFoundException("Contact not found");
    const linkedCall = dto.callId
      ? await this.callRepo.findByIdForOwner(ctx, dto.callId, {
          filterUserId: ctx.memberScopeUserId,
        })
      : null;
    if (dto.callId && !linkedCall) {
      throw new NotFoundException("Call not found");
    }
    // A meeting booked on a call is with the person that call was with: the
    // call is marked meeting_booked and its history names the meeting.
    if (linkedCall?.contactId && linkedCall.contactId !== contact.id) {
      throw new BadRequestException("That call was with another contact.");
    }

    // Which calendar this booking belongs to is decided here, on the server,
    // from the caller's workspace — so every consumer that names none keeps
    // landing on the global calendar, and a named one is verified before it can
    // be booked against.
    const resolvedCalendar =
      dto.resolvedCalendar ??
      (await this.calendarService.resolveCalendar(ctx, {
        calendarId: dto.calendarId,
        fallbackIntegrationId: dto.calendarIntegrationId,
      }));
    const bookingTimeZone = dto.bookingTimeZone ?? resolvedCalendar.timezone;

    try {
      new Intl.DateTimeFormat("en-US", {
        timeZone: bookingTimeZone,
      }).format(scheduledAt);
    } catch {
      throw new BadRequestException(
        `"${bookingTimeZone}" is not a valid time zone.`,
      );
    }

    const meetingData = {
      contactId: dto.contactId,
      callId: dto.callId,
      title: dto.title,
      scheduledAt,
      duration,
      location: dto.location,
      notes: dto.notes,
      calendarId: resolvedCalendar.calendar.id,
      agentCallId: dto.agentCallId,
      expectedQualificationUpdatedAt: dto.expectedQualificationUpdatedAt,
      expectedQualificationResult: dto.expectedQualificationResult,
      actorAgentId: dto.actorAgentId,
      responsibleUserId: dto.responsibleUserId ?? ctx.userId,
      leadEmail: normalizeEmail(dto.attendeeEmail),
    };
    let availabilityRuleId: string | null = null;
    if (dto.requireAvailableSlot) {
      const dateParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: bookingTimeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(meetingData.scheduledAt);
      const read = (type: string) =>
        dateParts.find((part) => part.type === type)?.value ?? "";
      const date = `${read("year")}-${read("month")}-${read("day")}`;
      const slots = await this.calendarService.getBookableSlotsForCalendar(
        ctx,
        resolvedCalendar,
        {
          date,
          timeZone: bookingTimeZone,
          durationMinutes: meetingData.duration,
        },
      );
      const exactSlot = slots.find(
        (slot) =>
          new Date(slot.start).getTime() === meetingData.scheduledAt.getTime(),
      );
      if (!exactSlot) {
        throw new ConflictException("That time is no longer available.");
      }
      availabilityRuleId = exactSlot.availabilityRuleId;
    }

    const meeting = dto.requireAvailableSlot
      ? await this.meetingRepo.createIfAvailable(
          ctx,
          meetingData,
          {
            ...resolvedCalendar.scope,
            expectedCalendarUpdatedAt: resolvedCalendar.calendar.updatedAt,
          },
          availabilityRuleId,
        )
      : await this.meetingRepo.create(ctx, meetingData);
    if (!meeting) {
      throw new ConflictException("That time is no longer available.");
    }

    // Auto-set call outcome to meeting_booked if linked to a call. Fold the
    // fanout in below, AFTER the calendar event, so the Meet link makes it into
    // the same call-log note.
    let booked: { call: Call; changed: boolean } | null = null;
    if (linkedCall) {
      booked = await this.callRepo.recordOutcome(
        linkedCall.id,
        CallOutcome.meeting_booked,
      );
    }

    // Custom Integrations: meeting.created (independent of outcome)
    await this.enqueueMeetingCreated(meeting);

    // Best-effort: push to this calendar's external destination. The booking
    // above is already confirmed in Ringee and stays confirmed whatever happens
    // here; the outcome is recorded on the meeting so the UI can tell a pending
    // or failed external event from a synced one, and a retry can pick it up.
    const sync = await this.calendarService.syncMeetingToExternalCalendar(
      ctx,
      meeting,
      {
        destination: resolvedCalendar.destination,
        title: dto.title || "Meeting via Ringee",
        attendeeEmail: dto.attendeeEmail,
        provider: dto.calendarProvider,
      },
    );
    const calendarResult =
      sync.status === MeetingExternalSyncStatus.synced && sync.externalEventId
        ? { externalEventId: sync.externalEventId, meetLink: sync.meetLink }
        : null;
    if (calendarResult) {
      this.logger.log(
        `Synced meeting ${meeting.id} to external calendar: ${calendarResult.externalEventId}`,
      );
    }

    // Now that we have the Meet link, fan out the meeting_booked outcome so the
    // call-log note carries the join URL alongside the disposition.
    if (booked) {
      await this.enqueueOutcomeUpdated(
        booked.call,
        booked.changed,
        calendarResult?.meetLink ?? null,
      );
    }

    // Best-effort: sync to active CRM integrations
    try {
      await this.crmMeetingSync.enqueueMeetingSync(ctx, meeting, {
        calendarProvider: dto.calendarProvider ?? null,
        calendarEventId: calendarResult?.externalEventId ?? null,
        meetingUrl: calendarResult?.meetLink ?? null,
        attendeeEmail: dto.attendeeEmail ?? null,
      });
    } catch (err) {
      this.logger.debug(
        `Skipped CRM meeting sync for meeting ${meeting.id}: ${(err as Error).message}`,
      );
    }

    // Best-effort: schedule reminders (-15min, -5min email by default)
    try {
      await this.reminderService.scheduleForSubject({
        subjectType: ReminderSubjectType.meeting,
        subjectId: meeting.id,
        userId: meeting.userId,
        organizationId: meeting.organizationId,
        fireAt: meeting.scheduledAt,
      });
    } catch (err) {
      this.logger.debug(
        `Skipped reminder scheduling for meeting ${meeting.id}: ${(err as Error).message}`,
      );
    }

    // Best-effort: the reminder calls its calendar's policy owes the lead
    // (AGENT-019). The booking stands whatever happens here.
    try {
      await this.reminderService.planMeetingCalls(meeting);
    } catch (err) {
      this.logger.warn(
        `Could not plan reminder calls for meeting ${meeting.id}: ${(err as Error).message}`,
      );
      captureJourneyException(err, {
        component: MeetingService.name,
        operation: "booking.plan_confirmations",
        journeyStep: "meeting_booking",
        severity: "warning",
        workspace: ctx,
        userId: ctx.userId,
        correlation: { meeting: meeting.id },
      });
    }

    // `createCalendarEvent` persists these fields after Ringee creates the
    // meeting. Reflect them in this response as well so tool callers receive
    // the Meet/Teams link without needing a second read.
    // Cancelled while its event was being created, the booking caller gets
    // the meeting as it is now — not a scheduled meeting with a deleted link.
    return calendarResult
      ? {
          ...meeting,
          externalEventId: calendarResult.externalEventId,
          externalSyncStatus: MeetingExternalSyncStatus.synced,
          location: calendarResult.meetLink ?? meeting.location,
        }
      : { ...meeting, ...sync.cancelled, externalSyncStatus: sync.status };
  }

  async getMeetingById(
    ctx: OwnershipContext & {
      memberScopeUserId?: string;
      credential?: unknown;
    },
    id: string,
  ): Promise<Meeting> {
    if (ctx.credential || ctx.memberScopeUserId) {
      const meeting = await this.meetingRepo.findByIdForOwner(
        ctx,
        id,
        ctx.memberScopeUserId,
      );
      if (!meeting) throw new NotFoundException("Meeting not found");
      return meeting;
    }
    const meeting = await this.meetingRepo.findById(id);
    if (!meeting) throw new NotFoundException("Meeting not found");

    if (ctx.organizationId && meeting.organizationId !== ctx.organizationId) {
      throw new ForbiddenException("Access denied");
    }
    if (
      !ctx.organizationId &&
      (meeting.userId !== ctx.userId || meeting.organizationId !== null)
    ) {
      throw new ForbiddenException("Access denied");
    }

    return meeting;
  }

  async listMeetings(
    ctx: OwnershipContext & { memberScopeUserId?: string },
    options?: {
      status?: MeetingStatus;
      upcoming?: boolean;
      search?: string;
      page?: number;
      limit?: number;
      userId?: string;
      scheduledFrom?: Date;
      scheduledTo?: Date;
      calendarId?: string;
    },
  ) {
    return this.meetingRepo.listByOwner(
      ctx,
      ctx.memberScopeUserId
        ? { ...options, userId: ctx.memberScopeUserId }
        : options,
    );
  }

  /**
   * Retries the external calendar event for a booking whose sync failed.
   *
   * The Ringee booking is untouched either way. Retrying converges on the event
   * a failed attempt may already have created rather than adding a second one —
   * but only when the retry addresses the same destination, so the one recorded
   * on the meeting wins over re-reading the calendar's current connection. See
   * `CAL-002` for what each provider actually guarantees.
   */
  async retryExternalSync(
    ctx: OwnershipContext,
    meetingId: string,
  ): Promise<Meeting> {
    const meeting = await this.getMeetingById(ctx, meetingId);
    // A cancelled meeting's event is deleted, never moved or created again
    // (CAL-002): a deletion that failed is retried as a deletion.
    if (meeting.status === MeetingStatus.cancelled) {
      await this.calendarService.cancelExternalEvent(ctx, meeting);
      return this.getMeetingById(ctx, meetingId);
    }
    if (meeting.externalEventId) {
      // The event exists: what is left is moving it to the meeting's time —
      // a move that failed, or that never got to run (CAL-002).
      if (meeting.externalSyncStatus !== MeetingExternalSyncStatus.synced) {
        await this.calendarService.moveExternalEvent(ctx, meeting);
        return this.getMeetingById(ctx, meetingId);
      }
      return meeting;
    }

    // A failed attempt records where it was sent. Re-pointing the calendar at
    // another account since then must not move this retry: `syncMeeting...`
    // still checks the integration belongs to the workspace.
    const destination = meeting.externalCalendarIntegrationId
      ? {
          integrationId: meeting.externalCalendarIntegrationId,
          externalCalendarId: meeting.externalCalendarTargetId,
        }
      : (
          await this.calendarService.resolveCalendar(ctx, {
            calendarId: meeting.calendarId,
            // The booking already exists; an archived calendar still owns its
            // history.
            allowArchived: true,
          })
        ).destination;

    await this.calendarService.syncMeetingToExternalCalendar(ctx, meeting, {
      destination,
      title: meeting.title ?? undefined,
      attendeeEmail: meeting.leadEmail ?? undefined,
    });
    return this.getMeetingById(ctx, meetingId);
  }

  async upcomingThisWeek(ctx: OwnershipContext) {
    return this.meetingRepo.upcomingThisWeek(ctx);
  }

  async updateMeeting(
    ctx: OwnershipContext,
    id: string,
    dto: {
      title?: string;
      scheduledAt?: string;
      duration?: number;
      location?: string;
      notes?: string;
    },
  ): Promise<Meeting> {
    const meeting = await this.getMeetingById(ctx, id);

    const scheduledAt = dto.scheduledAt ? new Date(dto.scheduledAt) : undefined;
    if (scheduledAt && !Number.isFinite(scheduledAt.getTime()))
      throw new BadRequestException(
        "scheduledAt must be a valid date and time.",
      );
    const duration =
      dto.duration === undefined
        ? meeting.duration
        : validateMeetingDurationMinutes(dto.duration);
    const startMoves =
      scheduledAt !== undefined &&
      scheduledAt.getTime() !== new Date(meeting.scheduledAt).getTime();
    const moves = startMoves || duration !== meeting.duration;
    const titleChanged = dto.title !== undefined && dto.title !== meeting.title;

    // A new time is a new schedule version (CAL-003): calls planned for the
    // old time are withdrawn, and an answer given for it no longer stands.
    // A new length alone never writes the start this request read, which a
    // concurrent move may already have changed. An edit that moves nothing
    // writes neither: they only repeat what it read.
    const updated = moves
      ? await this.meetingRepo.reschedule(meeting.id, {
          scheduledAt: startMoves ? scheduledAt : undefined,
          title: dto.title,
          duration: dto.duration,
          location: dto.location,
          notes: dto.notes,
        })
      : await this.meetingRepo.update(meeting.id, {
          title: dto.title,
          location: dto.location,
          notes: dto.notes,
          ...(titleChanged && meeting.externalEventId
            ? { externalSyncStatus: MeetingExternalSyncStatus.pending }
            : {}),
        });

    if (moves) {
      await this.withdrawUnsentEmails(meeting.id);
      await this.afterMove(ctx, updated);
    } else if (dto.scheduledAt) {
      await this.rescheduleSubjectReminders(updated, updated.scheduledAt);
    }
    if (!moves && titleChanged && updated.externalEventId)
      await this.calendarService.moveExternalEvent(ctx, updated);

    return updated;
  }

  /**
   * Moves a meeting for an agent that was handed it (AGENT-021): to a time
   * its own calendar offers now, at the version the agent was handed, with
   * the email that says so — then what any move does after it. The caller
   * authorized the agent and derived the meeting, its version and its
   * calendar from the handoff; the model supplied only the time.
   */
  async moveForAgent(
    ctx: OwnershipContext,
    input: {
      meetingId: string;
      expectedScheduleVersion: number;
      scheduledAt: Date;
      /** The meeting's own calendar, the one its times were offered from. */
      resolvedCalendar: ResolvedCalendar;
      durationMinutes: number;
      /** The agent call that moves it: the email speaks with its voice. */
      agentCallId: string;
      actorAgentId?: string;
    },
  ): Promise<MeetingMoveOutcome> {
    // The same re-check a booking makes: the time must be one the calendar
    // offers now, the meeting's own place not counting against it.
    const slots = await this.calendarService.getBookableSlotsForCalendar(
      ctx,
      input.resolvedCalendar,
      {
        date: zonedClock(input.scheduledAt, input.resolvedCalendar.timezone)
          .date,
        durationMinutes: input.durationMinutes,
        excludeMeetingId: input.meetingId,
      },
    );
    const slot = slots.find(
      (candidate) =>
        new Date(candidate.start).getTime() === input.scheduledAt.getTime(),
    );
    if (!slot) return { result: "unavailable" };

    const outcome = await this.meetingRepo.rescheduleIfAvailable(
      ctx,
      {
        meetingId: input.meetingId,
        expectedScheduleVersion: input.expectedScheduleVersion,
        scheduledAt: input.scheduledAt,
        actorAgentId: input.actorAgentId,
        email: {
          // One email per move: a repeat of the same move is the same email.
          idempotencyKey: `meeting:${input.meetingId}:v${
            input.expectedScheduleVersion + 1
          }:${MeetingEmailKind.rescheduled}`,
          agentCallId: input.agentCallId,
        },
      },
      {
        ...input.resolvedCalendar.scope,
        expectedCalendarUpdatedAt: input.resolvedCalendar.calendar.updatedAt,
      },
      slot.availabilityRuleId,
    );
    // A repeat finishes what the first attempt may not have: every step is
    // safe to run again, and the external event moves only if it still lags.
    if (outcome.result === "moved") {
      if (outcome.replacement)
        await this.publishReplacement(
          ctx,
          outcome.meeting,
          input.resolvedCalendar,
        );
      await this.afterMove(ctx, outcome.meeting);
    }
    return outcome;
  }

  /**
   * A replacement is a new booking, published as one: its external event,
   * then the integrations and CRM. Each is keyed on the meeting — the event
   * id, `meeting_created`'s and the CRM sync's dedupe keys — so a retried move
   * publishes nothing twice. Best-effort like a booking's: the move stands.
   */
  private async publishReplacement(
    ctx: OwnershipContext,
    meeting: Meeting,
    calendar: ResolvedCalendar,
  ): Promise<void> {
    const sync = await this.calendarService
      .syncMeetingToExternalCalendar(ctx, meeting, {
        destination: calendar.destination,
        title: meeting.title ?? undefined,
        attendeeEmail: meeting.leadEmail ?? undefined,
      })
      .catch((err: unknown) => {
        this.logger.warn(
          `Could not create the external event of replacement meeting ${meeting.id}: ${(err as Error).message}`,
        );
        return null;
      });
    await this.enqueueMeetingCreated(meeting);
    try {
      await this.crmMeetingSync.enqueueMeetingSync(ctx, meeting, {
        calendarEventId: sync?.externalEventId ?? null,
        meetingUrl: sync?.meetLink ?? null,
        attendeeEmail: meeting.leadEmail ?? null,
      });
    } catch (err) {
      this.logger.debug(
        `Skipped CRM meeting sync for replacement meeting ${meeting.id}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * A move already made, found again by a retry — the provider retrying, the
   * model asking twice — after the version the agent was handed has moved on:
   * the meeting is one version on, at the time asked for. Nothing is written
   * again; what follows a move is completed, in case the first attempt
   * stopped before it. Null when it is not that move.
   */
  async completeRepeatedMove(
    ctx: OwnershipContext,
    input: {
      meetingId: string;
      expectedScheduleVersion: number;
      scheduledAt: Date;
      handoffId?: string;
    },
  ): Promise<Extract<MeetingMoveOutcome, { result: "moved" }> | null> {
    if (!input.handoffId) return null;
    const action = await this.meetingRepo.findAgentAction(
      ctx,
      `reschedule:${input.handoffId}`,
    );
    if (!action || !isSameMove(action, input)) return null;
    return {
      result: "moved",
      meeting: action.meeting,
      previousScheduledAt: action.previousScheduledAt,
      repeated: true,
      replacement: action.kind === "replaced",
      changedSinceAction:
        action.meeting.scheduleVersion !== action.scheduleVersion ||
        action.meeting.scheduledAt.getTime() !== action.scheduledAt.getTime(),
    };
  }

  recordAgentDecision(
    ctx: OwnershipContext,
    input: Parameters<MeetingRepository["recordAgentDecision"]>[1],
  ): Promise<MeetingAutomationAction | null> {
    return this.meetingRepo.recordAgentDecision(ctx, input);
  }

  /**
   * Durable repair, on the existing reminder tick, with no dial side effect.
   * Each try first moves the next one out by as long as the action has
   * existed, so a repair that keeps failing — a disconnected calendar, a
   * provider error — is tried twice as far apart each time, from a minute up
   * to half an hour, and stays pending until it succeeds.
   */
  async repairAutomationActions(now = new Date()): Promise<void> {
    const actions = await this.meetingRepo.listPendingMaintenance(
      automationAdmissionFilter(),
    );
    for (const action of actions) {
      const wait = Math.min(
        MAINTENANCE_RETRY_MAX_MS,
        Math.max(
          MAINTENANCE_RETRY_MIN_MS,
          now.getTime() - action.createdAt.getTime(),
        ),
      );
      // The action's own workspace, as persisted.
      await this.meetingRepo.deferMaintenance(
        action.id,
        workspaceOf(action),
        new Date(now.getTime() + wait),
      );
      const meeting = action.meeting;
      const ctx = workspaceOf(meeting);
      try {
        if (meeting.status === "cancelled") {
          await this.reminderService.cancelForSubject(
            ReminderSubjectType.meeting,
            meeting.id,
          );
          await this.reminderService.cancelMeetingCalls(
            meeting.id,
            "meeting_cancelled",
          );
          const cancelled = await this.calendarService.cancelExternalEvent(
            ctx,
            meeting,
          );
          if (!["synced", "not_required"].includes(cancelled.status)) continue;
        } else if (
          ["booked", "rescheduled", "replaced"].includes(action.kind)
        ) {
          // The meeting as it is now, not as it was listed: replanning a
          // stale version would withdraw the calls a later move planned.
          const current = await this.meetingRepo.findById(meeting.id);
          if (!current || current.scheduleVersion !== meeting.scheduleVersion)
            continue;
          await this.reminderService.replanMeetingCalls(current);
          await this.reminderService.rescheduleForSubject({
            subjectType: ReminderSubjectType.meeting,
            subjectId: current.id,
            userId: current.userId,
            organizationId: current.organizationId,
            fireAt: current.scheduledAt,
          });
          const synced = await this.retryExternalSync(ctx, meeting.id);
          if (!["synced", "not_required"].includes(synced.externalSyncStatus))
            continue;
          // Moved while this ran: not complete, so the next try writes the
          // schedule it moved to.
          if (synced.scheduleVersion !== current.scheduleVersion) continue;
        }
        await this.meetingRepo.completeMaintenance(
          action.id,
          workspaceOf(action),
        );
      } catch {
        this.logger.warn(
          `Meeting action ${action.id} is awaiting projection repair`,
        );
      }
    }
  }

  /**
   * What follows any move, from the dashboard or by an agent: reminder calls
   * planned for the old time are replanned (CAL-003), the meeting's own
   * reminder follows it, and its external event moves with it (CAL-002).
   * Each is best-effort — the move already stands — and safe to repeat.
   */
  private async afterMove(
    ctx: OwnershipContext,
    meeting: Meeting,
  ): Promise<void> {
    try {
      await this.reminderService.replanMeetingCalls(meeting);
    } catch (err) {
      this.logger.warn(
        `Could not replan reminder calls for meeting ${meeting.id}: ${(err as Error).message}`,
      );
    }
    await this.rescheduleSubjectReminders(meeting, meeting.scheduledAt);
    await this.calendarService
      .moveExternalEvent(ctx, meeting)
      .catch((err: unknown) => {
        this.logger.warn(
          `Could not move the external event of meeting ${meeting.id}: ${(err as Error).message}`,
        );
      });
  }

  private async rescheduleSubjectReminders(
    meeting: Meeting,
    fireAt: Date,
  ): Promise<void> {
    try {
      await this.reminderService.rescheduleForSubject({
        subjectType: ReminderSubjectType.meeting,
        subjectId: meeting.id,
        userId: meeting.userId,
        organizationId: meeting.organizationId,
        fireAt,
      });
    } catch (err) {
      this.logger.debug(
        `Skipped reminder reschedule for meeting ${meeting.id}: ${(err as Error).message}`,
      );
    }
  }

  async cancelMeeting(ctx: OwnershipContext, id: string): Promise<Meeting> {
    const meeting = await this.getMeetingById(ctx, id);

    // The cancellation moves the schedule version, so a reminder call already
    // claimed for this meeting is refused at dial time too.
    const updated = await this.meetingRepo.cancel(meeting.id);

    try {
      await this.reminderService.cancelForSubject(
        ReminderSubjectType.meeting,
        meeting.id,
      );
    } catch (err) {
      this.logger.debug(
        `Skipped reminder cancel for meeting ${meeting.id}: ${(err as Error).message}`,
      );
    }
    try {
      await this.reminderService.cancelMeetingCalls(
        meeting.id,
        "meeting_cancelled",
      );
    } catch (err) {
      this.logger.warn(
        `Could not cancel reminder calls for meeting ${meeting.id}: ${(err as Error).message}`,
      );
    }
    await this.withdrawUnsentEmails(meeting.id);

    // The external event goes too (CAL-002): the provider sends the attendee
    // the cancellation. Best-effort like a move's — the cancellation in Ringee
    // already stands — and safe to repeat; the outcome is recorded on the
    // meeting, which is answered as it stands now so the caller can say it.
    try {
      await this.calendarService.cancelExternalEvent(ctx, updated);
      return await this.getMeetingById(ctx, meeting.id);
    } catch (err) {
      this.logger.warn(
        `Could not cancel the external event of meeting ${meeting.id}: ${(err as Error).message}`,
      );
    }

    return updated;
  }

  async cancelConfirmed(
    ctx: OwnershipContext,
    id: string,
    confirm: boolean,
  ): Promise<Meeting> {
    if (confirm !== true)
      throw new BadRequestException(
        "Confirm that the meeting should be cancelled.",
      );
    return this.cancelMeeting(ctx, id);
  }

  /**
   * Records the lead's answer about attending, with the email it owes, in one
   * transaction (AGENT-017). Called only by the confirmation tool, which has
   * already proved the call and derived the meeting from it.
   */
  recordAttendance(
    ctx: OwnershipContext,
    input: Omit<MeetingAttendanceInput, "email">,
  ): Promise<MeetingAttendanceOutcome> {
    const kind =
      input.status === "confirmed"
        ? MeetingEmailKind.attendance_confirmed
        : MeetingEmailKind.attendance_declined;
    return this.meetingRepo.recordAttendance(ctx, {
      ...input,
      leadEmail: normalizeEmail(input.leadEmail),
      email: {
        kind,
        // One email per meeting version and answer: a repeated confirmation is
        // the same email, a later reschedule is a new one.
        idempotencyKey: `meeting:${input.meetingId}:v${input.expectedScheduleVersion}:${kind}`,
      },
    });
  }

  /**
   * Hands a meeting to another member of the organization. The meeting's
   * owner stays who it was; only who it is *with* changes (CAL-003).
   */
  async setResponsible(
    ctx: OwnershipContext,
    meetingId: string,
    userId: string,
  ): Promise<Meeting> {
    const meeting = await this.getMeetingById(ctx, meetingId);
    this.ensureOrganization(ctx);
    if (!(await this.organizations.isMember(userId, ctx.organizationId!))) {
      throw new BadRequestException(
        "Choose a member of your organization as the person this meeting is with.",
      );
    }
    if (meeting.responsibleUserId === userId) return meeting;
    const updated = await this.meetingRepo.setResponsible(meeting.id, userId);
    // A reminder call names the member, so what was planned is replanned; an
    // email waiting for a member who left can go out now.
    try {
      await this.reminderService.replanMeetingCalls(updated);
    } catch (err) {
      this.logger.warn(
        `Could not replan reminder calls for meeting ${meeting.id}: ${(err as Error).message}`,
      );
    }
    await this.emailDeliveries.requeueForMeeting(meeting.id, [
      MeetingEmailDeliveryStatus.needs_member,
    ]);
    return updated;
  }

  /**
   * "Complete email": the lead's address for a confirmation that is waiting
   * on it. The shared email then goes out to everyone at once.
   */
  async completeLeadEmail(
    ctx: OwnershipContext,
    meetingId: string,
    email: string,
  ): Promise<Meeting> {
    const meeting = await this.getMeetingById(ctx, meetingId);
    const leadEmail = normalizeEmail(email);
    if (!leadEmail)
      throw new BadRequestException("Enter a valid email address.");
    const updated = await this.meetingRepo.setLeadEmail(meeting.id, leadEmail);
    await this.emailDeliveries.requeueForMeeting(meeting.id, [
      MeetingEmailDeliveryStatus.needs_email,
    ]);
    return updated;
  }

  /**
   * An email about a time that no longer stands is withdrawn before it goes
   * out. What was already sent stays sent.
   */
  private async withdrawUnsentEmails(meetingId: string): Promise<void> {
    try {
      await this.emailDeliveries.cancelUnsentForMeeting(meetingId);
    } catch (err) {
      this.logger.warn(
        `Could not withdraw unsent emails for meeting ${meetingId}: ${(err as Error).message}`,
      );
    }
  }

  async findCallBySessionId(
    ctx: OwnershipContext,
    sessionId: string,
  ): Promise<Call | null> {
    return this.callRepo.findOneBySessionIdForOwner(ctx, sessionId);
  }

  /**
   * Records how a call went: a workspace disposition (`dispositionId`), or a
   * bare canonical outcome as every client did before dispositions. With a
   * disposition, the outcome is the one it maps to and any `outcome` the client
   * also sent is ignored — the disposition is the source of truth (DISP-005).
   */
  async updateCallOutcome(
    ctx: OwnershipContext,
    callId: string,
    dto: {
      outcome?: CallOutcome | string;
      outcomeNote?: string;
      dispositionId?: string;
      followUpPurpose?: "booking" | "information";
      callbackScheduledAt?: string;
      callbackTimezone?: string;
      stopRequested?: boolean;
    },
  ): Promise<
    Call & {
      followUp?: {
        id: string;
        pendingActionId: string;
        state: string;
        objective: string;
        nextAction: string | null;
        nextActionAt: Date | null;
        timingBasis: string;
        reason: string | null;
      };
    }
  > {
    const call = await this.assertCallAccess(ctx, callId);

    const picked = dto.dispositionId
      ? await this.dispositions.resolveSelectable(ctx, dto.dispositionId)
      : null;
    if (!picked && !isCallOutcome(dto.outcome)) {
      throw new BadRequestException(
        "A valid outcome or a dispositionId is required",
      );
    }
    const outcome = picked ? picked.outcome : (dto.outcome as CallOutcome);

    const {
      call: updated,
      changed,
      followUp,
    } = await this.pendingActions.recordHumanOutcome(ctx, call.id, {
      outcome,
      note: dto.outcomeNote,
      disposition: picked
        ? { id: picked.disposition.id, name: picked.disposition.label }
        : undefined,
      purpose: dto.followUpPurpose,
      callbackAt: dto.callbackScheduledAt,
      timezone: dto.callbackTimezone,
      stopRequested: dto.stopRequested,
    });
    await this.enqueueOutcomeUpdated(updated, changed);
    void this.contactService
      .addCallNote(ctx.userId, updated, dto.outcomeNote)
      .catch((err: Error) =>
        this.logger.warn(
          `could not add the note of call ${call.id} to its contact: ${err.message}`,
        ),
      );
    return {
      ...updated,
      ...(followUp
        ? {
            followUp: {
              id: followUp.id,
              pendingActionId: followUp.pendingActionId,
              state: followUp.state,
              objective: followUp.desiredResult,
              nextAction: followUp.nextAction,
              nextActionAt: followUp.nextActionAt,
              timingBasis: followUp.timingBasis,
              reason: followUp.reason,
            },
          }
        : {}),
    };
  }

  /**
   * Post-call view closed/skipped with NO outcome — same request the outcome
   * save uses (POST /meetings/call-outcome), just without an outcome. Pushes
   * the CRM call-log note immediately with whatever the call already carries.
   * Without this request the note of an answered dialer call never fires.
   */
  async finalizeCall(ctx: OwnershipContext, callId: string): Promise<Call> {
    const call = await this.assertCallAccess(ctx, callId);

    // Only the CRM note fires here: with no outcome there is nothing for the
    // AI pipeline or custom-integration outcome events to fan out.
    void this.crmCallLog
      .enqueueOutcomeUpdate(call.id)
      .catch((err: Error) =>
        this.logger.warn(
          `crm finalize failed for call ${call.id}: ${err.message}`,
        ),
      );
    return call;
  }

  private async assertCallAccess(
    ctx: OwnershipContext,
    callId: string,
  ): Promise<Call> {
    const call = await this.callRepo.findById(callId);
    if (!call) throw new NotFoundException("Call not found");

    if (ctx.organizationId && call.organizationId !== ctx.organizationId) {
      throw new ForbiddenException("Access denied");
    }
    if (
      !ctx.organizationId &&
      (call.userId !== ctx.userId || call.organizationId !== null)
    ) {
      throw new ForbiddenException("Access denied");
    }
    return call;
  }
}

/**
 * Whether a stored agent move is the one asked for again: the same meeting,
 * from the same version, to the same time. Another time on the same request
 * is a new move, never a repeat of the earlier one.
 */
export function isSameMove(
  action: Pick<MeetingAutomationAction, "meetingId" | "scheduledAt"> & {
    evidence: unknown;
  },
  input: {
    meetingId: string;
    expectedScheduleVersion: number;
    scheduledAt: Date;
  },
): boolean {
  const evidence = action.evidence as {
    originalMeetingId?: string;
    expectedScheduleVersion?: number;
  } | null;
  return (
    (evidence?.originalMeetingId ?? action.meetingId) === input.meetingId &&
    evidence?.expectedScheduleVersion === input.expectedScheduleVersion &&
    action.scheduledAt.getTime() === input.scheduledAt.getTime()
  );
}

/**
 * A usable email address, lower-cased, or null. The same shape check the rest
 * of the meeting flow relies on; the provider validates it again on send.
 */
export function normalizeEmail(
  value: string | null | undefined,
): string | null {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!email || email.length > 254) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}
