import {
  Body,
  Controller,
  Delete,
  Get,
  BadRequestException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  ParseIntPipe,
  ParseUUIDPipe,
  UseInterceptors,
  UploadedFile,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  AvailableNumber,
  CurrentUser,
  NumberFeature,
  OrgAdminOnly,
  Public,
  TelephonyService,
  createOwnershipContext,
  resolveMemberFilter,
} from "@ringee/platform";
import { TelephonyCountryRate } from "@ringee/platform";
import {
  CallerIdService,
  NumberPurchasedService,
  RegulatoryDocumentService,
  TelephonyRateService,
} from "@ringee/services";
import {
  RequestCallerIdVerificationDto,
  SaveRequirementsDraftDto,
  SetCallerIdActiveDto,
  SubmitRequirementsDto,
  TransferPhoneNumberDto,
  ValidateAddressDto,
  VerifyCallerIdDto,
} from "@ringee/platform";
import {
  Call,
  CallStatus,
  CallOutcome,
  NumberPurchased,
  type CallHistoryFilters,
} from "@ringee/database";
import {
  historyViewer,
  optionalAgentFilter,
  optionalChoice,
  optionalText,
  optionalUuid,
} from "./history.query";
import { UserService, RecordingService, CallService } from "@ringee/services";

interface CurrentUserData {
  id: string;
  activeOrgId?: string | null;
  activeOrgRole?: string | null;
}

@Controller("telephony")
export class TelephonyController {
  constructor(
    private readonly telephonyService: TelephonyService,
    private readonly callerIdService: CallerIdService,
    private readonly userService: UserService,
    private readonly numberPurchasedService: NumberPurchasedService,
    private readonly callService: CallService,
    private readonly telephonyRateService: TelephonyRateService,
    private readonly recordingService: RecordingService,
    private readonly regulatoryDocumentService: RegulatoryDocumentService,
  ) {}

  // Not @Public(): the cached rate table is Ringee's own price list, and a
  // @Public() route has to carry its own proof of authorization (a provider
  // signature, a hashed token, an SDK session, an API key). These carry none,
  // and their only consumer is the authenticated dashboard rate page, which
  // already sends a Clerk token. If a signed-out pricing page ever needs these,
  // give them a real public-read guard rather than restoring a bare @Public().
  @Get("rates")
  async getRates(): Promise<TelephonyCountryRate[]> {
    return this.telephonyRateService.listRates();
  }

  @Get("rates/:codeOrName")
  async getRateByCountry(
    @Param("codeOrName") codeOrName: string,
  ): Promise<TelephonyCountryRate | null> {
    return this.telephonyRateService.findRateByCountry(codeOrName);
  }

  @Public()
  @Get("numbers/available/:country")
  async getNumbersByCountry(
    @Param("country") country: string,
    @Query("areaCode") areaCode?: string,
    @Query("numberType") numberType?: "local" | "toll_free" | "mobile",
    @Query("features") features?: string | string[],
    @Query("limit", ParseIntPipe) limit?: number,
  ): Promise<AvailableNumber[] | null> {
    if (!country) {
      throw new BadRequestException("Country is required");
    }

    return this.telephonyService.searchAvailableNumbers({
      countryCode: country,
      areaCode,
      numberType,
      features: parseFeatures(features),
      limit,
    });
  }

  /**
   * The dashboard's number search (authenticated): the same inventory as
   * `numbers/available/:country`, but a provider failure is answered as
   * `status: "failed"` instead of an empty list, so the screen can offer a
   * retry rather than "no numbers". The public route keeps its array.
   */
  @Get("numbers/lookup/:country")
  async lookupNumbers(
    @CurrentUser() user: CurrentUserData,
    @Param("country") country: string,
    @Query("areaCode") areaCode?: string,
    @Query("numberType") numberType?: string,
    @Query("features") features?: string | string[],
    @Query("limit") limit?: string,
  ) {
    const countryCode = (country ?? "").trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(countryCode)) {
      throw new BadRequestException("Choose a country.");
    }
    const type =
      numberType === "local" ||
      numberType === "toll_free" ||
      numberType === "mobile"
        ? numberType
        : undefined;
    const area = areaCode?.trim();
    if (area && !/^\d{1,6}$/.test(area)) {
      throw new BadRequestException("The area code is a few digits.");
    }
    const parsedLimit = Number(limit);
    return this.numberPurchasedService.lookupInventory(
      createOwnershipContext(user),
      {
        countryCode,
        numberType: type,
        areaCode: area || undefined,
        features: parseFeatures(features),
        limit:
          Number.isInteger(parsedLimit) && parsedLimit > 0
            ? Math.min(parsedLimit, 100)
            : 50,
      },
    );
  }

  @Public()
  @Get("numbers/requirements/:country")
  async getNumberRequirements(
    @Param("country") country: string,
    @Query("numberType")
    numberType?: "local" | "toll_free" | "mobile" | "national",
    @Query("action") action?: "ordering" | "porting",
  ) {
    if (!country) {
      throw new BadRequestException("Country is required");
    }

    return this.telephonyService.getRegulatoryRequirements({
      countryCode: country,
      phoneNumberType: numberType,
      action,
    });
  }

  @Get("caller-ids")
  async getCallerIds(@CurrentUser() user: CurrentUserData) {
    const ctx = createOwnershipContext(user);
    return this.callerIdService.getCallerIds(ctx);
  }

  /** The flat fee charged per caller-ID verification sent (for the UI to show). */
  @Get("caller-id/verification-fee")
  async getCallerIdVerificationFee() {
    return { fee: this.callerIdService.getVerificationFee() };
  }

  @OrgAdminOnly()
  @Post("caller-id")
  async requestVerification(
    @Body() body: RequestCallerIdVerificationDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = createOwnershipContext(user);
    return this.callerIdService.requestVerification(
      ctx,
      body.phoneNumber,
      body.method,
      body.extension,
      body.isoCountry,
      body.resend === true,
    );
  }

  @OrgAdminOnly()
  @Post("caller-id/:id/verify")
  async verifyVerification(
    @Body() body: VerifyCallerIdDto,
    @Param("id") id: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = createOwnershipContext(user);
    return this.callerIdService.verifyCallerId(ctx, id, body.verificationCode);
  }

  @OrgAdminOnly()
  @Patch("caller-id/:id/active")
  async setCallerIdActive(
    @Body() body: SetCallerIdActiveDto,
    @Param("id") id: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = createOwnershipContext(user);
    return this.callerIdService.setActive(ctx, id, body.active);
  }

  @OrgAdminOnly()
  @Delete("caller-id/:id")
  async deleteCallerId(
    @Param("id") id: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = createOwnershipContext(user);
    await this.callerIdService.removeCallerId(ctx, id);
    return { success: true };
  }

  @Get("phone-numbers")
  async getPhoneNumbers(
    @CurrentUser() user: CurrentUserData,
  ): Promise<NumberPurchased[]> {
    const ctx = createOwnershipContext(user);
    return this.numberPurchasedService.findByOwner(ctx);
  }

  @Get("phone-numbers/transfer-targets")
  @OrgAdminOnly()
  async getPhoneNumberTransferTargets(@CurrentUser() user: CurrentUserData) {
    return this.numberPurchasedService.getTransferTargets(user.id);
  }

  @Patch("phone-numbers/:id/workspace")
  @OrgAdminOnly()
  async transferPhoneNumber(
    @Param("id") id: string,
    @Body() body: TransferPhoneNumberDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.numberPurchasedService.transferWorkspace(
      user,
      id,
      body.organizationId ?? null,
    );
  }

  @Post("phone-numbers/:id/refresh-messaging")
  async refreshMessaging(
    @Param("id") id: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.numberPurchasedService.refreshMessagingCapabilities(
      createOwnershipContext(user),
      id,
    );
  }

  @Get("phone-numbers/:id/requirements")
  async getPendingNumberRequirements(
    @Param("id") id: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.numberPurchasedService.getNumberRequirements(
      createOwnershipContext(user),
      id,
    );
  }

  /** Lists the workspace's reusable regulatory-document bucket. */
  @Get("regulatory-documents")
  async listRegulatoryDocuments(@CurrentUser() user: CurrentUserData) {
    return this.regulatoryDocumentService.list(createOwnershipContext(user));
  }

  /** Uploads a document to the workspace bucket (not sent to Telnyx yet). */
  @Post("regulatory-documents")
  @UseInterceptors(
    FileInterceptor("file", {
      // Telnyx caps documents at 20 MB.
      limits: { fileSize: 20 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const allowed = [
          "application/pdf",
          "image/png",
          "image/jpeg",
          "image/jpg",
          "image/webp",
          "image/heic",
        ];
        if (allowed.includes(file.mimetype)) {
          cb(null, true);
        } else {
          cb(
            new BadRequestException(
              "Only PDF or image files (PNG, JPG, WEBP, HEIC) are allowed",
            ),
            false,
          );
        }
      },
    }),
  )
  async uploadRegulatoryDocument(
    @CurrentUser() user: CurrentUserData,
    @UploadedFile()
    file: { buffer: Buffer; originalname: string; mimetype: string },
  ) {
    if (!file) {
      throw new BadRequestException("No file uploaded");
    }

    return this.regulatoryDocumentService.upload(createOwnershipContext(user), {
      buffer: file.buffer,
      filename: file.originalname,
      contentType: file.mimetype,
    });
  }

  /** Removes a document from the workspace bucket. */
  @Delete("regulatory-documents/:id")
  async deleteRegulatoryDocument(
    @CurrentUser() user: CurrentUserData,
    @Param("id") id: string,
  ) {
    await this.regulatoryDocumentService.delete(
      createOwnershipContext(user),
      id,
    );
    return { success: true };
  }

  /** Validates an address against the carrier's strict address validator. */
  @Post("addresses/validate")
  async validateAddress(@Body() body: ValidateAddressDto) {
    return this.telephonyService.validateAddress(body);
  }

  /** Autosaves the verification form so a reload restores it. */
  @Put("phone-numbers/:id/requirements/draft")
  async saveNumberRequirementsDraft(
    @CurrentUser() user: CurrentUserData,
    @Param("id") id: string,
    @Body() body: SaveRequirementsDraftDto,
  ) {
    return this.numberPurchasedService.saveRequirementDraft(
      createOwnershipContext(user),
      id,
      body.requirements,
    );
  }

  @Post("phone-numbers/:id/requirements/submit")
  async submitNumberRequirements(
    @CurrentUser() user: CurrentUserData,
    @Param("id") id: string,
    @Body() body: SubmitRequirementsDto,
  ) {
    return this.numberPurchasedService.submitNumberRequirements(
      createOwnershipContext(user),
      id,
      body.requirements,
    );
  }

  @Get("calls")
  async getCalls(
    @CurrentUser() user: CurrentUserData,
    @Query()
    query: CallHistoryQuery & {
      page?: number;
      limit?: number;
      status?: CallStatus[];
      excludeCampaignCalls?: string;
      includeMeetings?: string;
      includeTranscriptions?: string;
      /** `activity`: each call with what the Activities screen shows. */
      include?: string;
      orderBy?: "createdAt" | "startedAt" | "endedAt";
      sortDirection?: "asc" | "desc";
    } = {},
  ): Promise<{
    data: Call[];
    total: number;
    page: number;
    totalPages: number;
  }> {
    const ctx = createOwnershipContext(user);

    // Role-based member scoping: members are pinned to their own calls; admins
    // may request a specific member (or all); freelancers see their own.
    return this.callService.listByOwnerPaginated(ctx, {
      page: query.page,
      limit: query.limit,
      status: query.status,
      includeTranscriptions: query.includeTranscriptions === "true",
      ...callHistoryFilters(user, query),
      orderBy:
        optionalChoice(query.orderBy, "orderBy", CALL_HISTORY_ORDERS) ??
        "createdAt",
      sortDirection:
        optionalChoice(query.sortDirection, "sortDirection", SORT_DIRECTIONS) ??
        "desc",
      excludeCampaignCalls: query.excludeCampaignCalls === "true",
      includeMeetings: query.includeMeetings === "true",
      includeActivityContext: query.include === "activity",
    });
  }

  /**
   * The counts above the Activities list, over every call the filters match:
   * how many each direction holds, and within the chosen one the calls,
   * the connected ones (CALL-012), their talk time and the meetings booked.
   *
   * Declared before `calls/:id`, which would otherwise take "summary" for an id.
   */
  @Get("calls/summary")
  async getCallSummary(
    @CurrentUser() user: CurrentUserData,
    @Query() query: CallHistoryQuery = {},
  ) {
    return this.callService.summarizeHistory(
      createOwnershipContext(user),
      callHistoryFilters(user, query),
    );
  }

  /**
   * What the Activities filters offer: the people, AI voice agents, numbers,
   * campaigns, companies and outcomes in the calls the caller may see in the
   * period, and the lists they may see. A member is offered only what is in
   * their own calls, and no other people.
   */
  @Get("calls/filter-options")
  async getCallFilterOptions(
    @CurrentUser() user: CurrentUserData,
    @Query("dateFrom") dateFrom?: string,
    @Query("dateTo") dateTo?: string,
  ) {
    const viewer = historyViewer(user);
    return this.callService.historyFilterOptions(
      createOwnershipContext(user),
      {
        userId: viewer.userId,
        viewerMemberId: viewer.viewerMemberId,
        dateFrom: parseDateBoundQuery(dateFrom, "dateFrom"),
        dateTo: parseDateBoundQuery(dateTo, "dateTo"),
      },
      { includeUsers: viewer.seesTeam },
    );
  }

  /**
   * The AI voice agents in the calls the caller may see in the period: the
   * call history's agent filter. A member is offered only the agents in their
   * own calls. Declared before `calls/:id`, which would take "agents" for an id.
   */
  @Get("calls/agents")
  async getCallAgents(
    @CurrentUser() user: CurrentUserData,
    @Query("dateFrom") dateFrom?: string,
    @Query("dateTo") dateTo?: string,
  ) {
    return this.callService.historyAgentOptions(createOwnershipContext(user), {
      userId: historyViewer(user).userId,
      dateFrom: parseDateBoundQuery(dateFrom, "dateFrom"),
      dateTo: parseDateBoundQuery(dateTo, "dateTo"),
    });
  }

  @Get("calls/by-session/:sessionId")
  async getCallBySession(
    @CurrentUser() user: CurrentUserData,
    @Param("sessionId") sessionId: string,
  ): Promise<Call | null> {
    return this.callService.findOneBySessionIdForOwner(
      createOwnershipContext(user),
      sessionId,
      { participantUserId: resolveMemberFilter(user) },
    );
  }

  /** Adjacent calls in the same filtered, member-scoped history result. */
  @Get("calls/:id/navigation")
  async getCallNavigation(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
    @Query()
    query: {
      dateFrom?: string;
      dateTo?: string;
      userId?: string;
      agentId?: string;
    } = {},
  ) {
    const ctx = createOwnershipContext(user);
    const requestedUserId = query.userId === "me" ? ctx.userId : query.userId;
    const dateFrom = parseDateBoundQuery(query.dateFrom, "dateFrom");
    const dateTo = parseDateBoundQuery(query.dateTo, "dateTo");

    return this.callService.getNavigationForOwner(ctx, id, {
      filterUserId: resolveMemberFilter(user, requestedUserId),
      dateFrom,
      dateTo,
      aiAgent: optionalAgentFilter(query.agentId),
    });
  }

  /**
   * One call, with every relation the detail screen renders.
   *
   * Declared after `calls/by-session/:sessionId` on purpose: Nest matches in
   * declaration order, and a `:id` above it would swallow the literal segment.
   *
   * Member scoping is the same rule the list applies — an organization member
   * may open their own calls, an admin any call in the workspace — so the two
   * screens can never disagree about what a member is allowed to see.
   */
  @Get("calls/:id")
  async getCallDetail(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.callService.getDetailForOwner(
      createOwnershipContext(user),
      id,
      {
        filterUserId: resolveMemberFilter(user),
      },
    );
  }

  @Post("recordings/start")
  async start(
    @CurrentUser() user: CurrentUserData,
    @Body("callSessionId") callSessionId: string,
  ) {
    const call = await this.callService.findOneBySessionIdForOwner(
      createOwnershipContext(user),
      callSessionId,
      { participantUserId: resolveMemberFilter(user) },
    );

    if (!call) {
      throw new NotFoundException("Call not found");
    }

    const recording = await this.recordingService.createRecording({
      callId: call.id,
    });

    await this.telephonyService.startRecording(call.callControlId!);

    return recording;
  }

  @Post("recordings/stop")
  async stop(
    @CurrentUser() user: CurrentUserData,
    @Body("recordingId") recordingId: string,
    @Body("callSessionId") callSessionId: string,
  ) {
    if (!recordingId || !callSessionId) {
      throw new BadRequestException(
        "Recording ID and call session ID are required",
      );
    }

    const call = await this.callService.findOneBySessionIdForOwner(
      createOwnershipContext(user),
      callSessionId,
      { participantUserId: resolveMemberFilter(user) },
    );

    if (!call) {
      throw new NotFoundException("Call not found");
    }

    const recording = await this.recordingService.getRecordingForCall(
      call.id,
      recordingId,
    );

    if (!recording) {
      throw new NotFoundException("Recording not found");
    }

    await this.recordingService.updateRecording(recording.id, {
      status: "processing",
    });

    await this.telephonyService.stopRecording(call.callControlId!);

    return recording;
  }
}

const ALLOWED_FEATURES: ReadonlySet<NumberFeature> = new Set([
  "sms",
  "mms",
  "voice",
  "fax",
  "emergency",
  "hd_voice",
  "international_sms",
  "local_calling",
]);

function parseFeatures(
  raw: string | string[] | undefined,
): NumberFeature[] | undefined {
  if (!raw) return undefined;
  const parts = (Array.isArray(raw) ? raw : raw.split(","))
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const valid = parts.filter((part): part is NumberFeature =>
    ALLOWED_FEATURES.has(part as NumberFeature),
  );
  return valid.length > 0 ? Array.from(new Set(valid)) : undefined;
}

/** The query parameters of the call history and its summary. */
interface CallHistoryQuery {
  search?: string;
  direction?: string;
  line?: string;
  listId?: string;
  company?: string;
  callId?: string;
  campaignId?: string;
  contactId?: string;
  userId?: string;
  /** An AI voice agent's id, `any` or `none` (people's calls). */
  agentId?: string;
  outcome?: string | string[];
  dateFrom?: string;
  dateTo?: string;
}

const CALL_HISTORY_ORDERS = ["createdAt", "startedAt", "endedAt"] as const;
const SORT_DIRECTIONS = ["asc", "desc"] as const;
const CALL_DIRECTIONS = ["inbound", "outbound"] as const;
const CALL_OUTCOMES = Object.values(CallOutcome) as CallOutcome[];

/**
 * The call history's filters, checked: whose calls (`historyViewer` — a
 * member is always narrowed to themselves), who handled them (an AI voice
 * agent, any, or people), a search, a direction, a line, a list, a company,
 * a campaign, outcomes and a date range.
 */
function callHistoryFilters(
  user: CurrentUserData,
  query: CallHistoryQuery,
): CallHistoryFilters {
  const viewer = historyViewer(user, query.userId);
  const outcomes =
    query.outcome === undefined
      ? undefined
      : (Array.isArray(query.outcome) ? query.outcome : [query.outcome]).map(
          (outcome) => {
            if (!CALL_OUTCOMES.includes(outcome as CallOutcome))
              throw new BadRequestException(`Unknown outcome: ${outcome}`);
            return outcome as CallOutcome;
          },
        );
  return {
    userId: viewer.userId,
    viewerMemberId: viewer.viewerMemberId,
    search: optionalText(query.search, "search", 100),
    direction: optionalChoice(query.direction, "direction", CALL_DIRECTIONS),
    line: optionalText(query.line, "line", 32),
    listId: optionalUuid(query.listId, "listId"),
    company: optionalText(query.company, "company"),
    callId: optionalUuid(query.callId, "callId"),
    campaignId: optionalUuid(query.campaignId, "campaignId"),
    contactId: optionalUuid(query.contactId, "contactId"),
    aiAgent: optionalAgentFilter(query.agentId),
    outcome: outcomes,
    dateFrom: parseDateBoundQuery(query.dateFrom, "dateFrom"),
    dateTo: parseDateBoundQuery(query.dateTo, "dateTo"),
  };
}

function parseDateBoundQuery(
  raw: string | undefined,
  field: "dateFrom" | "dateTo",
): string | undefined {
  if (raw === undefined) return undefined;

  const value = raw.trim();
  if (!value || Number.isNaN(new Date(value).getTime())) {
    throw new BadRequestException(`${field} must be a valid date`);
  }

  return value;
}
