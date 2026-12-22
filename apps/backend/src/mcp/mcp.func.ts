import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  CallService,
  CallSessionService,
  CallbackService,
  contactListReadActor,
  ContactListService,
  CustomIntegrationOutboundService,
  PersonalApiKeyService,
  TagService,
  CallbackScheduleError,
  CampaignService,
  CampaignConfigService,
  ComplianceService,
  ContactDeleteConfirmationError,
  ContactService,
  ContextDescriptor,
  DashboardService,
  DispositionService,
  LeadSearchService,
  MeetingService,
  OrganizationService,
  OutboundAnalyticsService,
  PipelineActivationService,
  PipelineResultsService,
  PipelineType,
  UserDeviceService,
  VoiceAgentCallService,
  VoiceAgentResultService,
  VoiceAgentService,
  LeadQualificationService,
  callRecordingData,
} from "@ringee/services";
import {
  type ExecutionContext,
  LeadSearchFilters,
  NotificationService,
  OwnershipContext,
} from "@ringee/platform";
import { apiConfiguration } from "@ringee/configuration";
import {
  Call,
  CallOutcome,
  CallSessionSource,
  CallStatus,
  CallbackStatus,
  type Contact,
  EnrichmentProviderType,
  NO_CAMPAIGN,
  PendingActionStatus,
} from "@ringee/database";
import { z } from "zod";
import type * as schemas from "../generated/agent-contracts/schemas";
import { optionalAgentFilter } from "../api/routes/history.query";
import { toPublicAgent, toPublicAgentDetail } from "../api/voice-agent.views";
import {
  toCallSessionView,
  toContactListView,
  toDispositionView,
  toDncCheck,
  toDncView,
  toMeetingState,
  toMeetingView,
  toTagView,
} from "../api/programmable.views";
import { McpTool, catalogTool } from "./mcp.tools";
import { toCampaignLeadView, toCampaignView } from "../api/campaign.views";
import { toCallbackState, toCallbackSummary } from "../api/callback.views";
import { toContactNote, toContactSummary } from "../api/contact.views";
import {
  AddCampaignLeadsInput,
  AddContactNoteInput,
  AddToDncInput,
  CancelAiVoiceAgentCallInput,
  CreateCallbackInput,
  CreateCallSessionInput,
  CreateContactInput,
  CreateLeadQualificationAgentInput,
  DeleteCallSessionInput,
  DeleteCampaignLeadInput,
  DeleteContactInput,
  FindContactsByOutcomeInput,
  GetAiPipelineResultsInput,
  GetAiVoiceAgentCallInput,
  GetCallAnalyticsInput,
  GetCallSessionInput,
  GetCampaignAnalyticsInput,
  GetCampaignInput,
  GetContactInput,
  GetDayActivityInput,
  ImportLeadsInput,
  ListAiVoiceAgentsInput,
  ListCallbacksInput,
  ListCallsInput,
  ListCampaignLeadsInput,
  ListCampaignsInput,
  ListDncInput,
  ListLeadQualificationsInput,
  LogCallOutcomeInput,
  RemoveFromDncInput,
  RevealLeadInput,
  ScheduleMeetingInput,
  SearchContactsInput,
  SearchLeadsInput,
  StartAiVoiceAgentCallInput,
  SwitchWorkspaceInput,
  UpdateCallSessionInput,
  UpdateCampaignStatusInput,
  UpdateContactInput,
  UpdateLeadQualificationAgentInput,
  UpsertContactInput,
} from "./mcp.zod";
import { CallSessionActorSource } from "@ringee/database";

type ToolInput<S extends z.ZodRawShape> = z.infer<z.ZodObject<S>>;

type Content = { type: "text"; text: string };

const text = (value: unknown): Content[] => [
  {
    type: "text",
    text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
  },
];

@Injectable()
export class McpFunc {
  private readonly logger = new Logger(McpFunc.name);

  constructor(
    private readonly contactService: ContactService,
    private readonly callService: CallService,
    private readonly callbackService: CallbackService,
    private readonly meetingService: MeetingService,
    private readonly userDeviceService: UserDeviceService,
    private readonly notificationService: NotificationService,
    private readonly callSessionService: CallSessionService,
    private readonly leadSearchService: LeadSearchService,
    private readonly organizationService: OrganizationService,
    private readonly campaignService: CampaignService,
    private readonly campaignConfigService: CampaignConfigService,
    private readonly outboundAnalyticsService: OutboundAnalyticsService,
    private readonly complianceService: ComplianceService,
    private readonly dashboardService: DashboardService,
    private readonly pipelineActivationService: PipelineActivationService,
    private readonly voiceAgentService: VoiceAgentService,
    private readonly voiceAgentCallService: VoiceAgentCallService,
    private readonly voiceAgentResultService: VoiceAgentResultService,
    private readonly dispositionService: DispositionService,
    private readonly pipelineResults: PipelineResultsService,
    private readonly tags: TagService,
    private readonly lists: ContactListService,
    private readonly events: CustomIntegrationOutboundService,
    private readonly personalKeys: PersonalApiKeyService,
    private readonly leadQualifications?: LeadQualificationService,
  ) {}

  private buildJoinUrl(rawToken: string): string {
    const base = apiConfiguration.FRONTEND_URL.replace(/\/$/, "");
    return `${base}/dialer/session?token=${encodeURIComponent(rawToken)}`;
  }

  /** Human-readable mm:ss / h:mm:ss from a second count. */
  private formatDuration(seconds: number | null | undefined): string | null {
    if (seconds == null || seconds <= 0) return null;
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    const pad = (n: number) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  /**
   * Build the full, human-facing detail of a call for list_calls: who/when,
   * outcome, transcription and recording URL. Deliberately omits cost and
   * low-level telephony plumbing (provider/control ids, client state, etc.) —
   * those are not useful to the model or the end user.
   */
  private serializeCallDetail(
    call: Call & {
      contact?: Contact | null;
      recordings?: { url: string | null; transcript: string | null }[];
      publicRecordings?: { url: string | null }[];
      callTranscriptions?: { text: string | null; status: string }[];
    },
  ) {
    const recordingUrl =
      callRecordingData({ publicRecordings: call.publicRecordings })?.url ??
      null;

    // Prefer the dedicated transcription text; fall back to a transcript stored
    // on the recording itself.
    const transcription =
      call.callTranscriptions
        ?.map((t) => t.text?.trim())
        .find((t): t is string => !!t) ??
      call.recordings
        ?.map((r) => r.transcript?.trim())
        .find((t): t is string => !!t) ??
      null;

    return {
      id: call.id,
      direction: call.direction,
      status: call.status,
      fromNumber: call.fromNumber,
      toNumber: call.toNumber,
      startedAt: call.startedAt,
      answeredAt: call.answeredAt,
      endedAt: call.endedAt,
      createdAt: call.createdAt,
      durationSeconds: call.durationSeconds,
      duration: this.formatDuration(call.durationSeconds),
      outcome: call.outcome,
      outcomeNote: call.outcomeNote,
      // The workspace's own label for it ("Demo booked"), when one was picked.
      dispositionName: call.dispositionName,
      contact: call.contact ? toContactSummary(call.contact) : null,
      recordingUrl,
      hasRecording: !!recordingUrl,
      transcription,
      hasTranscription: !!transcription,
    };
  }

  /**
   * Whether the caller may run admin-only features in the active workspace.
   * Mirrors OrgAdminGuard: a freelancer (no organization) owns all of their own
   * data, so they always pass; inside an organization only `org:admin` does.
   */
  private async isOrgAdmin(ctx: OwnershipContext): Promise<boolean> {
    if (!ctx.organizationId) return true;
    const memberships = await this.organizationService.listMembershipsForUser(
      ctx.userId,
    );
    return (
      memberships.find((m) => m.id === ctx.organizationId)?.role === "org:admin"
    );
  }

  /**
   * The member a call-history read is limited to: an organization member sees
   * only their own calls, exactly like resolveMemberFilter does over HTTP.
   */
  private async callHistoryUserId(
    ctx: OwnershipContext,
  ): Promise<string | undefined> {
    return (await this.isOrgAdmin(ctx)) ? undefined : ctx.userId;
  }

  private async assertOrgAdmin(ctx: OwnershipContext): Promise<void> {
    if (!(await this.isOrgAdmin(ctx))) {
      throw new ForbiddenException(
        "This action is restricted to organization admins",
      );
    }
  }

  /** Campaigns only exist inside an organization workspace. */
  private assertOrganization(ctx: OwnershipContext): void {
    if (!ctx.organizationId) {
      throw new ForbiddenException(
        "Campaigns require an active organization workspace. Use " +
          "list_workspaces / switch_workspace to select one.",
      );
    }
  }

  /**
   * Split a campaign filter into the two shapes the call repository takes:
   * the literal "none" means "calls made outside any campaign".
   */
  private callCampaignFilter(campaignId?: string): {
    campaignId?: string;
    excludeCampaignCalls?: boolean;
  } {
    if (!campaignId) return {};
    if (campaignId === NO_CAMPAIGN) return { excludeCampaignCalls: true };
    return { campaignId };
  }

  private toPipelineDescriptor(input: {
    contextType: string;
    campaignId?: string;
  }): ContextDescriptor {
    if (input.contextType === "campaign") {
      if (!input.campaignId) {
        throw new BadRequestException(
          "campaignId is required when contextType is 'campaign'",
        );
      }
      return { type: "campaign", campaignId: input.campaignId };
    }
    if (input.contextType === "organization_outside_campaign") {
      return { type: "organization_outside_campaign" };
    }
    return { type: "personal" };
  }

  /**
   * An OAuth token granted to particular organizations (MCP-010) sees and
   * selects only those, besides the personal workspace; any other credential
   * sees every membership.
   */
  @McpTool(catalogTool("list_workspaces"))
  async listWorkspaces(
    ctx: OwnershipContext,
    _input?: unknown,
    execution?: ExecutionContext,
  ) {
    return text(
      await this.organizationService.listWorkspaces(
        ctx.userId,
        execution?.organizationGrants,
      ),
    );
  }

  @McpTool(catalogTool("switch_workspace"))
  async switchWorkspace(
    ctx: OwnershipContext,
    input: SwitchWorkspaceInput,
    execution?: ExecutionContext,
  ) {
    const raw = input.workspaceId.trim();
    const granted = execution?.organizationGrants;

    if (raw === "" || raw.toLowerCase() === "personal") {
      await this.organizationService.setActiveWorkspace(ctx.userId, null);
      return text({
        switched: true,
        ...(await this.organizationService.listWorkspaces(ctx.userId, granted)),
      });
    }

    // Resolve against the user's memberships so we never trust an arbitrary id:
    // match by organization id first, then fall back to an exact (case-
    // insensitive) name so the model can pass what the user said. A token
    // limited to some organizations cannot select another one: the selection
    // is shared by every credential of the user, so it is refused before it
    // is written.
    const memberships = await this.organizationService.listMembershipsForUser(
      ctx.userId,
      granted,
    );
    const target =
      memberships.find((m) => m.id === raw) ??
      memberships.find((m) => m.name.toLowerCase() === raw.toLowerCase());

    if (!target) {
      throw new ForbiddenException(
        `No workspace matched "${raw}". Call list_workspaces to see the options.`,
      );
    }

    await this.organizationService.setActiveWorkspace(ctx.userId, target.id);
    return text({
      switched: true,
      ...(await this.organizationService.listWorkspaces(ctx.userId, granted)),
    });
  }

  @McpTool(catalogTool("search_contacts"))
  async searchContacts(
    _ctx: OwnershipContext,
    input: SearchContactsInput,
    execution: ExecutionContext,
  ) {
    const { data, meta } = await this.contactService.listContacts(
      execution,
      input.query,
      undefined,
      input.page ?? 1,
      input.limit ?? 10,
    );

    return text({
      total: meta.total,
      page: meta.page,
      totalPages: meta.totalPages,
      limit: meta.limit,
      query: input.query,
      contacts: data.map((c) => ({
        ...toContactSummary(c),
        lastCallAt: c.lastCallAt,
      })),
    });
  }

  @McpTool(catalogTool("get_contact"))
  async getContact(
    _ctx: OwnershipContext,
    input: GetContactInput,
    execution: ExecutionContext,
  ) {
    const contact = await this.contactService.getContactActivities(
      execution,
      input.contactId,
    );
    return text(contact);
  }

  @McpTool(catalogTool("find_contacts_by_outcome"))
  async findContactsByOutcome(
    ctx: OwnershipContext,
    input: FindContactsByOutcomeInput,
  ) {
    const match = input.match ?? "any";
    const { data, meta } = await this.contactService.findContactsByCallOutcome(
      ctx,
      {
        outcomes: input.outcomes as CallOutcome[],
        match,
        includeUnreachable: input.includeUnreachable ?? false,
        memberUserId: await this.callHistoryUserId(ctx),
        page: input.page ?? 1,
        limit: input.limit ?? 10,
      },
    );

    return text({
      total: meta.total,
      page: meta.page,
      totalPages: meta.totalPages,
      limit: meta.limit,
      match,
      outcomes: input.outcomes,
      contacts: data.map((c) => {
        const lastCall = c.calls[0];
        return {
          id: c.id,
          name: c.name,
          company: c.company,
          jobTitle: c.jobTitle,
          state: c.locationRegion,
          website: c.websiteUrl,
          revenue: c.revenue,
          companySize: c.companySize,
          seniority: c.seniority,
          department: c.department,
          locationCountryCode: c.locationCountryCode,
          email: c.email,
          phoneNumber: c.phoneNumber,
          score: c.score,
          status: c.status,
          lifecycleStage: c.lifecycleStage,
          lastOutcome: lastCall?.outcome ?? null,
          lastCallAt: lastCall?.createdAt ?? c.lastCallAt,
        };
      }),
    });
  }

  @McpTool(catalogTool("list_calls"))
  async listCalls(
    ctx: OwnershipContext,
    input: ListCallsInput,
    executionContext?: ExecutionContext,
  ) {
    return this.findCalls(executionContext ?? ctx, input, executionContext);
  }

  @McpTool(catalogTool("search_calls"))
  async searchCalls(
    ctx: OwnershipContext,
    input: ToolInput<typeof schemas.SearchCallsShape>,
    executionContext: ExecutionContext,
  ) {
    return this.findCalls(ctx, input, executionContext);
  }

  @McpTool(catalogTool("get_call"))
  async getCall(
    _ctx: OwnershipContext,
    input: ToolInput<typeof schemas.GetCallShape>,
    executionContext: ExecutionContext,
  ) {
    const call = await this.events.getCallDetail(
      executionContext,
      input.callId,
    );
    if (!call) throw new NotFoundException("Call not found");
    return text(call);
  }

  private async findCalls(
    ctx: OwnershipContext,
    input: ToolInput<typeof schemas.ListCallsShape> & { agentId?: string },
    executionContext?: ExecutionContext,
  ) {
    const { data, total, page, totalPages } =
      await this.callService.listByOwnerPaginated(executionContext ?? ctx, {
        userId: executionContext
          ? undefined
          : await this.callHistoryUserId(ctx),
        page: input.page ?? 1,
        limit: input.limit ?? 10,
        contactId: input.contactId,
        outcome: input.outcome as CallOutcome[] | undefined,
        status: input.status as CallStatus[] | undefined,
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        ...this.callCampaignFilter(input.campaignId),
        ...(input.agentId && { aiAgent: optionalAgentFilter(input.agentId) }),
        includeTranscriptions: true,
        includePublicRecordings: true,
      });

    return text({
      total,
      page,
      totalPages,
      limit: input.limit ?? 10,
      calls: data.map((call) =>
        this.serializeCallDetail(
          call as Parameters<typeof this.serializeCallDetail>[0],
        ),
      ),
    });
  }

  // @McpTool({
  //   toolName: "start_call",
  //   description:
  //     "Place an outbound call from the user's Ringee app. " +
  //     "Because calls are dialed in the user's browser/mobile via WebRTC, this tool sends a push " +
  //     "notification to the user's active devices instructing them to dial. " +
  //     "Provide either contactId (preferred) or a raw phoneNumber in E.164 format. " +
  //     "Returns whether a device was notified.",
  //   zod: StartCallSchema,
  // })
  // async startCall(ctx: OwnershipContext, input: StartCallInput) {
  //   if (!input.contactId && !input.phoneNumber) {
  //     return text({
  //       ok: false,
  //       error: "Either contactId or phoneNumber is required.",
  //     });
  //   }

  //   let phoneNumber = input.phoneNumber ?? null;
  //   let contactName: string | null = null;
  //   let contactId: string | null = input.contactId ?? null;

  //   if (input.contactId) {
  //     const contact = await this.contactService.getContactById(input.contactId);
  //     phoneNumber = contact.phoneNumber;
  //     contactName = contact.name ?? null;
  //     contactId = contact.id;
  //   }

  //   if (!phoneNumber) {
  //     return text({ ok: false, error: "Contact has no phone number." });
  //   }

  //   const devices = await this.userDeviceService.findActiveByUser(ctx.userId);

  //   if (devices.length === 0) {
  //     return text({
  //       ok: false,
  //       notified: 0,
  //       error:
  //         "User has no active devices. Ask them to open the Ringee app and try again.",
  //     });
  //   }

  //   const title = "📞 Ringee — Start call";
  //   const body = contactName
  //     ? `Tap to dial ${contactName} (${phoneNumber})`
  //     : `Tap to dial ${phoneNumber}`;

  //   const results = await Promise.allSettled(
  //     devices.map((device) =>
  //       this.notificationService.sendNotification(device.fcmToken, {
  //         title,
  //         body,
  //         data: {
  //           type: "MCP_START_CALL",
  //           phoneNumber,
  //           contactId: contactId ?? "",
  //           organizationId: ctx.organizationId ?? "",
  //           note: input.note ?? "",
  //           url: `/dashboard/call?dial=${encodeURIComponent(phoneNumber)}`,
  //         },
  //       }),
  //     ),
  //   );

  //   const notified = results.filter((r) => r.status === "fulfilled").length;

  //   return text({
  //     ok: notified > 0,
  //     notified,
  //     totalDevices: devices.length,
  //     phoneNumber,
  //     contactId,
  //   });
  // }

  @McpTool(catalogTool("list_dispositions"))
  async listDispositions(ctx: OwnershipContext) {
    const dispositions = await this.dispositionService.listActive(ctx);
    return text({
      dispositions: dispositions.map(toDispositionView),
    });
  }

  @McpTool(catalogTool("log_call_outcome"))
  async logCallOutcome(ctx: OwnershipContext, input: LogCallOutcomeInput) {
    if (!input.outcome && !input.dispositionId) {
      return text({
        ok: false,
        error: "Pass an outcome, or a dispositionId from list_dispositions.",
      });
    }
    const updated = await this.meetingService.updateCallOutcome(
      ctx,
      input.callId,
      {
        outcome: input.outcome as CallOutcome | undefined,
        outcomeNote: input.outcomeNote,
        dispositionId: input.dispositionId,
      },
    );

    return text({
      ok: true,
      callId: updated.id,
      outcome: updated.outcome,
      outcomeNote: updated.outcomeNote,
      disposition: updated.dispositionId
        ? { id: updated.dispositionId, name: updated.dispositionName }
        : null,
    });
  }

  @McpTool(catalogTool("create_callback"))
  async createCallback(
    ctx: OwnershipContext,
    input: CreateCallbackInput,
    executionContext?: ExecutionContext,
  ) {
    try {
      const callback = await this.callbackService.scheduleFromContact({
        userId: ctx.userId,
        organizationId: ctx.organizationId ?? null,
        contactId: input.contactId,
        callId: input.callId ?? null,
        scheduledAt: new Date(input.scheduledAt),
        note: input.note,
        memberScopeUserId: input.callId
          ? executionContext?.memberScopeUserId
          : undefined,
      });
      return text({ ok: true, ...toCallbackState(callback) });
    } catch (error) {
      if (!(error instanceof CallbackScheduleError)) throw error;
      return text({
        ok: false,
        error: Number.isNaN(new Date(input.scheduledAt).getTime())
          ? "Invalid scheduledAt datetime."
          : "scheduledAt must be in the future.",
      });
    }
  }

  @McpTool(catalogTool("cancel_callback"))
  async cancelCallback(
    _ctx: OwnershipContext,
    input: { callbackId: string },
    executionContext: ExecutionContext,
  ) {
    return text({
      ok: true,
      ...toCallbackState(
        await this.callbackService.cancel(executionContext, input.callbackId),
      ),
    });
  }

  @McpTool(catalogTool("reschedule_callback"))
  async rescheduleCallback(
    _ctx: OwnershipContext,
    input: { callbackId: string; scheduledAt: string },
    executionContext: ExecutionContext,
  ) {
    return text({
      ok: true,
      ...toCallbackState(
        await this.callbackService.reschedule(
          executionContext,
          input.callbackId,
          new Date(input.scheduledAt),
        ),
      ),
    });
  }

  @McpTool(catalogTool("complete_callback"))
  async completeCallback(
    _ctx: OwnershipContext,
    input: { callbackId: string },
    executionContext: ExecutionContext,
  ) {
    return text({
      ok: true,
      ...toCallbackState(
        await this.callbackService.markCompleted(
          executionContext,
          input.callbackId,
        ),
      ),
    });
  }

  @McpTool(catalogTool("schedule_meeting"))
  async scheduleMeeting(
    ctx: OwnershipContext,
    input: ScheduleMeetingInput,
    executionContext?: ExecutionContext,
  ) {
    const meeting = await this.meetingService.createMeeting(
      executionContext ?? ctx,
      {
        contactId: input.contactId,
        callId: input.callId,
        title: input.title,
        scheduledAt: input.scheduledAt,
        duration: input.duration,
        location: input.location,
        notes: input.notes,
        attendeeEmail: input.attendeeEmail,
        calendarProvider: input.calendarProvider,
        // Verified against the caller's workspace by CalendarService; an id from
        // another tenant is not found rather than booked.
        calendarId: input.calendarId,
      },
    );

    return text({ ok: true, ...toMeetingState(meeting) });
  }

  @McpTool(catalogTool("list_meetings"))
  async listMeetings(
    _ctx: OwnershipContext,
    input: ToolInput<typeof schemas.ListMeetingsShape>,
    executionContext: ExecutionContext,
  ) {
    const { from, to, ...filters } = input;
    const { data, meta } = await this.meetingService.listMeetings(
      executionContext,
      {
        ...filters,
        page: input.page ?? 1,
        limit: input.limit ?? 10,
        scheduledFrom: from ? new Date(from) : undefined,
        scheduledTo: to ? new Date(to) : undefined,
      },
    );
    return text({ ...meta, meetings: data.map(toMeetingView) });
  }

  @McpTool(catalogTool("get_meeting"))
  async getMeeting(
    _ctx: OwnershipContext,
    input: ToolInput<typeof schemas.MeetingIdShape>,
    executionContext: ExecutionContext,
  ) {
    return text(
      toMeetingView(
        await this.meetingService.getMeetingById(
          executionContext,
          input.meetingId,
        ),
      ),
    );
  }

  @McpTool(catalogTool("update_meeting"))
  async updateMeeting(
    _ctx: OwnershipContext,
    input: ToolInput<typeof schemas.UpdateMeetingShape>,
    executionContext: ExecutionContext,
  ) {
    const { meetingId, ...changes } = input;
    return text(
      toMeetingView(
        await this.meetingService.updateMeeting(
          executionContext,
          meetingId,
          changes,
        ),
      ),
    );
  }

  @McpTool(catalogTool("cancel_meeting"))
  async cancelMeeting(
    _ctx: OwnershipContext,
    input: ToolInput<typeof schemas.CancelMeetingShape>,
    executionContext: ExecutionContext,
  ) {
    return text(
      toMeetingView(
        await this.meetingService.cancelConfirmed(
          executionContext,
          input.meetingId,
          input.confirm,
        ),
      ),
    );
  }

  // ── Call Session tools ─────────────────────────────────────

  @McpTool(catalogTool("list_call_sessions"))
  async listCallSessions(
    _ctx: OwnershipContext,
    input: ToolInput<typeof schemas.ListCallSessionsShape>,
    executionContext: ExecutionContext,
  ) {
    const { data, total, page, limit } =
      await this.callSessionService.listForOwner(executionContext, {
        ...input,
        limit: input.limit ?? 10,
      });
    return text({
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      sessions: data.map(toCallSessionView),
    });
  }

  @McpTool(catalogTool("create_call_session"))
  async createCallSession(
    ctx: OwnershipContext,
    input: CreateCallSessionInput,
  ) {
    const { session, items, rawToken } =
      await this.callSessionService.createSession({
        userId: ctx.userId,
        organizationId: ctx.organizationId ?? null,
        campaignId: input.campaignId ?? null,
        title: input.title ?? null,
        contacts: input.contacts,
        expiresInMinutes: input.expiresInMinutes ?? null,
        maxCalls: input.maxCalls ?? null,
        metadata: input.metadata ?? null,
        source: CallSessionSource.mcp,
        actorUserId: ctx.userId,
      });

    return text({
      callSessionId: session.id,
      joinUrl: this.buildJoinUrl(rawToken),
      expiresAt: session.expiresAt,
      contactsCount: items.length,
      status: session.status,
    });
  }

  @McpTool(catalogTool("update_call_session"))
  async updateCallSession(
    ctx: OwnershipContext,
    input: UpdateCallSessionInput,
  ) {
    const updated = await this.callSessionService.updateSession(
      ctx,
      input.callSessionId,
      {
        title: input.title ?? undefined,
        campaignId:
          input.campaignId === undefined ? undefined : input.campaignId,
        expiresInMinutes: input.expiresInMinutes ?? null,
        metadata: input.metadata ?? null,
        contacts: input.contacts ?? null,
        actorSource: CallSessionActorSource.mcp,
        actorUserId: ctx.userId,
      },
    );
    return text({
      callSessionId: updated.id,
      status: updated.status,
      updated: true,
    });
  }

  @McpTool(catalogTool("delete_call_session"))
  async deleteCallSession(
    ctx: OwnershipContext,
    input: DeleteCallSessionInput,
  ) {
    const session = await this.callSessionService.revokeSession(
      ctx,
      input.callSessionId,
      { source: CallSessionActorSource.mcp, userId: ctx.userId },
    );
    return text({
      callSessionId: session.id,
      deleted: true,
      status: session.status,
    });
  }

  @McpTool(catalogTool("get_call_session"))
  async getCallSession(
    ctx: OwnershipContext,
    input: GetCallSessionInput,
    executionContext?: ExecutionContext,
  ) {
    // A member opens only the sessions list_call_sessions lists them.
    const { session, items, hasActiveToken } =
      await this.callSessionService.getOwnedSessionWithItems(
        executionContext ?? ctx,
        input.callSessionId,
      );
    return text({
      callSessionId: session.id,
      title: session.title,
      userId: session.userId,
      organizationId: session.organizationId,
      campaignId: session.campaignId,
      status: session.status,
      expiresAt: session.expiresAt,
      contactsCount: items.length,
      callsCompleted: session.callsCompleted,
      joinUrlAvailable: hasActiveToken,
    });
  }

  // ── Contact write tools ────────────────────────────────────

  @McpTool(catalogTool("create_contact"))
  async createContact(
    _ctx: OwnershipContext,
    input: CreateContactInput,
    execution: ExecutionContext,
  ) {
    const created = await this.contactService.createContact(execution, input);

    return text({
      ok: true,
      created: true,
      contact: toContactSummary(created),
    });
  }

  @McpTool(catalogTool("upsert_contact"))
  async upsertContact(
    _ctx: OwnershipContext,
    input: UpsertContactInput,
    execution: ExecutionContext,
  ) {
    const { contact, created } = await this.contactService.upsertContact(
      execution,
      input,
    );
    return text({ ok: true, created, contact: toContactSummary(contact) });
  }

  @McpTool(catalogTool("add_contact_note"))
  async addContactNote(
    _ctx: OwnershipContext,
    input: AddContactNoteInput,
    execution: ExecutionContext,
  ) {
    const note = await this.contactService.addNoteForOwner(
      execution,
      input.contactId,
      {
        content: input.content,
      },
    );
    return text({ ok: true, note: toContactNote(note) });
  }

  @McpTool(catalogTool("update_contact"))
  async updateContact(
    _ctx: OwnershipContext,
    { contactId, ...patch }: UpdateContactInput,
    execution: ExecutionContext,
  ) {
    const updated = await this.contactService.updateContact(
      execution,
      contactId,
      patch,
    );

    return text({
      ok: true,
      updated: true,
      contact: toContactSummary(updated),
    });
  }

  @McpTool(catalogTool("delete_contact"))
  async deleteContact(
    _ctx: OwnershipContext,
    input: DeleteContactInput,
    execution: ExecutionContext,
  ) {
    try {
      const deleted = await this.contactService.deleteConfirmed(
        execution,
        input.contactId,
        input.confirmPhoneNumber,
        input.confirm,
      );
      return text({
        ok: true,
        deleted: true,
        contactId: deleted.id,
        phoneNumber: deleted.phoneNumber,
      });
    } catch (error) {
      if (!(error instanceof ContactDeleteConfirmationError)) throw error;
      return text({
        ok: false,
        deleted: false,
        error:
          error.reason === "phone"
            ? "confirmPhoneNumber does not match the contact's stored phoneNumber. Re-fetch with get_contact and ask the user to confirm before retrying."
            : error.message,
      });
    }
  }

  // ── Lead prospecting tools (Apollo / Prospeo) ─────────────

  @McpTool(catalogTool("search_leads"))
  async searchLeads(ctx: OwnershipContext, input: SearchLeadsInput) {
    const filters: LeadSearchFilters = {
      keywords: input.keywords,
      jobTitles: input.jobTitles,
      jobTitlesExclude: input.jobTitlesExclude,
      seniorities: input.seniorities,
      departments: input.departments,
      personCountries: input.personCountries,
      personCities: input.personCities,
      industries: input.industries,
      companyDomains: input.companyDomains,
      companyNames: input.companyNames,
      employeeCountRanges: input.employeeCountRanges,
      technologies: input.technologies,
      hasEmail: input.hasEmail,
      hasPhone: input.hasPhone,
      emailVerified: input.emailVerified,
    };

    const { job, result, cached } = await this.leadSearchService.searchLeads(
      ctx,
      filters,
      {
        provider: input.provider as EnrichmentProviderType | undefined,
        page: input.page,
        perPage: input.perPage,
      },
    );

    return text({
      ok: true,
      jobId: job.id,
      provider: job.provider,
      cached,
      page: result.page,
      perPage: result.perPage,
      total: result.total,
      hasMore: result.hasMore,
      results: result.results.map((c) => ({
        externalId: c.externalId,
        confidence: c.confidence,
        person: {
          fullName: c.person.fullName,
          jobTitle: c.person.jobTitle,
          seniority: c.person.seniority,
          department: c.person.department,
          linkedinUrl: c.person.linkedinUrl,
          location: c.person.location,
          emailsAvailable: (c.person.emails?.length ?? 0) > 0,
          phonesAvailable: (c.person.phones?.length ?? 0) > 0,
        },
        company: c.company
          ? {
              name: c.company.name,
              domain: c.company.domain,
              industry: c.company.industry,
              employeeCount: c.company.employeeCount,
            }
          : null,
      })),
    });
  }

  @McpTool(catalogTool("reveal_lead"))
  async revealLead(ctx: OwnershipContext, input: RevealLeadInput) {
    const result = await this.leadSearchService.revealCandidate(
      ctx,
      input.jobId,
      input.externalId,
      { revealPhone: input.revealPhone ?? false },
    );

    return text({
      ok: true,
      contactId: result.contactId,
      emailRevealed: result.emailRevealed,
      phoneRevealed: result.phoneRevealed,
      person: {
        fullName: result.candidate.person.fullName,
        jobTitle: result.candidate.person.jobTitle,
        emails: result.candidate.person.emails?.map((e) => e.value) ?? [],
        phones: result.candidate.person.phones?.map((p) => p.value) ?? [],
      },
      company: result.candidate.company
        ? {
            name: result.candidate.company.name,
            domain: result.candidate.company.domain,
          }
        : null,
    });
  }

  @McpTool(catalogTool("import_leads_as_contacts"))
  async importLeadsAsContacts(ctx: OwnershipContext, input: ImportLeadsInput) {
    const result = await this.leadSearchService.importFromJob(
      ctx,
      input.jobId,
      input.externalIds,
      { tagIds: input.tagIds },
    );

    if (!result) {
      return text({
        ok: false,
        imported: 0,
        error: "None of the provided externalIds match candidates in this job.",
      });
    }

    return text({
      ok: true,
      imported: result.importedContactIds.length,
      duplicates: result.duplicates,
      errors: result.errors,
      contactIds: result.importedContactIds,
    });
  }

  // ── Campaigns ──────────────────────────────────────────────

  @McpTool(catalogTool("list_campaigns"))
  async listCampaigns(ctx: OwnershipContext, input: ListCampaignsInput) {
    const { data, meta } = await this.campaignService.listForClient(ctx, {
      search: input.search,
      status: input.status,
      page: input.page ?? 1,
      limit: input.limit ?? 10,
    });

    return text({
      total: meta.total,
      page: meta.page,
      totalPages: meta.totalPages,
      limit: meta.limit,
      campaigns: data.map((campaign) => toCampaignView(campaign)),
    });
  }

  @McpTool(catalogTool("get_campaign"))
  async getCampaign(ctx: OwnershipContext, input: GetCampaignInput) {
    const campaign = await this.campaignService.getForClient(
      ctx,
      input.campaignId,
    );

    return text(toCampaignView(campaign, { full: true }));
  }

  @McpTool(catalogTool("update_campaign_status"))
  async updateCampaignStatus(
    ctx: OwnershipContext,
    input: UpdateCampaignStatusInput,
  ) {
    this.assertOrganization(ctx);
    await this.assertOrgAdmin(ctx);

    const updated = await this.campaignConfigService.transitionStatus(
      ctx,
      input.campaignId,
      input.status,
    );

    return text({
      ok: true,
      campaignId: updated.id,
      name: updated.name,
      status: updated.status,
    });
  }

  @McpTool(catalogTool("list_campaign_leads"))
  async listCampaignLeads(
    ctx: OwnershipContext,
    input: ListCampaignLeadsInput,
  ) {
    const { data, meta } = await this.campaignService.getLeadsForClient(
      ctx,
      input.campaignId,
      { page: input.page ?? 1, limit: input.limit ?? 10, status: input.status },
    );

    return text({
      total: meta.total,
      page: meta.page,
      totalPages: meta.totalPages,
      limit: meta.limit,
      campaignId: input.campaignId,
      status: input.status ?? null,
      leads: data.map(toCampaignLeadView),
    });
  }

  @McpTool(catalogTool("add_campaign_leads"))
  async addCampaignLeads(ctx: OwnershipContext, input: AddCampaignLeadsInput) {
    this.assertOrganization(ctx);
    await this.assertOrgAdmin(ctx);

    const result = await this.campaignService.addLeadsManually(
      ctx,
      input.campaignId,
      input.leads,
    );

    return text({
      ok: result.success,
      campaignId: input.campaignId,
      ...result.summary,
    });
  }

  @McpTool(catalogTool("delete_campaign_lead"))
  async deleteCampaignLead(
    ctx: OwnershipContext,
    input: DeleteCampaignLeadInput,
  ) {
    this.assertOrganization(ctx);
    await this.assertOrgAdmin(ctx);

    if (input.confirm !== true) {
      return text({
        ok: false,
        deleted: false,
        error:
          "confirm must be the literal boolean true to remove a lead from a campaign.",
      });
    }

    await this.campaignService.deleteLead(ctx, input.campaignId, input.leadId);

    return text({
      ok: true,
      deleted: true,
      campaignId: input.campaignId,
      leadId: input.leadId,
    });
  }

  @McpTool(catalogTool("get_campaign_analytics"))
  async getCampaignAnalytics(
    ctx: OwnershipContext,
    input: GetCampaignAnalyticsInput,
  ) {
    return text(
      await this.outboundAnalyticsService.getCampaignReport(
        ctx,
        input.campaignId,
        input,
      ),
    );
  }

  // ── Call analytics + day activity ──────────────────────────

  @McpTool(catalogTool("get_call_analytics"))
  async getCallAnalytics(ctx: OwnershipContext, input: GetCallAnalyticsInput) {
    return text(
      await this.dashboardService.getCallAnalytics(
        ctx,
        await this.isOrgAdmin(ctx),
        input,
      ),
    );
  }

  @McpTool(catalogTool("query_call_analytics"))
  async queryCallAnalytics(
    ctx: OwnershipContext,
    input: ToolInput<typeof schemas.QueryCallAnalyticsShape>,
  ) {
    return text(
      await this.dashboardService.getCallAnalytics(
        ctx,
        await this.isOrgAdmin(ctx),
        {
          ...input,
          aiAgent: optionalAgentFilter(input.agentId),
        },
      ),
    );
  }

  @McpTool(catalogTool("get_day_activity"))
  async getDayActivity(ctx: OwnershipContext, input: GetDayActivityInput) {
    const { window, calls, callbacks, meetings } =
      await this.dashboardService.getDayActivity(ctx, {
        date: input.date,
        utcOffset: input.utcOffset,
        campaignId: input.campaignId,
        outcome: input.outcome as CallOutcome[] | undefined,
        includeCallbacks: input.includeCallbacks,
        includeMeetings: input.includeMeetings,
        limit: input.limit,
        memberUserId: await this.callHistoryUserId(ctx),
      });
    const { start, end } = window;
    const { outcomeCounts } = calls;

    return text({
      date: input.date,
      utcOffset: input.utcOffset ?? "+00:00",
      window: { start: start.toISOString(), end: end.toISOString() },
      campaignId: input.campaignId ?? null,
      calls: {
        total: calls.total,
        returned: calls.data.length,
        // Counts cover the returned page only when total exceeds it.
        outcomeCounts,
        items: calls.data.map((call) =>
          this.serializeCallDetail(
            call as Parameters<typeof this.serializeCallDetail>[0],
          ),
        ),
      },
      ...(callbacks
        ? {
            callbacks: {
              total: callbacks.meta.total,
              items: callbacks.data.map((cb) => toCallbackSummary(cb)),
            },
          }
        : {}),
      ...(meetings
        ? {
            meetings: {
              total: meetings.meta.total,
              items: meetings.data.map((m) => ({
                meetingId: m.id,
                title: m.title,
                scheduledAt: m.scheduledAt,
                duration: m.duration,
                status: m.status,
                location: m.location,
                contactId: m.contactId,
              })),
            },
          }
        : {}),
    });
  }

  // ── Callbacks ──────────────────────────────────────────────

  @McpTool(catalogTool("list_callbacks"))
  async listCallbacks(
    ctx: OwnershipContext,
    input: ListCallbacksInput,
    executionContext?: ExecutionContext,
  ) {
    const owner = executionContext ?? {
      userId: ctx.userId,
      organizationId: ctx.organizationId ?? null,
    };
    const memberUserId = executionContext
      ? executionContext.memberScopeUserId
      : await this.callHistoryUserId(ctx);
    const { data, meta } = await this.callbackService.listForOwner(owner, {
      userId: memberUserId,
      viewerMemberId: memberUserId,
      status: input.status as CallbackStatus | undefined,
      page: input.page ?? 1,
      limit: input.limit ?? 10,
    });

    return text({
      total: meta.total,
      page: meta.page,
      totalPages: meta.totalPages,
      limit: meta.limit,
      status: input.status ?? null,
      callbacks: data.map((cb) => toCallbackSummary(cb)),
    });
  }

  // ── DNC (do-not-call suppression list) ─────────────────────

  @McpTool(catalogTool("list_dnc"))
  async listDnc(ctx: OwnershipContext, input: ListDncInput) {
    const { data, meta } = await this.complianceService.listDNC(ctx, {
      search: input.search,
      page: input.page ?? 1,
      limit: input.limit ?? 10,
    });

    return text({
      total: meta.total,
      page: meta.page,
      totalPages: meta.totalPages,
      limit: meta.limit,
      entries: data.map(toDncView),
    });
  }

  @McpTool(catalogTool("check_dnc"))
  async checkDnc(
    ctx: OwnershipContext,
    input: ToolInput<typeof schemas.CheckDncShape>,
  ) {
    return text(
      toDncCheck(
        input.phoneNumber,
        await this.complianceService.findOnDNC(ctx, input.phoneNumber),
      ),
    );
  }

  @McpTool(catalogTool("add_to_dnc"))
  async addToDnc(ctx: OwnershipContext, input: AddToDncInput) {
    return text(
      await this.complianceService.addNumbersToDNC(ctx, input, "mcp"),
    );
  }

  @McpTool(catalogTool("remove_from_dnc"))
  async removeFromDnc(ctx: OwnershipContext, input: RemoveFromDncInput) {
    if (input.confirm !== true) {
      return text({
        ok: false,
        removed: 0,
        error:
          "confirm must be the literal boolean true to release a number from the DNC list.",
      });
    }

    const removed = await this.complianceService.removeFromDNCByPhone(
      { userId: ctx.userId, organizationId: ctx.organizationId ?? null },
      input.phoneNumber,
    );

    return text({
      ok: removed > 0,
      removed,
      phoneNumber: input.phoneNumber,
      ...(removed === 0
        ? { error: "That number is not on this workspace's DNC list." }
        : {}),
    });
  }

  // ── AI pipelines (analysis results) ────────────────────────

  @McpTool(catalogTool("list_ai_pipelines"))
  async listAiPipelines(ctx: OwnershipContext) {
    await this.assertOrgAdmin(ctx);
    const pipelines =
      await this.pipelineActivationService.listPipelinesOverview(ctx);
    return text({ pipelines });
  }

  @McpTool(catalogTool("get_ai_pipeline_results"))
  async getAiPipelineResults(
    ctx: OwnershipContext,
    input: GetAiPipelineResultsInput,
  ) {
    await this.assertOrgAdmin(ctx);

    const descriptor = this.toPipelineDescriptor(input);
    const {
      summary,
      key,
      row,
      actions,
      objections: insights,
    } = await this.pipelineResults.getResults(ctx, {
      pipeline: input.pipeline as PipelineType,
      descriptor,
      status: (input.status ?? "pending") as PendingActionStatus,
    });

    return text({
      pipeline: summary.pipeline,
      context: {
        contextKey: key,
        contextType: row?.contextType ?? descriptor.type,
        label: row?.label ?? null,
        enabled: row?.enabled ?? false,
        lastRunAt: row?.lastRunAt ?? null,
        lastConfidence: row?.lastConfidence ?? null,
        newEligibleSinceLastRun: row?.newEligibleSinceLastRun ?? 0,
        pendingActionCount: row?.pendingActionCount ?? 0,
      },
      status: input.status ?? "pending",
      actions,
      ...(insights ? { objections: insights } : {}),
    });
  }

  @McpTool(catalogTool("create_lead_qualification_agent"))
  async createLeadQualificationAgent(
    ctx: OwnershipContext,
    input: CreateLeadQualificationAgentInput,
  ) {
    const agent = await this.voiceAgentService.create(ctx, {
      name: input.name,
      type: "lead_qualification",
      companyName: input.companyName,
      companyDescription: input.companyDescription,
      voiceId: input.voiceId,
      qualificationTemplateId: input.templateId,
      qualificationConfig: input.qualificationConfig,
    });
    return text({
      id: agent.id,
      name: agent.name,
      status: agent.status,
      type: agent.type,
      qualificationConfig: agent.qualificationConfig,
      qualificationVersion: agent.qualificationVersion,
    });
  }

  @McpTool(catalogTool("update_lead_qualification_agent"))
  async updateLeadQualificationAgent(
    ctx: OwnershipContext,
    input: UpdateLeadQualificationAgentInput,
  ) {
    const agent = await this.voiceAgentService.update(ctx, input.agentId, {
      qualificationConfig: input.qualificationConfig,
    });
    return text({
      id: agent.id,
      status: agent.status,
      qualificationConfig: agent.qualificationConfig,
      qualificationVersion: agent.qualificationVersion,
    });
  }

  @McpTool(catalogTool("list_lead_qualifications"))
  async listLeadQualifications(
    ctx: OwnershipContext,
    input: ListLeadQualificationsInput,
  ) {
    return text(
      await this.leadQualifications!.list(
        ctx,
        input,
        await this.callHistoryUserId(ctx),
      ),
    );
  }

  // ── AI Voice Agent tools ───────────────────────────────────

  @McpTool(catalogTool("list_ai_voice_agents"))
  async listAiVoiceAgents(
    ctx: OwnershipContext,
    input: ListAiVoiceAgentsInput,
  ) {
    const [page, types, callerNumbers] = await Promise.all([
      this.voiceAgentService.list(ctx, { limit: input.limit ?? 20 }),
      Promise.resolve(this.voiceAgentService.listTypes()),
      this.voiceAgentService.listCallerNumbers(ctx),
    ]);

    const numbersById = new Map(callerNumbers.map((n) => [n.id, n]));

    return text({
      agents: page.data.map((agent) => ({
        id: agent.id,
        name: agent.name,
        type: agent.type,
        status: agent.status,
        voice: agent.voiceLabel,
        callCount: agent.callCount,
        // Null means the agent has no number of its own: pass fromNumberId on
        // start_ai_voice_agent_call unless the workspace has exactly one.
        callsFrom: agent.callerNumberId
          ? (numbersById.get(agent.callerNumberId)?.phoneNumber ?? null)
          : null,
        createdAt: agent.createdAt,
      })),
      total: page.total,
      /** The numbers an agent in this workspace may be told to call from. */
      callerNumbers: callerNumbers.map((number) => ({
        id: number.id,
        phoneNumber: number.phoneNumber,
        country: number.isoCountry,
      })),
      variablesByType: Object.fromEntries(
        types.map((type) => [
          type.type,
          type.variables.map((variable) => ({
            key: variable.key,
            required: variable.required,
            description: variable.description,
          })),
        ]),
      ),
    });
  }

  @McpTool(catalogTool("search_ai_voice_agents"))
  async searchAiVoiceAgents(
    ctx: OwnershipContext,
    input: ToolInput<typeof schemas.SearchAiVoiceAgentsShape>,
  ) {
    const [result, callerNumbers] = await Promise.all([
      this.voiceAgentService.list(ctx, input),
      this.voiceAgentService.listCallerNumbers(ctx),
    ]);
    const numbersById = new Map(
      callerNumbers.map((number) => [number.id, number]),
    );
    return text({
      ...result,
      data: result.data.map((agent) => toPublicAgent(agent, numbersById)),
      callerNumbers,
      variablesByType: Object.fromEntries(
        this.voiceAgentService
          .listTypes()
          .map((type) => [type.type, type.variables]),
      ),
    });
  }

  @McpTool(catalogTool("get_ai_voice_agent"))
  async getAiVoiceAgent(
    ctx: OwnershipContext,
    input: ToolInput<typeof schemas.GetAiVoiceAgentShape>,
  ) {
    const [agent, numbers] = await Promise.all([
      this.voiceAgentService.getWithCallCount(ctx, input.agentId),
      this.voiceAgentService.listCallerNumbers(ctx),
    ]);
    return text(
      toPublicAgentDetail(agent, numbers, this.voiceAgentService.listTypes()),
    );
  }

  @McpTool(catalogTool("list_ai_voice_agent_calls"))
  async listAiVoiceAgentCalls(
    _ctx: OwnershipContext,
    input: ToolInput<typeof schemas.ListAiVoiceAgentCallsShape>,
    executionContext: ExecutionContext,
  ) {
    const { agentId, ...paging } = input;
    await this.voiceAgentService.require(executionContext, agentId);
    const result = await this.voiceAgentCallService.listCalls(
      executionContext,
      agentId,
      paging,
    );
    return text({
      ...result,
      data: result.data.map((call) =>
        this.voiceAgentResultService.toResult(call),
      ),
    });
  }

  @McpTool(catalogTool("list_qualification_templates"))
  async listQualificationTemplates() {
    return text(this.leadQualifications!.templates());
  }

  @McpTool(catalogTool("start_ai_voice_agent_call"))
  async startAiVoiceAgentCall(
    ctx: OwnershipContext,
    input: StartAiVoiceAgentCallInput,
    _execution?: ExecutionContext,
    /** Set only by the directory endpoint (MCP-011). */
    options?: { introduceAsAi: true },
  ) {
    const started = await this.voiceAgentCallService.startCallForClient(
      ctx,
      input.agentId,
      {
        to: input.to,
        fromNumberId: input.fromNumberId,
        variables: input.variables,
        metadata: input.metadata,
      },
      {
        // A personal key acts as its user in the active workspace. Different
        // keys and transports for that principal replay the same operation.
        scope: `personal:${ctx.userId}:${ctx.organizationId ?? "personal"}`,
        idempotencyKey: input.idempotencyKey,
        dispatchSource: "agent_mcp",
        introduceAsAi: options?.introduceAsAi,
      },
    );

    return text({
      ok: true,
      callId: started.id,
      status: started.status,
      ...(input.idempotencyKey
        ? { idempotent_replayed: started.replayed }
        : {}),
      note:
        started.status === "queued"
          ? "The call is waiting for call capacity and has not been dialed. Poll get_ai_voice_agent_call: it becomes initiating when it is placed."
          : "The conversation runs asynchronously. Poll get_ai_voice_agent_call for the outcome.",
    });
  }

  @McpTool(catalogTool("cancel_ai_voice_agent_call"))
  async cancelAiVoiceAgentCall(
    ctx: OwnershipContext,
    input: CancelAiVoiceAgentCallInput,
  ) {
    if (input.confirm !== true) {
      throw new BadRequestException("Confirm cancelling this queued call.");
    }
    const cancelled = await this.voiceAgentCallService.cancelQueued(
      ctx,
      input.callId,
      {
        memberUserId: await this.callHistoryUserId(ctx),
      },
    );
    return text({ ok: true, callId: cancelled.id, status: cancelled.status });
  }

  @McpTool(catalogTool("get_ai_voice_agent_call"))
  async getAiVoiceAgentCall(
    ctx: OwnershipContext,
    input: GetAiVoiceAgentCallInput,
    _execution?: ExecutionContext,
    /** Set only by the directory endpoint (MCP-011). */
    options?: { onlyIntroducedAsAi: true },
  ) {
    const call = await this.voiceAgentCallService.requireCall(
      ctx,
      input.callId,
    );
    if (
      options?.onlyIntroducedAsAi &&
      !this.voiceAgentCallService.introducedAsAi(call)
    ) {
      throw new ForbiddenException(
        "This call was not started from this connector, so its result is only available in Ringee.",
      );
    }
    return text(this.voiceAgentResultService.toResult(call));
  }
  @McpTool(catalogTool("list_tags"))
  async listTags(ctx: OwnershipContext) {
    return text({ tags: (await this.tags.listTags(ctx)).map(toTagView) });
  }

  @McpTool(catalogTool("list_contact_lists"))
  async listContactLists(
    _ctx: OwnershipContext,
    input: ToolInput<typeof schemas.ListContactListsShape>,
    executionContext: ExecutionContext,
  ) {
    const { data, meta } = await this.lists.list(
      contactListReadActor(executionContext),
      { ...input, limit: input.limit ?? 10 },
    );
    return text({ ...meta, lists: data.map(toContactListView) });
  }

  @McpTool(catalogTool("get_contact_list"))
  async getContactList(
    _ctx: OwnershipContext,
    input: ToolInput<typeof schemas.ContactListIdShape>,
    executionContext: ExecutionContext,
  ) {
    return text(
      toContactListView(
        await this.lists.get(
          contactListReadActor(executionContext),
          input.listId,
        ),
      ),
    );
  }

  @McpTool(catalogTool("list_contact_list_entries"))
  async listContactListEntries(
    _ctx: OwnershipContext,
    input: ToolInput<typeof schemas.ListContactListEntriesShape>,
    executionContext: ExecutionContext,
  ) {
    const { listId, ...query } = input;
    const { data, meta } = await this.lists.listContacts(
      contactListReadActor(executionContext),
      listId,
      { ...query, limit: query.limit ?? 10 },
    );
    return text({ ...meta, listId, contacts: data });
  }

  @McpTool(catalogTool("who_am_i"))
  async whoAmI(
    _ctx: OwnershipContext,
    _input: Record<string, never>,
    executionContext: ExecutionContext,
  ) {
    return text(await this.personalKeys.describeCaller(executionContext));
  }
}
