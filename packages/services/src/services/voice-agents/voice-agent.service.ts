import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "crypto";
import { apiConfiguration } from "@ringee/configuration";
import {
  InboundRouteRepository,
  AiVoiceAgent,
  AiVoiceAgentAmdMode,
  AiVoiceAgentCustomVoice,
  AiVoiceAgentRepository,
  AiVoiceAgentStatus,
  AiVoiceAgentType,
  AiVoiceAgentVoicemailAction,
  CalendarIntegrationRepository,
  NumberKind,
  OutboundSource,
  Prisma,
  type AiVoiceAgentWithSources,
} from "@ringee/database";
import {
  describeTelnyxError,
  CURATED_VOICE_LANGUAGES,
  validateVoiceCloneSample,
  type VoiceCloneInput,
  type VoiceClone,
  hashApiKey,
  LlmCredentialVerifier,
  resolveVoiceAgentModel,
  voiceAgentInsightsToken,
  VoiceAgentProviderService,
  type OwnershipContext,
  type VoiceAgentConfig,
  type VoiceAgentLlmProvider,
  type VoiceAgentVoice,
} from "@ringee/platform";
import { LeadQualificationService } from "./qualification/lead-qualification.service";
import { qualificationTemplate } from "./qualification/qualification-templates";
import type { LeadQualificationConfig } from "@ringee/platform";
import { CalendarService } from "../calendar.service";
import { CreditService } from "../credit.service";
import { calculateVoiceClonePrice } from "./voice-clone-pricing";
import {
  machineDetectionOffer,
  voicemailDetectionFor,
  voicemailDetectionSynced,
  type MachineDetectionOffer,
} from "./voice-agent-machine-detection";
import { NumberPurchasedService } from "../number.purchased.service";
import { VoiceAgentBlueprintRegistry } from "./blueprints/voice-agent-blueprint.registry";
import { assertVoiceAgentAccess } from "./voice-agent-access";
import { CompanyProfileService } from "./company-profile.service";
import { VoiceAgentHandoffService } from "./automations/voice-agent-handoff.service";
import {
  composeVoiceAgentInstructions,
  readVoiceAgentConversationSettings,
  VOICE_AGENT_DELIVERY_INSTRUCTIONS,
  voiceAgentRuntimeVariables,
} from "./voice-agent-conversation";
import {
  DEFAULT_ANALYSIS_SETTINGS,
  voiceAgentKnowledgeStoreName,
  type VoiceAgentAnalysisSettings,
  type VoiceAgentBlueprintInsights,
  type VoiceAgentConversationSettings,
  type VoiceAgentExtractionField,
  type VoiceAgentPromptContext,
} from "./voice-agent.types";

/** How long the curated voice list is reused before refetching. */
const VOICE_CACHE_TTL_MS = 60 * 60 * 1000;

/**
 * What a voice says in its preview. One line per language Ringee curates, so a
 * user hears the voice speaking the language the agent will actually use rather
 * than an English sample with a foreign accent.
 */
const VOICE_PREVIEW_SAMPLES: Record<string, string> = {
  en: "Hi, this is Alex. I'm calling about your appointment tomorrow — does ten in the morning still work for you?",
  es: "Hola, le llamo por su cita de mañana. ¿Le sigue viniendo bien a las diez de la mañana?",
  pt: "Olá, estou ligando por causa do seu agendamento de amanhã. As dez da manhã ainda funciona para você?",
  fr: "Bonjour, je vous appelle au sujet de votre rendez-vous de demain. Dix heures du matin vous convient toujours ?",
  de: "Hallo, ich rufe wegen Ihres Termins morgen an. Passt Ihnen zehn Uhr morgens immer noch?",
  it: "Salve, la chiamo per il suo appuntamento di domani. Le dieci di mattina va ancora bene?",
};

/**
 * Previews are the same few seconds of audio every time, and the provider bills
 * per render, so a rendered sample is kept for the process's lifetime. The
 * catalogue is capped per locale, which bounds this map to the size of the
 * picker.
 */
const VOICE_PREVIEW_CACHE_LIMIT = 200;

export interface SaveVoiceAgentInput {
  qualificationConfig?: LeadQualificationConfig;
  name?: string;
  modelProvider?: VoiceAgentLlmProvider;
  /** Present only when the user is setting or replacing a credential. */
  apiKey?: string;
  voiceId?: string | null;
  /** Company context this agent speaks for; see `CompanyProfileService`. */
  companyName?: string | null;
  companyWebsite?: string | null;
  companyDescription?: string | null;
  analysis?: Partial<
    Pick<VoiceAgentAnalysisSettings, "summary" | "outcome" | "sentiment">
  >;
  extractionFields?: VoiceAgentExtractionField[];
  /** Editable prompt, greeting and post-conversation behaviour. */
  conversation?: VoiceAgentConversationSettings;
  /**
   * The number the agent presents. `null` clears the assignment, which puts the
   * choice back on whoever triggers the call.
   */
  callerNumberId?: string | null;
  /**
   * The Ringee calendar this agent books against. `null` means the workspace's
   * global calendar, which is what an agent with no selection has always used.
   */
  calendarId?: string | null;
  /**
   * Legacy external destination: the Google/Microsoft account this agent's
   * events are pushed to. Preserved for agents configured before Ringee
   * calendars existed; it does not decide which calendar is booked.
   */
  calendarIntegrationId?: string | null;
  meetingDurationMinutes?: number;
  timezone?: string | null;
  meetingTitle?: string | null;
  /**
   * Answering-machine detection on the calls this agent places (AGENT-026).
   * Omitted fields keep what the agent has; a new agent starts with it on,
   * Standard, ending the call on a voicemail.
   */
  amdEnabled?: boolean;
  amdMode?: AiVoiceAgentAmdMode;
  voicemailAction?: AiVoiceAgentVoicemailAction;
  /** What `leave_message` says. Required with that action, kept otherwise. */
  voicemailMessage?: string | null;
}

/** A rendered voice sample, inlined so the browser can play it as a data URL. */
export interface VoiceAgentVoicePreview {
  voiceId: string;
  /** What the sample says, shown under the player. */
  text: string;
  contentType: string;
  audioBase64: string;
}

/**
 * A number this workspace may present on an AI agent call. The shape the picker
 * needs and nothing more — the eligibility rule itself stays in
 * `NumberPurchasedService.listOutboundCallerIds`.
 */
export interface VoiceAgentCallerNumber {
  id: string;
  phoneNumber: string;
  isoCountry: string;
  kind: NumberKind;
}

/** An agent as the list screen shows it: the row plus its call count. */
export interface VoiceAgentListItem extends AiVoiceAgent {
  callCount: number;
}

export interface VoiceAgentListPage {
  data: VoiceAgentListItem[];
  total: number;
  page: number;
  limit: number;
}

/** Detail response with nullable stored overrides resolved to blueprint values. */
export type VoiceAgentDetail = Omit<
  AiVoiceAgentWithSources,
  "conversationSettings"
> & {
  conversationSettings: VoiceAgentConversationSettings;
};

export interface CreateVoiceAgentInput extends SaveVoiceAgentInput {
  qualificationTemplateId?: string;
  name: string;
  type: AiVoiceAgentType;
}

/**
 * Agent lifecycle: what the user configures, and everything Ringee configures
 * on their behalf.
 *
 * The provider assistant is a projection of the database row — the row is the
 * source of truth, and every save re-derives the assistant from the blueprint,
 * workspace context and user-editable conversation settings. Tools, variable
 * schemas and safety constraints remain owned by the blueprint.
 */
@Injectable()
export class VoiceAgentService {
  private readonly logger = new Logger(VoiceAgentService.name);
  private voiceCache: { voices: VoiceAgentVoice[]; fetchedAt: number } | null =
    null;
  private readonly voicePreviews = new Map<string, VoiceAgentVoicePreview>();

  constructor(
    private readonly agents: AiVoiceAgentRepository,
    private readonly blueprints: VoiceAgentBlueprintRegistry,
    private readonly companyProfiles: CompanyProfileService,
    private readonly provider: VoiceAgentProviderService,
    private readonly credentials: LlmCredentialVerifier,
    private readonly calendars: CalendarIntegrationRepository,
    private readonly calendarService: CalendarService,
    private readonly numbers: NumberPurchasedService,
    private readonly credits: CreditService,
    private readonly inboundRoutes: InboundRouteRepository,
    private readonly handoffs: VoiceAgentHandoffService,
    @Optional() private readonly qualification?: LeadQualificationService,
  ) {}

  // ── Catalogue ────────────────────────────────────────────────

  /** The agent types offered on the create screen, with their variables. */
  listTypes() {
    return this.blueprints.all().map((blueprint) => ({
      type: blueprint.type,
      title: blueprint.title,
      summary: blueprint.summary,
      requiresCalendar: blueprint.requiresCalendar,
      variables: blueprint.variables,
      outcomes: blueprint.outcomes,
    }));
  }

  async listVoices(ctx?: OwnershipContext): Promise<VoiceAgentVoice[]> {
    if (!ctx) return this.listPublicVoices();
    assertVoiceAgentAccess(ctx);
    const [publicVoices, customVoices] = await Promise.all([
      this.listPublicVoices(),
      this.listCustomVoices(ctx),
    ]);
    return [...publicVoices, ...customVoices];
  }

  private async listPublicVoices(): Promise<VoiceAgentVoice[]> {
    const now = Date.now();
    if (
      this.voiceCache &&
      now - this.voiceCache.fetchedAt < VOICE_CACHE_TTL_MS
    ) {
      return this.voiceCache.voices;
    }
    const voices = await this.provider.listVoices();
    this.voiceCache = { voices, fetchedAt: now };
    return voices;
  }

  /** Check ownership before consulting the process-wide audio cache. */
  async previewVoice(
    ctx: OwnershipContext,
    voiceId: string,
  ): Promise<VoiceAgentVoicePreview> {
    assertVoiceAgentAccess(ctx);
    const voice = await this.resolveVoice(ctx, voiceId);
    if (!voice) throw new BadRequestException("That voice is not available.");
    const cached = this.voicePreviews.get(voiceId);
    if (cached) return cached;

    const text =
      VOICE_PREVIEW_SAMPLES[voice.language] ?? VOICE_PREVIEW_SAMPLES.en!;
    const { audio, contentType } = await this.provider.renderVoicePreview(
      voice.id,
      text,
    );

    const preview: VoiceAgentVoicePreview = {
      voiceId: voice.id,
      text,
      contentType,
      audioBase64: audio.toString("base64"),
    };
    if (this.voicePreviews.size >= VOICE_PREVIEW_CACHE_LIMIT) {
      this.voicePreviews.clear();
    }
    this.voicePreviews.set(voiceId, preview);
    return preview;
  }

  private clonePrice() {
    return calculateVoiceClonePrice(
      apiConfiguration.AI_VOICE_AGENT_CLONE_BASE_COST_USD,
      apiConfiguration.AI_VOICE_AGENT_CLONE_PROFIT_MARGIN,
    );
  }

  async getCloneQuote(ctx: OwnershipContext) {
    assertVoiceAgentAccess(ctx);
    const { amountUsd, currency } = this.clonePrice();
    const canAfford =
      amountUsd === 0 || (await this.credits.getBalance(ctx)) >= amountUsd;
    return { amountUsd, currency, canAfford };
  }

  async cloneVoice(
    ctx: OwnershipContext,
    input: Omit<VoiceCloneInput, "audio"> & {
      requestId: string;
      expectedPriceUsd: number;
    },
    audio: Buffer,
  ): Promise<VoiceAgentVoice> {
    assertVoiceAgentAccess(ctx);
    const name = input.name.trim();
    if (
      !name ||
      name.length > 120 ||
      !CURATED_VOICE_LANGUAGES.some(
        (language) => language === input.language,
      ) ||
      !["female", "male", "unspecified"].includes(input.gender) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        input.requestId,
      )
    ) {
      throw new BadRequestException(
        "Provide a voice name, supported language, gender and request ID.",
      );
    }
    validateVoiceCloneSample(audio);
    const requestHash = createHash("sha256")
      .update(JSON.stringify([name, input.language, input.gender]))
      .update(audio)
      .digest("hex");
    // An organization's keys keep the form they were written with, so a retry
    // of an earlier request still finds its clone; a personal workspace's are
    // prefixed by its owner, which no organization id can collide with.
    const requestKey = ctx.organizationId
      ? ctx.organizationId + ":" + input.requestId
      : "personal:" + ctx.userId + ":" + input.requestId;
    const existing = await this.agents.findCustomVoiceByRequestKey(
      ctx,
      requestKey,
    );
    if (existing) {
      this.assertCloneRequest(existing, requestHash, input.expectedPriceUsd);
      return this.toCustomVoice(existing);
    }
    const price = this.clonePrice();
    if (input.expectedPriceUsd !== price.amountUsd) {
      throw new ConflictException(
        "The cloning price has changed. Refresh the price before continuing.",
      );
    }
    if (
      price.amountUsd > 0 &&
      (await this.credits.getBalance(ctx)) < price.amountUsd
    ) {
      throw new HttpException(
        "Insufficient workspace credit to clone this voice.",
        402,
      );
    }
    const id = randomUUID();
    const { created, voice } = await this.agents.reserveCustomVoice(ctx, {
      id,
      requestKey,
      requestHash,
      name,
      language: input.language,
      gender: input.gender,
      // A durable correlation key lets polling recover an accepted upload
      // whose HTTP response was lost. The user-facing name is stored separately.
      providerName: name + " [ringee:" + id + "]",
      providerCostUsd: price.providerCostUsd,
      profitMultiplier: price.profitMultiplier,
      priceUsd: price.amountUsd,
    });
    this.assertCloneRequest(voice, requestHash, input.expectedPriceUsd);
    if (!created) return this.toCustomVoice(voice);

    let clone: VoiceClone;
    try {
      clone = await this.provider.cloneVoice({
        name: voice.providerName,
        language: voice.language,
        gender: input.gender,
        audio,
      });
    } catch (error) {
      // Transport errors/5xx are ambiguous: do not upload again. Polling matches
      // the stored correlation name to recover a clone that was accepted.
      if (error instanceof HttpException && error.getStatus() < 500) {
        const lastError = describeTelnyxError(
          error,
          "The voice provider rejected this sample.",
        ).slice(0, 500);
        return this.toCustomVoice(
          await this.agents.updateCustomVoice(ctx, voice.id, {
            status: "failed",
            lastError,
          }),
        );
      }
      this.logger.warn(
        "Voice clone submission awaiting reconciliation: " + voice.id,
      );
      return this.toCustomVoice(voice);
    }
    const saved = await this.agents.updateCustomVoice(ctx, voice.id, {
      providerCloneId: clone.cloneId,
      voiceId: clone.voiceId,
      status: clone.status,
      lastError: null,
    });
    return this.toCustomVoice(await this.settleCustomVoice(ctx, saved));
  }

  private assertCloneRequest(
    row: AiVoiceAgentCustomVoice,
    requestHash: string,
    priceUsd: number,
  ) {
    if (row.requestHash !== requestHash || row.priceUsd !== priceUsd) {
      throw new ConflictException(
        "This request ID was already used for a different voice or price.",
      );
    }
  }

  async listCustomVoices(ctx: OwnershipContext): Promise<VoiceAgentVoice[]> {
    assertVoiceAgentAccess(ctx);
    const rows = await this.agents.listCustomVoicesForOwner(ctx);
    if (!rows.length) return [];
    const index = this.indexClones(await this.provider.listClonedVoices());
    return Promise.all(
      rows.map(async (row) =>
        this.toCustomVoice(await this.reconcileCustomVoice(ctx, row, index)),
      ),
    );
  }

  /** The existing periodic agent sweep completes clones even after the browser closes. */
  async sweepCustomVoices(): Promise<void> {
    let rows = await this.agents.listUnsettledCustomVoices();
    if (!rows.length) return;
    const index = this.indexClones(await this.provider.listClonedVoices());
    while (rows.length) {
      for (const row of rows) {
        // Settling a clone the provider already created is not new work: it
        // runs in the clone's persisted workspace whether or not that
        // workspace is still admitted, so a debit owed is never left behind
        // and one workspace's row can never stop the others' settlement.
        const ctx: OwnershipContext = {
          userId: row.userId,
          organizationId: row.organizationId ?? null,
        };
        try {
          await this.reconcileCustomVoice(ctx, row, index);
        } catch {
          // Do not log provider payloads or audio. A later sweep retries the same ledger key.
          this.logger.warn("Voice clone reconciliation will retry: " + row.id);
        }
      }
      rows = await this.agents.listUnsettledCustomVoices(
        rows[rows.length - 1]!.id,
      );
    }
  }

  private indexClones(clones: VoiceClone[]) {
    return {
      byId: new Map(clones.map((clone) => [clone.cloneId, clone])),
      byName: new Map(clones.map((clone) => [clone.name, clone])),
    };
  }

  private async reconcileCustomVoice(
    ctx: OwnershipContext,
    row: AiVoiceAgentCustomVoice,
    index: ReturnType<VoiceAgentService["indexClones"]>,
  ): Promise<AiVoiceAgentCustomVoice> {
    const clone = row.providerCloneId
      ? index.byId.get(row.providerCloneId)
      : index.byName.get(row.providerName);
    // A pending upload can take time to appear in the provider list.
    const status =
      clone?.status ?? (row.status === "ready" ? "expired" : row.status);
    if (
      clone &&
      (row.status !== status ||
        row.voiceId !== clone.voiceId ||
        !row.providerCloneId)
    ) {
      row = await this.agents.updateCustomVoice(ctx, row.id, {
        providerCloneId: clone.cloneId,
        voiceId: clone.voiceId,
        status,
        lastError: null,
      });
    } else if (row.status !== status) {
      row = await this.agents.updateCustomVoice(ctx, row.id, { status });
    }
    return this.settleCustomVoice(ctx, row);
  }

  private async settleCustomVoice(
    ctx: OwnershipContext,
    row: AiVoiceAgentCustomVoice,
  ) {
    if (row.status !== "ready" || !row.voiceId || row.chargedAt) return row;
    if (row.priceUsd > 0) {
      await this.credits.consumeCredits(ctx, row.priceUsd, {
        idempotencyKey: "voice-clone:" + row.id,
        source: "ai-voice-agent.voice-clone",
      });
    }
    return this.agents.updateCustomVoice(ctx, row.id, {
      chargedAt: new Date(),
    });
  }

  private toCustomVoice(row: AiVoiceAgentCustomVoice): VoiceAgentVoice {
    const effectiveStatus =
      row.status === "ready" && (!row.chargedAt || !row.voiceId)
        ? "pending"
        : row.status;
    const status = ["pending", "ready", "failed", "expired"].includes(
      effectiveStatus,
    )
      ? (effectiveStatus as NonNullable<VoiceAgentVoice["custom"]>["status"])
      : "failed";
    return {
      id: row.voiceId ?? "custom:" + row.id,
      displayName: row.name,
      language: row.language,
      description: null,
      locale: null,
      countryCode: null,
      accent: null,
      gender:
        row.gender === "male" || row.gender === "female"
          ? row.gender
          : "unspecified",
      custom: { id: row.id, status, lastError: row.lastError },
    };
  }

  // ── Reads ────────────────────────────────────────────────────

  async list(
    ctx: OwnershipContext,
    options?: { page?: number; limit?: number; type?: AiVoiceAgentType },
  ): Promise<VoiceAgentListPage> {
    assertVoiceAgentAccess(ctx);
    const page = await this.agents.listForOwner(ctx, options);
    const counts = await this.agents.countCallsByAgent(
      page.data.map((agent) => agent.id),
    );
    return {
      ...page,
      data: page.data.map((agent) => ({
        ...agent,
        callCount: counts.get(agent.id) ?? 0,
      })),
    };
  }

  /**
   * The numbers an agent in this workspace may call from. Used by the agent
   * form to assign one, and by every trigger surface to offer the choice when
   * the agent carries no assignment.
   */
  async listCallerNumbers(
    ctx: OwnershipContext,
  ): Promise<VoiceAgentCallerNumber[]> {
    assertVoiceAgentAccess(ctx);
    const numbers = await this.numbers.listOutboundCallerIds(ctx, {
      source: OutboundSource.ai_voice_agent,
      userId: ctx.userId,
    });
    return numbers.map((number) => ({
      id: number.id,
      phoneNumber: number.phoneNumber,
      isoCountry: number.isoCountry,
      kind: number.kind,
    }));
  }

  async require(
    ctx: OwnershipContext,
    id: string,
  ): Promise<AiVoiceAgentWithSources> {
    assertVoiceAgentAccess(ctx);
    const agent = await this.agents.findByIdForOwner(ctx, id);
    if (!agent) throw new NotFoundException("AI voice agent not found");
    return agent;
  }

  /** One agent with the call count `list` gives each of its rows. */
  async getWithCallCount(
    ctx: OwnershipContext,
    id: string,
  ): Promise<AiVoiceAgentWithSources & { callCount: number }> {
    const agent = await this.require(ctx, id);
    const counts = await this.agents.countCallsByAgent([agent.id]);
    return { ...agent, callCount: counts.get(agent.id) ?? 0 };
  }

  /**
   * The editable detail surface needs concrete values, including for agents
   * created before conversation overrides existed. Null in the database means
   * "follow the current blueprint", not an empty form.
   */
  async detail(ctx: OwnershipContext, id: string): Promise<VoiceAgentDetail> {
    const agent = await this.require(ctx, id);
    const { defaults } = await this.resolveConversation(ctx, agent);
    return {
      ...agent,
      conversationSettings: readVoiceAgentConversationSettings(
        agent.conversationSettings,
        defaults,
      ),
    };
  }

  // ── Writes ───────────────────────────────────────────────────

  async create(
    ctx: OwnershipContext,
    dto: CreateVoiceAgentInput,
    automationClaim?: { id: string; token: string },
  ): Promise<AiVoiceAgent> {
    assertVoiceAgentAccess(ctx);
    const blueprint = this.blueprints.require(dto.type);
    if (dto.type === AiVoiceAgentType.lead_qualification && !ctx.organizationId)
      throw new BadRequestException(
        "Lead Qualification agents require an organization workspace.",
      );
    if (
      dto.type !== AiVoiceAgentType.lead_qualification &&
      dto.qualificationConfig !== undefined
    )
      throw new BadRequestException(
        "Qualification settings require a Lead Qualification agent.",
      );
    const name = this.requireName(dto.name);
    const modelProvider = dto.modelProvider ?? "ringee";
    const qualificationConfig =
      blueprint.type === AiVoiceAgentType.lead_qualification
        ? await this.qualification!.validateConfig(
            ctx,
            dto.qualificationConfig ??
              qualificationTemplate(dto.qualificationTemplateId),
          )
        : undefined;

    // Checked before the credential: a refused save must not leave a secret
    // stored provider-side that no agent references.
    this.assertVoicemailSettings(
      dto.amdEnabled ?? true,
      dto.voicemailAction ?? AiVoiceAgentVoicemailAction.end_call,
      dto.voicemailMessage,
    );

    // The credential is verified before anything is created, so a bad key
    // fails while the user is still looking at the form.
    const apiKeyRef = await this.provisionCredential(modelProvider, dto.apiKey);

    if (dto.calendarIntegrationId) {
      await this.assertCalendarInWorkspace(ctx, dto.calendarIntegrationId);
    }
    if (dto.calendarId) {
      await this.assertRingeeCalendarUsable(ctx, dto.calendarId);
    }
    if (dto.callerNumberId) {
      await this.assertCallerNumberUsable(ctx, dto.callerNumberId);
    }

    const voice = await this.resolveVoice(ctx, dto.voiceId);

    const toolSecret = this.generateToolSecret();
    const data: Parameters<AiVoiceAgentRepository["create"]>[1] = {
      name,
      type: blueprint.type,
      status: AiVoiceAgentStatus.draft,
      modelProvider,
      llmApiKeyRef: apiKeyRef,
      voiceId: voice?.id ?? null,
      voiceLabel: voice?.displayName ?? null,
      voiceLanguage: voice?.language ?? null,
      companyName: dto.companyName?.trim() || null,
      companyWebsite: dto.companyWebsite?.trim() || null,
      companyDescription: dto.companyDescription?.trim() || null,
      analysisSettings: this.mergeAnalysis(null, dto.analysis) as object,
      extractionFields: (dto.extractionFields ?? []) as object,
      conversationSettings: dto.conversation
        ? (this.validateConversationSettings(dto.conversation) as object)
        : undefined,
      callerNumberId: dto.callerNumberId ?? null,
      calendarId: dto.calendarId ?? null,
      calendarIntegrationId: dto.calendarIntegrationId ?? null,
      meetingDurationMinutes: dto.meetingDurationMinutes ?? 30,
      timezone: dto.timezone ?? null,
      meetingTitle: dto.meetingTitle ?? null,
      // Unset fields take the column defaults: detection on, Standard, end
      // the call (AGENT-026).
      ...this.machineDetectionData(dto),
      toolSecretHash: hashApiKey(toolSecret),
      ...(blueprint.type === AiVoiceAgentType.lead_qualification
        ? {
            qualificationConfig: qualificationConfig as object,
            qualificationVersion: 1,
            qualificationConfiguredByUserId: ctx.userId,
          }
        : {}),
    };
    const agent = automationClaim
      ? await this.agents.createForAutomation(ctx, data, automationClaim)
      : await this.agents.create(ctx, data);
    if (!agent)
      throw new ConflictException(
        "This setup was replaced by another request. Reload the automation.",
      );

    return this.syncToProvider(ctx, agent.id, { toolSecret });
  }

  async update(
    ctx: OwnershipContext,
    id: string,
    dto: SaveVoiceAgentInput,
  ): Promise<AiVoiceAgent> {
    const agent = await this.require(ctx, id);

    const qualificationConfig =
      dto.qualificationConfig !== undefined
        ? await this.qualification!.validateConfig(ctx, dto.qualificationConfig)
        : undefined;
    if (
      qualificationConfig &&
      agent.type !== AiVoiceAgentType.lead_qualification
    )
      throw new BadRequestException(
        "Qualification settings require a Lead Qualification agent.",
      );

    // Checked against what the agent will have after this save, so a partial
    // save cannot leave "leave a message" with nothing to say — and before the
    // credential below, which may replace or delete the stored secret: a
    // refused save must leave the agent's key exactly as it was.
    this.assertVoicemailSettings(
      dto.amdEnabled ?? agent.amdEnabled,
      dto.voicemailAction ?? agent.voicemailAction,
      dto.voicemailMessage === undefined
        ? agent.voicemailMessage
        : dto.voicemailMessage,
    );

    const apiKeyRef =
      dto.modelProvider && dto.modelProvider !== agent.modelProvider
        ? await this.provisionCredential(dto.modelProvider, dto.apiKey, agent)
        : dto.apiKey
          ? await this.provisionCredential(
              (dto.modelProvider ??
                agent.modelProvider) as VoiceAgentLlmProvider,
              dto.apiKey,
              agent,
            )
          : agent.llmApiKeyRef;

    if (dto.calendarIntegrationId) {
      await this.assertCalendarInWorkspace(ctx, dto.calendarIntegrationId);
    }
    // Re-validated on every save, unlike the caller number below: a calendar
    // that has since been archived would otherwise keep an agent pointed at a
    // calendar it can no longer book on, and the tool would fail mid-call. A
    // partial save that omits the field is still a save of the assignment the
    // agent already has, so it is the effective calendar that is checked;
    // an explicit `null` clears it and has nothing to check.
    const effectiveCalendarId =
      dto.calendarId === undefined ? agent.calendarId : dto.calendarId;
    if (effectiveCalendarId) {
      await this.assertRingeeCalendarUsable(ctx, effectiveCalendarId);
    }
    // Only a *changed* assignment is validated. Re-saving an agent whose number
    // has since been released would otherwise fail on a field the user did not
    // touch — activation and dial time both re-check it anyway.
    if (dto.callerNumberId && dto.callerNumberId !== agent.callerNumberId) {
      await this.assertCallerNumberUsable(ctx, dto.callerNumberId);
    }
    const voice =
      dto.voiceId === undefined
        ? undefined
        : await this.resolveVoice(ctx, dto.voiceId);

    await this.agents.update(id, {
      ...(qualificationConfig
        ? {
            qualificationConfig: qualificationConfig as object,
            qualificationVersion: { increment: 1 },
            qualificationConfiguredByUserId: ctx.userId,
            status:
              agent.status === AiVoiceAgentStatus.disabled
                ? agent.status
                : AiVoiceAgentStatus.draft,
          }
        : {}),
      ...(dto.name !== undefined ? { name: this.requireName(dto.name) } : {}),
      ...(dto.modelProvider ? { modelProvider: dto.modelProvider } : {}),
      llmApiKeyRef: apiKeyRef,
      ...(dto.voiceId !== undefined
        ? {
            voiceId: voice?.id ?? null,
            voiceLabel: voice?.displayName ?? null,
            voiceLanguage: voice?.language ?? null,
          }
        : {}),
      ...(dto.companyName !== undefined
        ? { companyName: dto.companyName?.trim() || null }
        : {}),
      ...(dto.companyWebsite !== undefined
        ? { companyWebsite: dto.companyWebsite?.trim() || null }
        : {}),
      ...(dto.companyDescription !== undefined
        ? { companyDescription: dto.companyDescription?.trim() || null }
        : {}),
      ...(dto.analysis
        ? {
            analysisSettings: this.mergeAnalysis(
              this.readAnalysis(agent),
              dto.analysis,
            ) as object,
          }
        : {}),
      ...(dto.extractionFields
        ? { extractionFields: dto.extractionFields as object }
        : {}),
      ...(dto.conversation
        ? {
            conversationSettings: this.validateConversationSettings(
              dto.conversation,
            ) as object,
          }
        : {}),
      ...(dto.callerNumberId !== undefined
        ? { callerNumberId: dto.callerNumberId }
        : {}),
      ...(dto.calendarIntegrationId !== undefined
        ? { calendarIntegrationId: dto.calendarIntegrationId }
        : {}),
      // Changing this affects new calls only. Meetings already booked keep the
      // calendar they were booked on, and a call in flight keeps its pin.
      ...(dto.calendarId !== undefined ? { calendarId: dto.calendarId } : {}),
      ...(dto.meetingDurationMinutes !== undefined
        ? { meetingDurationMinutes: dto.meetingDurationMinutes }
        : {}),
      ...(dto.timezone !== undefined ? { timezone: dto.timezone } : {}),
      ...(dto.meetingTitle !== undefined
        ? { meetingTitle: dto.meetingTitle }
        : {}),
      // Reaches the assistant through the sync below, and the next calls
      // through the dial path; a call already in flight keeps what it had.
      ...this.machineDetectionData(dto),
    });

    return this.syncToProvider(ctx, id);
  }

  /**
   * What answering-machine detection costs per detection, and whether this
   * deployment offers it at all. The prices are the ones the settlement
   * charges (BILL-021, BILL-023).
   */
  machineDetectionOffer(): MachineDetectionOffer {
    return machineDetectionOffer();
  }

  /** The detection settings a save writes: only the fields it carries. */
  private machineDetectionData(dto: SaveVoiceAgentInput) {
    return {
      ...(dto.amdEnabled !== undefined ? { amdEnabled: dto.amdEnabled } : {}),
      ...(dto.amdMode !== undefined ? { amdMode: dto.amdMode } : {}),
      ...(dto.voicemailAction !== undefined
        ? { voicemailAction: dto.voicemailAction }
        : {}),
      ...(dto.voicemailMessage !== undefined
        ? { voicemailMessage: dto.voicemailMessage?.trim() || null }
        : {}),
    };
  }

  /**
   * A voicemail message is required only when the agent will leave one:
   * detection on and that action chosen. The message is the owner's own
   * words — the provider could improvise one, but a message nobody approved
   * is not left on anyone's phone.
   */
  private assertVoicemailSettings(
    enabled: boolean,
    action: AiVoiceAgentVoicemailAction,
    message: string | null | undefined,
  ): void {
    if (
      enabled &&
      action === AiVoiceAgentVoicemailAction.leave_message &&
      !message?.trim()
    ) {
      throw new BadRequestException(
        "Write the message the agent leaves on a voicemail, or choose another action.",
      );
    }
  }

  /**
   * Rebuilds the provider-side agent from the stored row. Callers that change
   * something the assistant is derived from — knowledge finishing its indexing,
   * the workspace company context being edited — use this instead of reaching
   * into the sync themselves.
   */
  resync(ctx: OwnershipContext, agentId: string): Promise<AiVoiceAgent> {
    return this.syncToProvider(ctx, agentId);
  }

  /**
   * Deleting removes the provider-side resources first, then soft-deletes the
   * row. An orphaned assistant would keep answering calls, and an orphaned
   * secret would keep the customer's credential alive at the provider.
   */
  async delete(ctx: OwnershipContext, id: string): Promise<void> {
    const agent = await this.require(ctx, id);
    await this.assertNotAssignedReceptionist(ctx, id);

    if (agent.providerAssistantId) {
      await this.provider.deleteAssistant(agent.providerAssistantId);
    }
    if (agent.providerInsightGroupId) {
      await this.provider.deleteInsightGroup(agent.providerInsightGroupId);
    }
    if (agent.llmApiKeyRef) {
      await this.provider.deleteSecret(agent.llmApiKeyRef);
    }
    await this.provider.deleteSecret(this.toolSecretIdentifier(agent.id));
    const knowledgeStores = new Set([
      // The fallback removes the shared store used by agents created before
      // every source received its own bucket.
      voiceAgentKnowledgeStoreName(agent.id),
      ...agent.knowledgeSources.flatMap((source) =>
        source.providerBucket ? [source.providerBucket] : [],
      ),
    ]);
    for (const store of knowledgeStores) {
      await this.provider
        .deleteKnowledgeStore(store)
        .catch((error: unknown) => {
          // A stranded store costs storage but must not block the deletion the
          // user asked for.
          this.logger.warn(
            `Could not delete knowledge store ${store} for agent ${agent.id}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        });
    }

    await this.agents.softDelete(id);
  }

  private async assertNotAssignedReceptionist(
    ctx: OwnershipContext,
    id: string,
  ) {
    if (
      (await this.inboundRoutes.listByDestination(ctx, "ai_receptionist", id))
        .length
    )
      throw new ConflictException(
        "Reassign this agent's incoming numbers before disabling or deleting it.",
      );
  }

  async setStatus(
    ctx: OwnershipContext,
    id: string,
    status: Extract<AiVoiceAgentStatus, "active" | "disabled">,
  ): Promise<AiVoiceAgent> {
    const agent = await this.require(ctx, id);
    if (status === AiVoiceAgentStatus.disabled)
      await this.assertNotAssignedReceptionist(ctx, id);
    if (status === AiVoiceAgentStatus.active) {
      this.assertReadyForCalls(agent);
      // Inbound-only agents (including BYOC) do not need an outbound caller ID.
      if (agent.callerNumberId) await this.assertCallerNumberReady(ctx, agent);
    }
    return this.agents.update(id, { status });
  }

  /**
   * Everything that must be true before an agent may place a call. Called both
   * when the user activates the agent and again at dial time, because an
   * integration can be disconnected after activation.
   */
  assertReadyForCalls(agent: AiVoiceAgent): void {
    const blueprint = this.blueprints.require(agent.type);
    if (agent.type === AiVoiceAgentType.lead_qualification) {
      const config =
        agent.qualificationConfig as unknown as LeadQualificationConfig | null;
      if (!config?.questions.some((q) => q.enabled && q.weight > 0))
        throw new BadRequestException(
          "Add at least one enabled, scored qualification question before activation.",
        );
    }
    if (!agent.providerAssistantId) {
      throw new BadRequestException(
        "This agent is not finished setting up yet. Save it again to retry.",
      );
    }
    if (blueprint.requiresCalendar && !agent.calendarIntegrationId) {
      throw new BadRequestException(
        "Connect a calendar before this agent can book meetings.",
      );
    }
    if (agent.modelProvider !== "ringee" && !agent.llmApiKeyRef) {
      throw new BadRequestException(
        "Add and verify an API key for the selected AI provider.",
      );
    }
  }

  // ── Credentials ──────────────────────────────────────────────

  /**
   * Verifies a bring-your-own key and hands it to the voice provider, which
   * stores it. Ringee keeps only the reference — the key itself is never
   * written to our database and never leaves this method.
   */
  async verifyCredential(
    provider: VoiceAgentLlmProvider,
    apiKey: string,
  ): Promise<{ valid: boolean; reason?: string }> {
    return this.credentials.verify(provider, apiKey);
  }

  private async provisionCredential(
    modelProvider: VoiceAgentLlmProvider,
    apiKey: string | undefined,
    existing?: AiVoiceAgent,
  ): Promise<string | null> {
    if (modelProvider === "ringee") {
      // Switching back to Ringee AI retires the customer's stored credential.
      if (existing?.llmApiKeyRef) {
        await this.provider.deleteSecret(existing.llmApiKeyRef);
      }
      return null;
    }

    if (!apiKey) {
      if (existing?.llmApiKeyRef && existing.modelProvider === modelProvider) {
        return existing.llmApiKeyRef;
      }
      throw new BadRequestException(
        "An API key is required for the selected AI provider.",
      );
    }

    const check = await this.credentials.verify(modelProvider, apiKey);
    if (!check.valid) {
      throw new BadRequestException(
        check.reason ?? "The API key is not valid.",
      );
    }

    const identifier = `ringee-voice-agent-llm-${randomBytes(8).toString("hex")}`;
    await this.provider.storeSecret(identifier, apiKey);
    if (existing?.llmApiKeyRef) {
      await this.provider.deleteSecret(existing.llmApiKeyRef);
    }
    return identifier;
  }

  // ── Provider synchronisation ─────────────────────────────────

  /**
   * Re-derives the whole provider-side agent from the stored row. Runs on every
   * save so the assistant can never drift from what the user configured.
   *
   * A provider failure is recorded on the row rather than thrown away: the
   * agent lands in `error` with the reason, and saving again retries.
   */
  private async syncToProvider(
    ctx: OwnershipContext,
    agentId: string,
    options?: {
      toolSecret?: string;
      /**
       * Leave out the handoff (AGENT-021) even while a destination resolves:
       * one whose continuation tool could not be verified is handed nothing.
       */
      withoutHandoff?: boolean;
      /**
       * A re-sync on the way to a dial. The dial configures the calling
       * application again itself (`ensureCallingApp`) and places the call
       * even when that fails, so once the assistant is synced a failure here
       * is logged, not written onto the agent as an error that stops it.
       */
      callingAppBestEffort?: boolean;
    },
  ): Promise<AiVoiceAgent> {
    const agent = await this.require(ctx, agentId);
    const blueprint = this.blueprints.require(agent.type);
    const saveSync = (
      data: Prisma.AiVoiceAgentUncheckedUpdateInput,
      expectedInsightId?: string | null,
    ) =>
      agent.type === AiVoiceAgentType.lead_qualification
        ? this.agents.updateIfQualificationVersion(
            ctx,
            agent.id,
            agent.qualificationVersion,
            data,
            expectedInsightId,
          )
        : this.agents.update(agent.id, data);
    let insightGroupId = agent.providerInsightGroupId;
    const createdInsightIds: string[] = [];
    let insightsPublished = false;
    const retainUnpublished = () =>
      agent.type === AiVoiceAgentType.lead_qualification &&
      insightGroupId &&
      createdInsightIds.length > 0 &&
      !insightsPublished
        ? this.agents.retainRetiredQualificationInsights(
            ctx,
            agent.id,
            createdInsightIds.map((insightId) => ({
              insightGroupId: insightGroupId!,
              insightId,
            })),
          )
        : Promise.resolve();

    try {
      const toolSecret = options?.toolSecret;
      if (toolSecret) {
        await this.provider.storeSecret(
          this.toolSecretIdentifier(agent.id),
          toolSecret,
        );
      }

      // Provider-side identifiers are written the moment they exist, not once
      // at the end. Everything below here can fail, and the catch only records
      // the error — so an id held in a local until then is an insight group or
      // an insight left running on the provider that nothing owns: the next
      // save creates a second set, and `delete` cannot clean up what the row
      // never learned about.
      const insightGroup = {
        name: `Ringee agent ${agent.id}`,
        webhookUrl: this.insightsCallbackUrl(agent.id),
      };
      if (!insightGroupId) {
        insightGroupId = await this.provider.createInsightGroup(insightGroup);
        const linked = await saveSync({
          providerInsightGroupId: insightGroupId,
        });
        if (!linked) {
          await this.provider.deleteInsightGroup(insightGroupId);
          return this.require(ctx, agent.id);
        }
      } else {
        // On every save, not only at creation. The provider analyses each
        // finished conversation and posts the result to the group's webhook —
        // there is no endpoint to read it back — so a group created before
        // Ringee had a callback to give it analyses every call this agent
        // makes and delivers the results nowhere. Re-pointing it here is the
        // only thing that ever fixes those agents.
        await this.provider.updateInsightGroup(insightGroupId, insightGroup);
      }

      const insightIds = await this.syncInsights(
        agent,
        insightGroupId,
        createdInsightIds,
      );
      const analysis = this.readAnalysis(agent);
      const retiredQualificationInsights = [
        ...(analysis.retiredQualificationInsights ?? []),
      ];
      const previousId = analysis.insightIds.qualification;
      if (previousId && previousId !== insightIds.qualification)
        retiredQualificationInsights.push({
          insightGroupId,
          insightId: previousId,
        });
      const analysisAfterSync = {
        ...analysis,
        insightIds,
        ...(retiredQualificationInsights.length
          ? { retiredQualificationInsights }
          : {}),
        ...(agent.type === AiVoiceAgentType.lead_qualification
          ? { qualificationInsightVersion: agent.qualificationVersion }
          : {}),
      } as object;
      const published = await saveSync(
        {
          analysisSettings: analysisAfterSync,
        },
        analysis.insightIds.qualification ?? null,
      );
      if (!published) {
        await retainUnpublished();
        return this.require(ctx, agent.id);
      }
      insightsPublished = true;

      const config = await this.composeConfig(ctx, agent, insightGroupId, {
        withoutHandoff: options?.withoutHandoff,
      });

      const assistant = agent.providerAssistantId
        ? await this.provider.updateAssistant(
            agent.providerAssistantId,
            config,
            agent.type === AiVoiceAgentType.lead_qualification
              ? (write) =>
                  this.agents.withQualificationSyncFence(
                    ctx,
                    agent.id,
                    agent.qualificationVersion,
                    insightIds.qualification,
                    write,
                  )
              : undefined,
          )
        : await this.provider.createAssistant(config);

      // The identifiers land before anything else can fail — see above: an id
      // the row never learns about is a provider resource nothing owns, and the
      // next save would create a second assistant beside it.
      const synced = await saveSync({
        providerAssistantId: assistant.assistantId,
        providerTexmlAppId: assistant.callingAppId,
        providerInsightGroupId: insightGroupId,
        status: this.nextStatus(agent, blueprint.requiresCalendar),
        lastError: null,
      });
      if (!synced) return this.require(ctx, agent.id);

      if (options?.callingAppBestEffort) {
        await this.configureCallingApp(assistant.callingAppId).catch(
          (error: unknown) =>
            this.logger.warn(
              `Agent ${agent.id} is synced, but its calling application was not configured: ${describeTelnyxError(
                error,
                "the provider did not answer",
              )}`,
            ),
        );
      } else {
        await this.configureCallingApp(assistant.callingAppId);
      }
      return synced;
    } catch (error) {
      await retainUnpublished();
      // The provider's own failures arrive as `HttpException`s whose `.message`
      // is the placeholder "Http Exception" — storing that verbatim is how a
      // user ends up looking at an error that says nothing. `lastError` is read
      // straight out onto the agent screen, so it has to be a sentence.
      const message = describeTelnyxError(
        error,
        "The voice provider rejected this configuration. Save again to retry.",
      );
      this.logger.error(`Could not sync agent ${agent.id}: ${message}`);
      return (
        (await saveSync({
          status: AiVoiceAgentStatus.error,
          lastError: message,
        })) ?? this.require(ctx, agent.id)
      );
    }
  }

  /**
   * Applies Ringee's requirements to the calling application the provider
   * provisions for an assistant: where its events go, that it reports what a
   * call cost, and which outbound route it bills through.
   *
   * Runs on every save because the application is created by the provider, on
   * its own defaults, some moment after the assistant itself — so "configure it
   * once at creation" would leave the first one unconfigured. A `null` id is
   * simply "not provisioned yet"; `ensureCallingApp` catches up when it
   * appears.
   */
  private async configureCallingApp(
    callingAppId: string | null,
  ): Promise<void> {
    if (!callingAppId) return;
    await this.provider.configureCallingApp(callingAppId, {
      eventWebhookUrl: this.callEventWebhookUrl(),
      callCostEvents: true,
      outboundProfileId: apiConfiguration.TELNYX_OUTBOUND_VOICE_PROFILE_ID,
    });
  }

  /**
   * Configures the calling application a call is about to go out through, and
   * writes its id down when the row does not have it yet.
   *
   * The dial path calls this rather than trusting the agent's last save: an
   * agent saved before Ringee configured these applications at all, or one
   * whose application the provider re-provisioned, would otherwise keep placing
   * calls through an application that bills through the wrong route and reports
   * no cost — with nothing to ever fix it but the user happening to save again.
   */
  async ensureCallingApp(
    agent: AiVoiceAgent,
    callingAppId: string,
  ): Promise<void> {
    await this.configureCallingApp(callingAppId);
    if (agent.providerTexmlAppId !== callingAppId) {
      await this.agents.update(agent.id, { providerTexmlAppId: callingAppId });
    }
  }

  /**
   * Points the agent's analysis group at Ringee's callback before a call goes
   * out through it.
   *
   * Same reason as `ensureCallingApp`, and the same failure: an agent whose
   * group was created before there was a callback to give it analyses every
   * call it makes and delivers the results nowhere (AGENT-009). Waiting for the
   * user to happen to save the agent again is not a repair — a call about to be
   * placed is the moment to be sure.
   *
   * A group the agent does not have yet is not created here: the analyses that
   * belong in it are synced on save, and an empty group would only analyse
   * nothing more quietly.
   */
  async ensureInsightGroup(agent: AiVoiceAgent): Promise<void> {
    if (!agent.providerInsightGroupId) return;
    await this.provider.updateInsightGroup(agent.providerInsightGroupId, {
      name: `Ringee agent ${agent.id}`,
      webhookUrl: this.insightsCallbackUrl(agent.id),
    });
  }

  /**
   * Makes sure the agent has the current set of webhook tools, that all of them
   * still call this backend, and that its prompt consumes Ringee's call-time
   * clock and holds its current delivery rules (AGENT-024) before it dials —
   * and, around a handoff (AGENT-021), that the handoff names the current
   * destination with the current voice and that a scheduling agent holds its
   * blueprint's leading section.
   *
   * Tool definitions are written when the agent is saved and otherwise outlive
   * the code that created them. A new required tool (such as human support) is
   * absent from every older assistant, while a changed `PUBLIC_BACKEND_URL`
   * leaves all existing tools pointing at the old backend. In either case the
   * assistant has to be re-derived from its blueprint before the paid call.
   *
   * Best-effort, like `ensureCallingApp` and `ensureInsightGroup` beside it: a
   * re-sync that fails is worth a call with stale tools, never worth refusing
   * the call the user asked for. Resolves whether the assistant is known to be
   * current — matched, or re-synced without error — which is what a handoff
   * destination must be before a call is handed to it.
   */
  async ensureToolEndpoints(
    ctx: OwnershipContext,
    agent: AiVoiceAgent,
  ): Promise<boolean> {
    if (!agent.providerAssistantId) return false;

    const assistant = await this.provider.getAssistant(
      agent.providerAssistantId,
    );
    if (!assistant) return false;

    const base = this.toolBaseUrl();
    const blueprint = this.blueprints.require(agent.type);
    const handoffTargets = await this.handoffs.handoffTargetsFor(ctx, agent);
    const acceptsHandoffs = this.handoffs.acceptsHandoffs(agent);
    const expectedTools = blueprint.buildTools({
      agentId: agent.id,
      toolBaseUrl: base,
      toolSecretRef: this.toolSecretIdentifier(agent.id),
      // Retrieval stores do not affect the webhook set compared here.
      knowledgeBucketIds: [],
      handoffTargets,
      acceptsHandoffs,
    });
    const expected = expectedTools
      .flatMap((tool) => (tool.kind === "webhook" ? [tool.url] : []))
      .sort();
    const actual = [...assistant.toolWebhookUrls].sort();
    // The destinations a handoff tool names are compared too: a destination
    // the workspace no longer authorizes, or a new one, means the assistant
    // was saved against a different scheduling setup (AGENT-021).
    const expectedTargets = handoffTargets
      .map((target) => target.assistantId)
      .sort();
    const actualTargets = [...assistant.handoffAssistantIds].sort();
    // So is the name each destination was synced with: the prompt and the
    // handoff tool announce it, and a destination renamed since leaves them
    // naming someone the workspace no longer has. A name the provider does
    // not report is unknown, not stale.
    const syncedNames = assistant.handoffAssistantNames ?? {};
    const namesMatch = handoffTargets.every(
      (target) =>
        syncedNames[target.assistantId] === undefined ||
        syncedNames[target.assistantId] === target.name,
    );
    // And the voice it hands over with: an assistant saved while the handoff
    // kept the caller's voice still does, until it is re-synced.
    const [expectedVoice] = expectedTools.flatMap((tool) =>
      tool.kind === "handoff" ? [tool.voice] : [],
    );
    const voiceMatches =
      expectedVoice === undefined ||
      assistant.handoffVoice === undefined ||
      assistant.handoffVoice === expectedVoice;
    // A scheduling agent's leading section is what makes it continue a call
    // handed to it instead of opening a new one (AGENT-021). Nothing else
    // re-syncs it — a handoff destination dials nothing itself — so an
    // assistant saved before the section existed is drift too.
    const leading = blueprint
      .buildLeadingInstructions?.({ agentName: agent.name, acceptsHandoffs })
      ?.trim();
    const leadingSynced =
      !leading ||
      assistant.instructions === undefined ||
      (assistant.instructions ?? "").includes(leading);
    // Ringee's delivery rules (AGENT-024) are composed into every prompt, and
    // an assistant saved before them, or before their current wording, keeps
    // speaking the old way until it is re-synced. Outbound agents are only
    // re-synced on a save or right here, so this is how a change to how agents
    // sound reaches the ones nobody edits.
    const deliverySynced =
      assistant.instructions === undefined ||
      (assistant.instructions ?? "").includes(
        VOICE_AGENT_DELIVERY_INSTRUCTIONS,
      );
    // The voicemail reaction lives on the assistant, not on the call, and the
    // call is placed with detection on: an assistant saved before detection
    // existed — every agent, the day it is switched on — or before its owner
    // changed the action would ignore the verdict and keep talking to the
    // machine. Only an expected reaction is compared, so switching detection
    // off never re-syncs anything (AGENT-026).
    const voicemailSynced = voicemailDetectionSynced(
      voicemailDetectionFor(agent),
      assistant.voicemailDetection,
    );
    const matches =
      assistant.runtimeContextConfigured &&
      actual.length === expected.length &&
      actual.every((url, index) => url === expected[index]) &&
      actualTargets.length === expectedTargets.length &&
      actualTargets.every((id, index) => id === expectedTargets[index]) &&
      namesMatch &&
      voiceMatches &&
      leadingSynced &&
      deliverySynced &&
      voicemailSynced;
    if (matches) {
      await this.ensureHandoffDestinations(ctx, agent, handoffTargets);
      return true;
    }

    this.logger.warn(
      `Agent ${agent.id} has stale tools, handoff, instructions or voicemail handling; re-syncing against its current blueprint`,
    );
    const synced = await this.syncToProvider(ctx, agent.id, {
      callingAppBestEffort: true,
    });
    await this.ensureHandoffDestinations(ctx, agent, handoffTargets);
    return (
      synced.status !== AiVoiceAgentStatus.error &&
      synced.qualificationVersion === agent.qualificationVersion
    );
  }

  /**
   * A handoff lands on an assistant that dials nothing itself, so nothing
   * else would ever re-sync it: before a reminders agent dials, the
   * scheduling agent it may hand to is brought up to date too — its
   * continuation tool must exist before a call can be handed to it.
   *
   * A destination that cannot be verified is handed nothing: the source is
   * re-synced without the handoff, so the reminders agent records the answer
   * and the team follows up, as before handoffs. The next dial compares the
   * source again and restores the handoff once the destination verifies.
   */
  private async ensureHandoffDestinations(
    ctx: OwnershipContext,
    agent: AiVoiceAgent,
    targets: Array<{ assistantId: string }>,
  ): Promise<void> {
    if (targets.length === 0) return;
    const destination = await this.handoffs.resolveDestination(
      ctx,
      agent.voiceLanguage,
    );
    if (!destination.ok || destination.agent.id === agent.id) return;
    const verified = await this.ensureToolEndpoints(
      ctx,
      destination.agent,
    ).catch((error: unknown) => {
      this.logger.warn(
        `Could not verify the tools of handoff destination ${destination.agent.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    });
    if (verified) return;

    this.logger.warn(
      `Handoff destination ${destination.agent.id} is unverified; agent ${agent.id} is re-synced without the handoff`,
    );
    await this.syncToProvider(ctx, agent.id, {
      withoutHandoff: true,
      callingAppBestEffort: true,
    });
  }

  /**
   * Creates, updates or removes each analysis so the provider's insight group
   * matches the user's post-call configuration exactly — no orphans left
   * running and billing after a field is deleted.
   */
  private async syncInsights(
    agent: AiVoiceAgentWithSources,
    insightGroupId: string,
    createdInsightIds?: string[],
  ): Promise<VoiceAgentAnalysisSettings["insightIds"]> {
    const analysis = this.readAnalysis(agent);
    const blueprint = this.blueprints.require(agent.type);
    const wanted: VoiceAgentBlueprintInsights = blueprint.buildInsights({
      analysis,
      extractionFields: this.readExtractionFields(agent),
      ...(agent.type === AiVoiceAgentType.lead_qualification &&
      agent.qualificationConfig
        ? {
            qualification: {
              version: agent.qualificationVersion,
              config:
                agent.qualificationConfig as unknown as LeadQualificationConfig,
            },
          }
        : {}),
    });

    const slots = [
      "summary",
      "outcome",
      "sentiment",
      "extraction",
      "qualification",
    ] as const;
    const ids: VoiceAgentAnalysisSettings["insightIds"] = {};

    for (const slot of slots) {
      const definition = wanted[slot];
      const existingId = analysis.insightIds[slot];

      if (
        slot === "qualification" &&
        definition &&
        (!existingId ||
          analysis.qualificationInsightVersion !== agent.qualificationVersion)
      ) {
        // Calls pin the ID before dialing. Never mutate its definition while
        // an older call may still be waiting for final extraction.
        ids[slot] = await this.provider.createInsight(
          insightGroupId,
          definition,
        );
        createdInsightIds?.push(ids[slot]!);
      } else if (definition && existingId) {
        if (slot !== "qualification")
          await this.provider.updateInsight(existingId, definition);
        ids[slot] = existingId;
      } else if (definition) {
        ids[slot] = await this.provider.createInsight(
          insightGroupId,
          definition,
        );
        createdInsightIds?.push(ids[slot]!);
      } else if (existingId) {
        if (slot !== "qualification")
          await this.provider.deleteInsight(insightGroupId, existingId);
      }
    }
    return ids;
  }

  /** Housekeeping retains old definitions until every pinned call has finished. */
  async sweepRetiredQualificationInsights(): Promise<void> {
    let afterId: string | undefined;
    let rows: AiVoiceAgent[];
    do {
      rows = await this.agents.listWithRetiredQualificationInsights(afterId);
      for (const agent of rows) {
        try {
          const analysis = this.readAnalysis(agent);
          const pending = [...(analysis.retiredQualificationInsights ?? [])];
          for (const retired of [...pending]) {
            if (
              await this.agents.hasPendingQualificationInsight(
                agent.id,
                retired.insightId,
              )
            )
              continue;
            await this.provider.deleteInsight(
              retired.insightGroupId,
              retired.insightId,
            );
            pending.splice(pending.indexOf(retired), 1);
          }
          if (pending.length !== analysis.retiredQualificationInsights?.length)
            await this.agents.removeRetiredQualificationInsight(
              agent.id,
              agent.analysisSettings as Prisma.InputJsonValue,
              {
                ...analysis,
                retiredQualificationInsights: pending,
              } as unknown as Prisma.InputJsonValue,
            );
        } catch {
          this.logger.warn(
            `Qualification insight retirement will retry: ${agent.id}`,
          );
        }
      }
      afterId = rows.at(-1)?.id;
    } while (rows.length === 50);
  }

  /**
   * The configuration an inbound call starts the assistant with. Composed for
   * this call, so the clock is current; the receptionist blueprint already
   * supplies the inbound instructions and the directory/transfer tools.
   */
  async inboundConfig(
    ctx: OwnershipContext,
    agentId: string,
  ): Promise<VoiceAgentConfig> {
    const agent = await this.require(ctx, agentId);
    this.assertAnswersInbound(agent);
    this.assertReadyForCalls(agent);
    if (agent.status !== AiVoiceAgentStatus.active || !agent.toolSecretHash)
      throw new BadRequestException(
        "Activate this voice agent before assigning inbound calls.",
      );
    await this.ensureInsightGroup(agent);
    return this.composeConfig(ctx, agent, agent.providerInsightGroupId!);
  }

  /**
   * Only an AI receptionist answers incoming calls; the other types only place
   * them. Checked here as well as when a route is saved and resolved, so a
   * route written before the rule existed cannot start the wrong assistant.
   */
  private assertAnswersInbound(agent: AiVoiceAgent): void {
    if (agent.type !== AiVoiceAgentType.receptionist)
      throw new BadRequestException(
        "Only an AI receptionist can answer incoming calls.",
      );
  }

  private async composeConfig(
    ctx: OwnershipContext,
    agent: AiVoiceAgentWithSources,
    insightGroupId: string,
    options?: { withoutHandoff?: boolean },
  ): Promise<VoiceAgentConfig> {
    const blueprint = this.blueprints.require(agent.type);
    const { company, promptContext, defaults } = await this.resolveConversation(
      ctx,
      agent,
      options,
    );
    const language = promptContext.language;
    const conversation = readVoiceAgentConversationSettings(
      agent.conversationSettings,
      defaults,
    );

    const tools = blueprint.buildTools({
      agentId: agent.id,
      toolBaseUrl: this.toolBaseUrl(),
      toolSecretRef: this.toolSecretIdentifier(agent.id),
      knowledgeBucketIds: this.readyKnowledgeBuckets(agent),
      handoffTargets: options?.withoutHandoff
        ? []
        : await this.handoffs.handoffTargetsFor(ctx, agent),
      acceptsHandoffs: this.handoffs.acceptsHandoffs(agent),
    });

    return {
      name: agent.name,
      instructions: composeVoiceAgentInstructions(
        conversation,
        defaults,
        blueprint.buildSafetyInstructions(promptContext),
        blueprint.buildLeadingInstructions?.(promptContext),
      ),
      greeting: conversation.greeting,
      greetingMode: conversation.greetingMode,
      modelId: resolveVoiceAgentModel(
        agent.modelProvider as VoiceAgentLlmProvider,
      ).modelId,
      llmApiKeyRef: agent.llmApiKeyRef,
      voiceId: agent.voiceId,
      language,
      dynamicVariables: this.defaultDynamicVariables(
        agent,
        company,
        promptContext.timezone,
      ),
      tools,
      insightGroupId,
      maxCallSeconds: Math.min(
        apiConfiguration.AI_VOICE_AGENT_MAX_CALL_SECONDS,
        (agent.qualificationConfig as unknown as LeadQualificationConfig | null)
          ?.conversation.maxCallSeconds ??
          apiConfiguration.AI_VOICE_AGENT_MAX_CALL_SECONDS,
      ),
      recordCalls: true,
      postConversationEnabled: conversation.postConversationEnabled,
      // Null — detection switched off globally or for this agent, or a
      // receptionist — leaves the assistant as it was before (AGENT-026).
      voicemailDetection: voicemailDetectionFor(agent),
    };
  }

  private async resolveConversation(
    ctx: OwnershipContext,
    agent: AiVoiceAgent,
    options?: { withoutHandoff?: boolean },
  ): Promise<{
    company: { name: string; description: string; website: string };
    promptContext: VoiceAgentPromptContext;
    defaults: VoiceAgentConversationSettings;
  }> {
    const blueprint = this.blueprints.require(agent.type);
    const company = await this.companyProfiles.resolveForAgent(ctx, agent);
    const promptContext: VoiceAgentPromptContext = {
      agentName: agent.name,
      company,
      language: agent.voiceLanguage ?? "en",
      // The calendar's zone, not the agent's field: the availability tool reads
      // the calendar's windows in the calendar's zone, and the prompt must name
      // the same one or the agent will say times it was never offered.
      timezone: await this.effectiveTimezone(ctx, agent),
      meetingDurationMinutes: agent.meetingDurationMinutes,
      meetingTitle: agent.meetingTitle,
      // The prompt says what the tools allow (AGENT-021): a reminders agent
      // offers to find another time only while a scheduling agent may take
      // the call, and a scheduling agent knows how to continue one.
      handoffDestinationName: options?.withoutHandoff
        ? null
        : await this.handoffDestinationName(ctx, agent),
      acceptsHandoffs: this.handoffs.acceptsHandoffs(agent),
    };
    return {
      company,
      promptContext,
      defaults: {
        greetingMode: "assistant_speaks_first",
        greeting: [
          blueprint.buildGreeting(promptContext),
          (
            agent.qualificationConfig as unknown as LeadQualificationConfig | null
          )?.conversation.greeting,
        ]
          .filter(Boolean)
          .join(" "),
        instructions: blueprint.buildInstructions(promptContext),
        postConversationEnabled: false,
        postConversationInstructions: "",
      },
    };
  }

  private async handoffDestinationName(
    ctx: OwnershipContext,
    agent: AiVoiceAgent,
  ): Promise<string | null> {
    if (agent.type !== AiVoiceAgentType.reminders_notifications) {
      return null;
    }
    const destination = await this.handoffs
      .resolveDestination(ctx, agent.voiceLanguage)
      .catch(() => null);
    return destination?.ok ? destination.agent.name : null;
  }

  private validateConversationSettings(
    settings: VoiceAgentConversationSettings,
  ): VoiceAgentConversationSettings {
    if (!settings.instructions.trim()) {
      throw new BadRequestException("Instructions cannot be empty.");
    }
    if (
      settings.greetingMode === "assistant_speaks_first" &&
      !settings.greeting.trim()
    ) {
      throw new BadRequestException(
        "Add a greeting or choose a mode that waits for the user.",
      );
    }
    return settings;
  }

  /**
   * Defaults for every variable the instructions interpolate. Ringee's own
   * variables carry real values; the per-call ones default to empty so an
   * unset optional variable reads as absent instead of leaving `{{reason}}`
   * in what the agent says.
   *
   * Public because a browser test session temporarily replaces these and has to
   * be able to put them back exactly as they were.
   */
  async resolveDefaultVariables(
    ctx: OwnershipContext,
    agent: AiVoiceAgent,
  ): Promise<Record<string, string>> {
    const [company, timezone] = await Promise.all([
      this.companyProfiles.resolveForAgent(ctx, agent),
      this.effectiveTimezone(ctx, agent),
    ]);
    return this.defaultDynamicVariables(agent, company, timezone);
  }

  /**
   * The time zone this agent actually works in.
   *
   * The calendar it books against owns its windows, so its zone wins over the
   * agent's own `timezone` field. That field stays as the fallback for an agent
   * whose calendar cannot be read, and for agent types that never book.
   */
  private async effectiveTimezone(
    ctx: OwnershipContext,
    agent: AiVoiceAgent,
  ): Promise<string | null> {
    try {
      const resolved = await this.calendarService.resolveCalendar(ctx, {
        calendarId: agent.calendarId,
        allowArchived: true,
      });
      return resolved.timezone;
    } catch (error) {
      this.logger.warn(
        `Falling back to the agent's own time zone for ${agent.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return agent.timezone;
    }
  }

  private defaultDynamicVariables(
    agent: AiVoiceAgent,
    company: { name: string; description: string; website: string },
    timezone: string | null | undefined,
  ): Record<string, string> {
    const blueprint = this.blueprints.require(agent.type);
    const variables: Record<string, string> = {
      agent_name: agent.name,
      company_name: company.name,
      company_description: company.description,
      company_website: company.website,
      ...voiceAgentRuntimeVariables(timezone ?? agent.timezone),
    };
    for (const variable of blueprint.variables) {
      variables[variable.key] = "";
    }
    return variables;
  }

  private readyKnowledgeBuckets(agent: AiVoiceAgentWithSources): string[] {
    const buckets = agent.knowledgeSources
      .filter((source) => source.status === "ready" && source.providerBucket)
      .map((source) => source.providerBucket!);
    return [...new Set(buckets)];
  }

  private nextStatus(
    agent: AiVoiceAgent,
    requiresCalendar: boolean,
  ): AiVoiceAgentStatus {
    if (agent.status === AiVoiceAgentStatus.disabled) return agent.status;
    if (
      agent.type === AiVoiceAgentType.lead_qualification &&
      !(
        agent.qualificationConfig as unknown as LeadQualificationConfig | null
      )?.questions.some((q) => q.enabled && q.weight > 0)
    )
      return AiVoiceAgentStatus.draft;
    if (requiresCalendar && !agent.calendarIntegrationId) {
      return AiVoiceAgentStatus.draft;
    }
    if (agent.modelProvider !== "ringee" && !agent.llmApiKeyRef) {
      return AiVoiceAgentStatus.draft;
    }
    return AiVoiceAgentStatus.active;
  }

  // ── Small helpers ────────────────────────────────────────────

  readAnalysis(agent: AiVoiceAgent | null): VoiceAgentAnalysisSettings {
    const raw = agent?.analysisSettings as VoiceAgentAnalysisSettings | null;
    return {
      ...DEFAULT_ANALYSIS_SETTINGS,
      ...(raw ?? {}),
      insightIds: raw?.insightIds ?? {},
    };
  }

  readExtractionFields(agent: AiVoiceAgent): VoiceAgentExtractionField[] {
    const raw = agent.extractionFields;
    return Array.isArray(raw)
      ? (raw as unknown as VoiceAgentExtractionField[])
      : [];
  }

  private mergeAnalysis(
    current: VoiceAgentAnalysisSettings | null,
    patch: SaveVoiceAgentInput["analysis"],
  ): VoiceAgentAnalysisSettings {
    const base = current ?? DEFAULT_ANALYSIS_SETTINGS;
    return {
      ...base,
      ...(patch?.summary !== undefined ? { summary: patch.summary } : {}),
      ...(patch?.sentiment !== undefined ? { sentiment: patch.sentiment } : {}),
      // The outcome is what callers branch on, so it is not optional.
      outcome: true,
      insightIds: base.insightIds ?? {},
    };
  }

  private requireName(name: string): string {
    const trimmed = name?.trim() ?? "";
    if (!trimmed) throw new BadRequestException("The agent needs a name.");
    if (trimmed.length > 60) {
      throw new BadRequestException("The agent name is too long.");
    }
    return trimmed;
  }

  /**
   * A number may only be assigned to an agent if this workspace can present it
   * on an AI agent call — the client sends an id, never the right to use it.
   */
  private async assertCallerNumberUsable(
    ctx: OwnershipContext,
    callerNumberId: string,
  ): Promise<void> {
    const usable = await this.listCallerNumbers(ctx);
    if (!usable.some((number) => number.id === callerNumberId)) {
      throw new NotFoundException(
        "That number is not available for AI agent calls.",
      );
    }
  }

  /**
   * Checked again at activation, not only at assignment: a number can be
   * released or restricted after an agent was pointed at it, and an agent that
   * goes live with no caller ID fails on its first call instead of here.
   */
  private async assertCallerNumberReady(
    ctx: OwnershipContext,
    agent: AiVoiceAgent,
  ): Promise<void> {
    const usable = await this.listCallerNumbers(ctx);
    if (usable.length === 0) {
      throw new BadRequestException(
        "No number in this workspace can place AI agent calls. Buy a number or verify a caller ID first.",
      );
    }
    if (
      agent.callerNumberId &&
      !usable.some((number) => number.id === agent.callerNumberId)
    ) {
      throw new BadRequestException(
        "The number assigned to this agent is no longer available. Assign another one.",
      );
    }
  }

  private async assertCalendarInWorkspace(
    ctx: OwnershipContext,
    calendarIntegrationId: string,
  ): Promise<void> {
    // Only an account connected in this workspace (CAL-004).
    if (!(await this.calendars.findByIdForOwner(ctx, calendarIntegrationId))) {
      throw new NotFoundException("Calendar integration not found");
    }
  }

  /**
   * A Ringee calendar may only be assigned if this workspace owns it and it is
   * still active — the client sends an id, never the right to book on it.
   */
  private async assertRingeeCalendarUsable(
    ctx: OwnershipContext,
    calendarId: string,
  ): Promise<void> {
    const calendar = await this.calendarService.getCalendar(ctx, calendarId);
    if (calendar.archivedAt) {
      throw new BadRequestException(
        `The calendar "${calendar.name}" is archived and cannot be assigned to an agent.`,
      );
    }
  }

  /**
   * Resolves a chosen voice against the curated catalogue. The voice's language
   * decides what language the agent speaks, so an unknown id is rejected rather
   * than stored and discovered mid-call.
   */
  private async resolveVoice(
    ctx: OwnershipContext,
    voiceId: string | null | undefined,
  ): Promise<VoiceAgentVoice | null> {
    if (!voiceId) return null;
    const customVoice = (await this.agents.listCustomVoicesForOwner(ctx))
      .map((row) => this.toCustomVoice(row))
      .find((voice) => voice.id === voiceId);
    const voice =
      customVoice ??
      (await this.listPublicVoices()).find((voice) => voice.id === voiceId);
    if (!voice || (voice.custom && voice.custom.status !== "ready")) {
      throw new BadRequestException("That voice is not available.");
    }
    return voice;
  }

  private generateToolSecret(): string {
    return `rva_${randomBytes(32).toString("hex")}`;
  }

  private toolSecretIdentifier(agentId: string): string {
    return `ringee-voice-agent-tool-${agentId}`;
  }

  private toolBaseUrl(): string {
    return `${this.publicBase()}/api/ai-voice-agents/tools`;
  }

  /**
   * Where the provider delivers an agent's call events. It is the ordinary
   * signed call webhook: cost records and saved recordings are the same events
   * every other Ringee call already settles through, and they belong on the
   * same normalizer rather than on a second path of their own.
   */
  private callEventWebhookUrl(): string {
    return `${this.publicBase()}/api/call/webhook`;
  }

  /**
   * Where the provider posts an agent's finished post-call analysis.
   *
   * A group carries a URL and nothing else — no headers, no signature Ringee
   * can pin — so the URL is the authorization: a token derived from the agent
   * id, which the route verifies before it writes a summary onto a call.
   */
  private insightsCallbackUrl(agentId: string): string {
    const token = voiceAgentInsightsToken(agentId);
    return `${this.publicBase()}/api/ai-voice-agents/webhooks/insights/${agentId}/${token}`;
  }

  private publicBase(): string {
    return apiConfiguration.PUBLIC_BACKEND_URL!.replace(/\/+$/, "");
  }
}
