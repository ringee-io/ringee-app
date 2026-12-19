/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Module,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
  ValidationPipe,
  type INestApplication,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  OUTBOUND_EVENT_NAME_TO_ENUM,
  ProviderDispatchDeferredError,
  RedisService,
  isInWorkspace,
  type OwnershipContext,
} from "@ringee/platform";
import {
  CallService,
  CallbackService,
  CampaignService,
  ComplianceService,
  ContactListService,
  DispositionService,
  MeetingService,
  PersonalApiKeyService,
  OutboundAnalyticsService,
  TagService,
  ContactService,
  CustomIntegrationAuthService,
  CustomIntegrationClickToCallService,
  CustomIntegrationInboundService,
  CustomIntegrationOutboundService,
  LeadQualificationService,
  RecordingService,
  VoiceAgentCallService,
  VoiceAgentCallStartError,
  VoiceAgentCallStartOutcome,
  VoiceAgentResultService,
  VoiceAgentService,
} from "@ringee/services";
import { CustomIntegrationApiKeyGuard } from "../guards/custom-integration-api-key.guard";
import { PublicApiRateLimitGuard } from "../guards/public-api-rate-limit.guard";
import { validationExceptionFactory } from "../validation-error";
import { SdkAuthController } from "../sdk/sdk-auth.controller";
import { SdkCallController } from "../sdk/sdk-call.controller";
import { SdkSessionController } from "../sdk/sdk-session.controller";
import { CustomIntegrationsWebhookController } from "./custom-integrations.webhook.controller";
import { PublicAiVoiceAgentController } from "./public-api.controller";
import { PublicCallbacksController } from "./public-callbacks.controller";
import { PublicCampaignsController } from "./public-campaigns.controller";
import { PublicContactListsController } from "./public-contact-lists.controller";
import { PublicDncController } from "./public-dnc.controller";
import { PublicMeetingsController } from "./public-meetings.controller";
import { PublicWorkspaceController } from "./public-workspace.controller";
import { PublicCallsController } from "./public-calls.controller";
import { PublicCapabilitiesController } from "./public-capabilities.controller";
import { PublicContactsController } from "./public-contacts.controller";

/**
 * DP-001 — the public API as its consumers rely on it, checked over real HTTP.
 *
 * The contract lives in `apps/backend/test/contracts/public-api.contract.json`
 * (written from the published n8n node and its templates, COMPATIBILITY.md §3).
 * The controllers, guards, validation pipe and global prefix are production's;
 * the services behind them are stubs, except where the response shape is the
 * service's own work, which runs for real: the AI call result
 * (`VoiceAgentResultService.toResult`), the event-shaped call detail
 * (`CustomIntegrationOutboundService.getCallDetail`) and the dialer link
 * (`CustomIntegrationClickToCallService.execute`). `AppModule` is never started
 * (its bootstrap starts the dial loop).
 */

interface RouteContract {
  id: string;
  method: string;
  path: string;
  status: number[];
  response?: string;
  maxLimit?: number;
  paced: boolean;
}
interface Contract {
  capabilities: unknown;
  idempotencyKeyPattern: string;
  enums: Record<string, string[]>;
  errorCodes: {
    idempotencyReplayRefused: string[];
    notCancellable: string;
    capacity: string[];
  };
  shapes: Record<string, Record<string, string>>;
  routes: RouteContract[];
  n8nOperations: Record<string, string[] | string>;
  templates: {
    directory: string;
    count: number;
    unsatisfiedCapabilityChecks: Record<string, string>;
  };
}

const contract: Contract = JSON.parse(
  readFileSync(
    resolve(__dirname, "../../../test/contracts/public-api.contract.json"),
    "utf8",
  ),
);
const route = (id: string): RouteContract => {
  const found = contract.routes.find((r) => r.id === id);
  assert.ok(found, `route ${id} is in the contract`);
  return found;
};

// ── Shapes ──────────────────────────────────────────────────────────────

function shapeProblems(value: unknown, type: string, path = "$"): string[] {
  const alternatives = type.split("|");
  const attempts = alternatives.map((alternative) =>
    oneTypeProblems(value, alternative.trim(), path),
  );
  return attempts.some((problems) => problems.length === 0)
    ? []
    : attempts.length === 1
      ? attempts[0]!
      : [`${path}: expected ${type}, got ${typeName(value)}`];
}

function oneTypeProblems(value: unknown, type: string, path: string): string[] {
  const isObject =
    typeof value === "object" && value !== null && !Array.isArray(value);
  switch (type) {
    case "string":
    case "number":
    case "boolean":
      return typeof value === type
        ? []
        : [`${path}: expected ${type}, got ${typeName(value)}`];
    case "null":
      return value === null ? [] : [`${path}: expected null`];
    case "object":
      return isObject ? [] : [`${path}: expected object`];
    case "array":
      return Array.isArray(value) ? [] : [`${path}: expected array`];
  }
  const list = /^array<(\w+)>$/.exec(type);
  if (list) {
    if (!Array.isArray(value)) return [`${path}: expected ${type}`];
    return value.flatMap((item, index) =>
      shapeProblems(item, list[1]!, `${path}[${index}]`),
    );
  }
  const shape = contract.shapes[type];
  if (!shape) return [`${path}: unknown shape ${type} in the contract`];
  if (!isObject) return [`${path}: expected ${type} object`];
  const record = value as Record<string, unknown>;
  return Object.entries(shape).flatMap(([rawKey, fieldType]) => {
    const optional = rawKey.endsWith("?");
    const key = optional ? rawKey.slice(0, -1) : rawKey;
    if (!(key in record)) return optional ? [] : [`${path}.${key}: missing`];
    return shapeProblems(record[key], fieldType, `${path}.${key}`);
  });
}

function typeName(value: unknown): string {
  return value === null
    ? "null"
    : Array.isArray(value)
      ? "array"
      : typeof value;
}

function assertShape(value: unknown, type: string) {
  assert.deepEqual(shapeProblems(value, type), [], `response is ${type}`);
}

// ── Harness ─────────────────────────────────────────────────────────────

const KEY = `cik_live_${"a".repeat(64)}`;
const PERSONAL_KEY = `cik_live_${"b".repeat(64)}`;
const OTHER_ORG_KEY = `cik_live_${"c".repeat(64)}`;
const AGENT = "11111111-1111-4111-8111-111111111111";
const NUMBER = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const CALL = "44444444-4444-4444-8444-444444444444";
const SECOND_CALL = "66666666-6666-4666-8666-666666666666";
const ANALYZED_CALL = "77777777-7777-4777-8777-777777777777";
const AGENT_CALL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER = "99999999-9999-4999-8999-999999999999";
const ORG_CTX = { userId: "user-1", organizationId: "org-1" };
const PERSONAL_CTX = { userId: "user-9", organizationId: null };
const OTHER_ORG_CTX = { userId: "user-2", organizationId: "org-2" };
const at = new Date("2026-12-01T14:00:00.000Z");

const state = {
  redisCount: 1,
  redisError: null as Error | null,
  start: (): unknown => ({
    id: AGENT_CALL,
    status: "initiating",
    replayed: false,
  }),
  cancel: (): unknown => ({ id: AGENT_CALL, status: "cancelled" }),
  upsertCreated: true,
  recording: Buffer.from("ID3-recording") as Buffer | null,
  contactExists: false,
};

const agentRow = {
  id: AGENT,
  userId: "user-1",
  organizationId: "org-1",
  name: "Sofia",
  type: "reminders_notifications",
  status: "active",
  voiceLabel: "Aria",
  callCount: 3,
  callerNumberId: NUMBER,
  providerAssistantId: "provider-assistant-secret",
  createdAt: at,
  updatedAt: at,
};
const callerNumbers = [
  {
    id: NUMBER,
    phoneNumber: "+13055550100",
    isoCountry: "US",
    kind: "purchased",
  },
];
const variables = [
  {
    key: "first_name",
    label: "First name",
    required: true,
    description: "Who the agent asks for.",
  },
];
const agentCallRow = {
  id: AGENT_CALL,
  agentId: AGENT,
  callId: CALL,
  userId: "user-1",
  organizationId: "org-1",
  status: "completed",
  outcome: "meeting_booked",
  summary: "Booked a demo for Tuesday.",
  sentiment: "positive",
  extractedData: { budget: "10k" },
  metadata: { external_id: "crm-42" },
  qualificationResult: null,
  qualificationSnapshot: null,
  dispatch: null,
};
const contactRow = {
  id: CONTACT,
  userId: "user-1",
  organizationId: "org-1",
  name: "Ada Lovelace",
  firstName: "Ada",
  lastName: "Lovelace",
  phoneNumber: "+14155550100",
  email: "ada@example.com",
  company: "Analytical Engines",
  jobTitle: "Founder",
  locationRegion: "CA",
  websiteUrl: "https://example.com",
  revenue: null,
  companySize: null,
  source: "api",
  lastCallAt: null,
  createdAt: at,
  updatedAt: at,
};
const callRow = {
  id: CALL,
  userId: "user-1",
  organizationId: "org-1",
  direction: "outbound",
  status: "completed",
  source: "dialer",
  fromNumber: "+13055550100",
  toNumber: "+14155550100",
  contactId: CONTACT,
  startedAt: at,
  answeredAt: at,
  endedAt: new Date("2026-12-01T14:02:00.000Z"),
  createdAt: at,
  durationSeconds: 120,
  outcome: "meeting_booked",
  outcomeNote: "Demo booked",
  dispositionName: null,
  cost: 0.042,
};
const callEventDetailRow = {
  ...callRow,
  dispositionId: null,
  contact: { id: CONTACT, phoneNumber: "+14155550100", name: "Ada Lovelace" },
  user: { id: "user-1", firstName: "Grace", lastName: "Hopper" },
  recordings: [
    { id: "recording-1", status: "completed", format: "mp3", durationSec: 118 },
  ],
  publicRecordings: [{ url: "https://cdn.example/recording-1.mp3" }],
  callTranscriptions: [],
  aiVoiceAgentCall: null,
  meetings: [],
  callbacks: [],
  callAttempts: [],
};
const analyzedCallEventDetailRow = {
  ...callEventDetailRow,
  id: ANALYZED_CALL,
  source: "ai_voice_agent",
  aiVoiceAgentCall: {
    ...agentCallRow,
    callId: ANALYZED_CALL,
    agent: { id: AGENT, name: agentRow.name },
  },
};

const outbound = new CustomIntegrationOutboundService(
  {} as never,
  {} as never,
  { findByIdForOwner: async () => null } as never,
  {} as never,
  {} as never,
  {
    findByIdForOwner: async (_ctx: unknown, id: string) =>
      id === CALL
        ? callRow
        : id === ANALYZED_CALL
          ? analyzedCallEventDetailRow
          : null,
    findEventDetailForOwner: async (_ctx: unknown, id: string) =>
      id === CALL
        ? callEventDetailRow
        : id === ANALYZED_CALL
          ? analyzedCallEventDetailRow
          : null,
  } as never,
);
const clickToCall = new CustomIntegrationClickToCallService(
  { findByExternalId: async () => null } as never,
  { findById: async () => null } as never,
  {
    organizationMembership: {
      findFirst: async (query: { where: { user: unknown } }) =>
        JSON.stringify(query.where.user).includes("agent@example.com")
          ? { userId: "user-2" }
          : null,
    },
    // The workspace owns a number, so a link without fromNumber still has a caller ID.
    numberPurchased: {
      findFirst: async () => ({ phoneNumber: "+13055550100" }),
    },
  } as never,
  { encrypt: () => "sealed-session" } as never,
);

const expansionControllers = [
  PublicCallbacksController,
  PublicCampaignsController,
  PublicContactListsController,
  PublicDncController,
  PublicMeetingsController,
  PublicWorkspaceController,
];

const meta = { total: 1, page: 1, limit: 10, totalPages: 1 };
const contactListRow = {
  id: CONTACT,
  name: "Follow-ups",
  description: null,
  contactCount: 1,
  createdAt: at,
  updatedAt: at,
};
const callbackRow = {
  id: CALL,
  scheduledAt: at,
  status: "scheduled",
  note: null,
  completedAt: null,
  callId: CALL,
  contact: contactRow,
  claimToken: "internal-claim",
};
const meetingRow = {
  id: CALL,
  title: "Intro",
  status: "scheduled",
  scheduledAt: at,
  duration: 30,
  calendarId: OTHER,
  externalSyncStatus: "not_required",
  contactId: CONTACT,
  notes: null,
  location: null,
  createdAt: at,
  externalCalendarIntegrationId: "internal-account",
};
const dncRow = {
  id: CONTACT,
  phoneNumber: "+14155550100",
  reason: "Requested",
  source: "api",
  createdAt: at,
};
const campaignRow = {
  id: AGENT,
  name: "Outbound",
  description: null,
  createdAt: at,
  updatedAt: at,
  status: "draft",
  _count: { leads: 1 },
};

function ownedExpansionRow<T>(
  ctx: OwnershipContext,
  id: string,
  expectedId: string,
  row: T,
): T {
  if (ctx.organizationId !== ORG_CTX.organizationId || id !== expectedId) {
    throw new NotFoundException("Resource not found");
  }
  return row;
}

function expansionCampaign(ctx: OwnershipContext, id: string) {
  if (!ctx.organizationId)
    throw new ForbiddenException("Campaigns require an organization");
  return ownedExpansionRow(ctx, id, AGENT, campaignRow);
}

function callbackMutation(
  ctx: OwnershipContext,
  id: string,
  status: string,
  scheduledAt = at,
) {
  if (id === ANALYZED_CALL)
    throw new ConflictException(
      "The AI voice agent is placing this callback right now.",
    );
  return ownedExpansionRow(ctx, id, CALL, {
    ...callbackRow,
    status,
    scheduledAt,
  });
}

const expansionProviders = [
  {
    provide: PersonalApiKeyService,
    useValue: Object.create(
      PersonalApiKeyService.prototype,
    ) as PersonalApiKeyService,
  },
  {
    provide: TagService,
    useValue: {
      listTags: async () => [{ id: CONTACT, name: "VIP", color: null }],
    },
  },
  {
    provide: DispositionService,
    useValue: {
      listActive: async () => [
        {
          id: CONTACT,
          label: "Interested",
          description: null,
          canonicalOutcome: "interested",
          color: null,
          isDefault: true,
        },
      ],
    },
  },
  {
    provide: ContactListService,
    useValue: {
      list: async () => ({ data: [contactListRow], meta }),
      get: async (ctx: OwnershipContext, id: string) =>
        ownedExpansionRow(ctx, id, CONTACT, contactListRow),
      listContacts: async (ctx: OwnershipContext, id: string) =>
        ownedExpansionRow(ctx, id, CONTACT, {
          data: [
            {
              id: CONTACT,
              name: "Jane",
              email: null,
              phoneNumber: "+14155550100",
              company: null,
              jobTitle: null,
              lastCallAt: null,
              addedAt: at,
              doNotCall: false,
              source: "manual",
              disposition: {
                key: "not_called",
                kind: "not_called",
                label: null,
                color: null,
                outcome: null,
              },
            },
          ],
          meta,
        }),
    },
  },
  {
    provide: ComplianceService,
    useValue: {
      listDNC: async () => ({ data: [dncRow], meta }),
      findOnDNC: async (_ctx: OwnershipContext, number: string) =>
        number === dncRow.phoneNumber ? dncRow : null,
      addNumbersToDNC: async (
        _ctx: OwnershipContext,
        input: { phoneNumbers: string[] },
      ) => ({
        ok: true,
        added: 1,
        duplicates: 0,
        entryId: CONTACT,
        phoneNumbers: input.phoneNumbers,
      }),
    },
  },
  {
    provide: CallbackService,
    useValue: {
      listForOwner: async () => ({ data: [callbackRow], meta }),
      scheduleFromContact: async (
        input: OwnershipContext & { contactId: string; scheduledAt: Date },
      ) =>
        ownedExpansionRow(input, input.contactId, CONTACT, {
          ...callbackRow,
          scheduledAt: input.scheduledAt,
        }),
      cancel: async (ctx: OwnershipContext, id: string) =>
        callbackMutation(ctx, id, "cancelled"),
      reschedule: async (ctx: OwnershipContext, id: string, time: Date) =>
        callbackMutation(ctx, id, "scheduled", time),
      markCompleted: async (ctx: OwnershipContext, id: string) =>
        callbackMutation(ctx, id, "completed"),
    },
  },
  {
    provide: MeetingService,
    useValue: {
      listMeetings: async () => ({ data: [meetingRow], meta }),
      getMeetingById: async (ctx: OwnershipContext, id: string) =>
        ownedExpansionRow(ctx, id, CALL, meetingRow),
      createMeeting: async (
        ctx: OwnershipContext,
        input: { contactId: string },
      ) => ownedExpansionRow(ctx, input.contactId, CONTACT, meetingRow),
      updateMeeting: async (
        ctx: OwnershipContext,
        id: string,
        input: { title?: string },
      ) => ownedExpansionRow(ctx, id, CALL, { ...meetingRow, ...input }),
      cancelConfirmed: async (ctx: OwnershipContext, id: string) =>
        ownedExpansionRow(ctx, id, CALL, {
          ...meetingRow,
          status: "cancelled",
        }),
    },
  },
  {
    provide: CampaignService,
    useValue: {
      listForClient: async (ctx: OwnershipContext) => ({
        data: [expansionCampaign(ctx, AGENT)],
        meta,
      }),
      getForClient: async (ctx: OwnershipContext, id: string) =>
        expansionCampaign(ctx, id),
      getLeadsForClient: async (ctx: OwnershipContext, id: string) => {
        expansionCampaign(ctx, id);
        return {
          data: [
            {
              id: CONTACT,
              status: "pending",
              priority: 0,
              attempts: 0,
              userId: null,
              lastCallAt: null,
              nextCallAt: null,
              deadAt: null,
              contact: { ...contactRow, jobTitle: null },
            },
          ],
          meta,
        };
      },
      addLeadsManually: async (ctx: OwnershipContext, id: string) => {
        expansionCampaign(ctx, id);
        return {
          success: true,
          summary: {
            totalRows: 1,
            contactsCreated: 0,
            leadsAdded: 1,
            duplicatesSkipped: 0,
            invalidRows: 0,
            errors: [],
          },
        };
      },
    },
  },
  {
    provide: OutboundAnalyticsService,
    useValue: {
      getCampaignReport: async (ctx: OwnershipContext, id: string) => ({
        campaign: expansionCampaign(ctx, id),
        window: { startDate: null, endDate: null },
        summary: {},
        dispositions: [],
      }),
    },
  },
];

@Module({
  controllers: [
    ...expansionControllers,
    PublicAiVoiceAgentController,
    PublicContactsController,
    PublicCallsController,
    PublicCapabilitiesController,
    CustomIntegrationsWebhookController,
  ],
  providers: [
    ...expansionProviders,
    CustomIntegrationApiKeyGuard,
    PublicApiRateLimitGuard,
    {
      provide: CustomIntegrationAuthService,
      useValue: {
        resolveApiKey: async (key?: string) => {
          if (key === KEY) {
            return {
              integration: { id: "integration-1", ...ORG_CTX },
              ctx: ORG_CTX,
            };
          }
          if (key === PERSONAL_KEY) {
            return {
              integration: { id: "integration-9", ...PERSONAL_CTX },
              ctx: PERSONAL_CTX,
            };
          }
          if (key === OTHER_ORG_KEY) {
            return {
              integration: { id: "integration-2", ...OTHER_ORG_CTX },
              ctx: OTHER_ORG_CTX,
            };
          }
          throw new UnauthorizedException("Invalid API key");
        },
      },
    },
    {
      provide: RedisService,
      useValue: {
        incrementWithExpiry: async () => {
          if (state.redisError) throw state.redisError;
          return state.redisCount;
        },
      },
    },
    {
      provide: VoiceAgentService,
      useValue: {
        list: async () => ({ data: [agentRow], total: 1, page: 1, limit: 20 }),
        listCallerNumbers: async () => callerNumbers,
        listTypes: () => [
          { type: "reminders_notifications", variables },
          { type: "appointment_booking", variables },
        ],
        getWithCallCount: async (_ctx: unknown, id: string) => {
          if (id !== AGENT)
            throw new NotFoundException("AI voice agent not found");
          return agentRow;
        },
        create: async (_ctx: unknown, input: Record<string, unknown>) => ({
          id: AGENT,
          ...input,
          status: "draft",
          qualificationConfig: {},
          qualificationVersion: 1,
        }),
        update: async (_ctx: unknown, id: string) => ({
          id,
          status: "draft",
          qualificationConfig: {},
          qualificationVersion: 2,
        }),
      },
    },
    {
      provide: VoiceAgentCallService,
      useValue: {
        startCallForClient: async () => state.start(),
        cancelQueued: async (_ctx: unknown, id: string) => {
          if (id !== AGENT_CALL)
            throw new NotFoundException("AI voice agent call not found");
          return state.cancel();
        },
        requireCall: async (_ctx: unknown, id: string) => {
          if (id !== AGENT_CALL)
            throw new NotFoundException("AI voice agent call not found");
          return agentCallRow;
        },
        listCalls: async () => ({
          data: [agentCallRow],
          total: 1,
          page: 1,
          limit: 20,
        }),
      },
    },
    {
      provide: VoiceAgentResultService,
      useValue: Object.create(VoiceAgentResultService.prototype),
    },
    {
      provide: LeadQualificationService,
      useValue: {
        templates: () => [{ id: "bant", name: "BANT" }],
        list: async () => ({ data: [], total: 0, page: 1, limit: 20 }),
      },
    },
    {
      provide: ContactService,
      useValue: {
        listContacts: async () => ({
          data: [contactRow],
          meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
        }),
        getContactById: async (ctx: OwnershipContext, id: string) => {
          if (id !== CONTACT || !isInWorkspace(ctx, contactRow))
            throw new NotFoundException("Contact not found");
          return contactRow;
        },
        createContact: async () => {
          if (state.contactExists)
            throw new ConflictLikeBadRequest("Contact already exists");
          return contactRow;
        },
        upsertContact: async () => ({
          contact: contactRow,
          created: state.upsertCreated,
        }),
        addNoteForOwner: async (
          ctx: OwnershipContext,
          contactId: string,
          dto: { content: string },
        ) => {
          if (contactId !== CONTACT || !isInWorkspace(ctx, contactRow))
            throw new NotFoundException("Contact not found");
          return {
            id: OTHER,
            contactId,
            userId: ctx.userId,
            content: dto.content,
            createdAt: contactRow.createdAt,
          };
        },
        updateContact: async () => contactRow,
        deleteConfirmed: async (
          _ctx: unknown,
          id: string,
          confirm?: string,
        ) => {
          if (confirm !== contactRow.phoneNumber) {
            throw new ConflictLikeBadRequest(
              "confirm_phone_number must be the contact's phone number. Read the contact first and send its phoneNumber to delete it.",
            );
          }
          return { id };
        },
      },
    },
    {
      provide: CallService,
      useValue: {
        listByOwnerPaginated: async (
          ctx: OwnershipContext,
          options: { contactId?: string },
        ) => {
          const data = [
            callRow,
            { ...callRow, id: SECOND_CALL, contactId: OTHER },
          ].filter(
            (call) =>
              isInWorkspace(ctx, call) &&
              (!options.contactId || call.contactId === options.contactId),
          );
          return { data, total: data.length, page: 1, totalPages: 1 };
        },
      },
    },
    { provide: CustomIntegrationOutboundService, useValue: outbound },
    {
      provide: RecordingService,
      useValue: { getPlaybackAudio: async () => state.recording },
    },
    {
      provide: CustomIntegrationClickToCallService,
      useValue: clickToCall,
    },
    {
      provide: CustomIntegrationInboundService,
      useValue: { handle: async () => ({ accepted: true }) },
    },
  ],
})
class PublicApiContractModule {}

/** `ContactService` refuses with a plain 400, as the real one does. */
class ConflictLikeBadRequest extends HttpException {
  constructor(message: string) {
    super(
      { statusCode: 400, message, error: "Bad Request" },
      HttpStatus.BAD_REQUEST,
    );
  }
}

let app: INestApplication;
let base = "";
before(async () => {
  app = await NestFactory.create(PublicApiContractModule, { logger: false });
  app.setGlobalPrefix("api");
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      exceptionFactory: validationExceptionFactory,
    }),
  );
  await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
});
after(async () => {
  await app.close();
});

/** Statuses seen per route, to prove every one the contract lists is exercised. */
const observed = new Map<string, Set<number>>();

/** Validate literal segments against the published route; only parameters vary. */
function publishedRequestPath(published: string, requestPath: string): string {
  const queryAt = requestPath.indexOf("?");
  const pathname = queryAt < 0 ? requestPath : requestPath.slice(0, queryAt);
  const supplied = pathname.split("/");
  const segments = published.split("?")[0]!.split("/");
  assert.equal(
    supplied.length,
    segments.length,
    `request must use published path ${published}`,
  );
  const expected = segments
    .map((segment, index) =>
      segment.startsWith(":") ? supplied[index] : segment,
    )
    .join("/");
  assert.equal(
    pathname,
    expected,
    `request must use published path ${published}`,
  );
  return expected + (queryAt < 0 ? "" : requestPath.slice(queryAt));
}

async function hit(
  routeId: string,
  path: string,
  init: RequestInit & { key?: string | null; record?: boolean } = {},
) {
  const { key = KEY, record = true, ...rest } = init;
  const published = route(routeId);
  const response = await fetch(
    `${base}${publishedRequestPath(published.path, path)}`,
    {
      method: published.method,
      ...rest,
      headers: {
        ...(key ? { "X-Ringee-Api-Key": key } : {}),
        ...(rest.body ? { "Content-Type": "application/json" } : {}),
        ...(rest.headers as Record<string, string> | undefined),
      },
    },
  );
  if (record) {
    const seen = observed.get(routeId) ?? new Set<number>();
    seen.add(response.status);
    observed.set(routeId, seen);
  }
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON (the recording).
  }
  return { status: response.status, headers: response.headers, body, text };
}

const future = "2099-01-02T10:00:00-04:00";
const expansionSamples = {
  "workspaces.whoami": { path: "/v1/me" },
  "tags.list": { path: "/v1/tags" },
  "dispositions.list": { path: "/v1/dispositions" },
  "lists.read": { path: "/v1/contact-lists" },
  "lists.get": { path: `/v1/contact-lists/${CONTACT}` },
  "lists.entries": { path: `/v1/contact-lists/${CONTACT}/contacts` },
  "dnc.list": { path: "/v1/dnc" },
  "dnc.check": { path: "/v1/dnc/check?phone_number=%2B14155550100" },
  "dnc.add": { path: "/v1/dnc", body: { phoneNumbers: ["+14155550100"] } },
  "callbacks.list": { path: "/v1/callbacks" },
  "callbacks.create": {
    path: "/v1/callbacks",
    body: { contactId: CONTACT, scheduledAt: future },
  },
  "callbacks.cancel": { path: `/v1/callbacks/${CALL}/cancel` },
  "callbacks.reschedule": {
    path: `/v1/callbacks/${CALL}/reschedule`,
    body: { scheduledAt: future },
  },
  "callbacks.complete": { path: `/v1/callbacks/${CALL}/complete` },
  "meetings.list": { path: "/v1/meetings" },
  "meetings.get": { path: `/v1/meetings/${CALL}` },
  "meetings.schedule": {
    path: "/v1/meetings",
    body: { contactId: CONTACT, scheduledAt: future },
  },
  "meetings.update": {
    path: `/v1/meetings/${CALL}`,
    body: { title: "Updated" },
  },
  "meetings.cancel": {
    path: `/v1/meetings/${CALL}/cancel`,
    body: { confirm: true },
  },
  "campaigns.list": { path: "/v1/campaigns" },
  "campaigns.get": { path: `/v1/campaigns/${AGENT}` },
  "campaigns.leads": { path: `/v1/campaigns/${AGENT}/leads` },
  "campaigns.leads.add": {
    path: `/v1/campaigns/${AGENT}/leads`,
    body: { leads: [{ name: "Jane", phone: "+14155550100" }] },
  },
  "campaigns.analytics": { path: `/v1/campaigns/${AGENT}/analytics` },
} satisfies Record<string, { path: string; body?: unknown }>;

/** A concrete request for each route, used by the authentication and pacing checks. */
const sample: Record<string, { path: string; body?: unknown }> = {
  ...expansionSamples,
  "capabilities.get": { path: "/v1/capabilities" },
  "agents.list": { path: "/v1/ai-voice-agents" },
  "agents.phoneNumbers": { path: "/v1/ai-voice-agents/phone-numbers" },
  "agents.get": { path: `/v1/ai-voice-agents/${AGENT}` },
  "agents.startCall": {
    path: `/v1/ai-voice-agents/${AGENT}/calls`,
    body: { to: "+14155550123" },
  },
  "agents.callResult": { path: `/v1/ai-voice-agents/calls/${AGENT_CALL}` },
  "agents.cancelCall": {
    path: `/v1/ai-voice-agents/calls/${AGENT_CALL}/cancel`,
  },
  "agents.listCalls": { path: `/v1/ai-voice-agents/${AGENT}/calls` },
  "qualification.create": {
    path: "/v1/ai-voice-agents",
    body: { name: "Sales", type: "lead_qualification" },
  },
  "qualification.update": {
    path: `/v1/ai-voice-agents/${AGENT}/qualification`,
    body: { qualificationConfig: { schemaVersion: 1 } },
  },
  "qualification.templates": {
    path: "/v1/ai-voice-agents/qualification/templates",
  },
  "qualification.results": {
    path: "/v1/ai-voice-agents/qualification/results",
  },
  "contacts.list": { path: "/v1/contacts" },
  "contacts.get": { path: `/v1/contacts/${CONTACT}` },
  "contacts.create": {
    path: "/v1/contacts",
    body: { phoneNumber: "+14155550100" },
  },
  "contacts.upsert": {
    path: "/v1/contacts",
    body: { phoneNumber: "+14155550100" },
  },
  "contacts.update": {
    path: `/v1/contacts/${CONTACT}`,
    body: { jobTitle: "CEO" },
  },
  "contacts.delete": {
    path: `/v1/contacts/${CONTACT}?confirm_phone_number=%2B14155550100`,
  },
  "contacts.addNote": {
    path: `/v1/contacts/${CONTACT}/notes`,
    body: { content: "Follow up Friday" },
  },
  "calls.list": { path: "/v1/calls" },
  "calls.get": { path: `/v1/calls/${CALL}` },
  "calls.recording": { path: `/v1/calls/${CALL}/recording` },
  "clickToCall.create": {
    path: "/integrations/custom/click-to-call",
    body: { phoneNumber: "+14155550100", agentEmail: "agent@example.com" },
  },
};
const send = (routeId: string, init: Parameters<typeof hit>[2] = {}) => {
  const request = sample[routeId]!;
  return hit(routeId, request.path, {
    ...(request.body ? { body: JSON.stringify(request.body) } : {}),
    ...init,
  });
};

// ── Authentication, errors, pacing ──────────────────────────────────────

describe("public API contract: authentication (DP-001)", () => {
  it("has a sample request for every route in the contract", () => {
    assert.deepEqual(
      contract.routes.map((r) => r.id).filter((id) => !sample[id]),
      [],
    );
  });

  for (const { id } of contract.routes) {
    it(`${id}: refuses a missing or unknown key with 401 and the error body`, async () => {
      for (const key of [null, "cik_live_unknown"]) {
        const response = await send(id, { key, record: false });
        assert.equal(response.status, 401, `${id} with key ${key}`);
        assertShape(response.body, "Error");
      }
    });
  }

  it("accepts the key as a Bearer token on every /v1 group", async () => {
    for (const id of [
      "capabilities.get",
      "agents.list",
      "contacts.list",
      "calls.list",
    ]) {
      const response = await send(id, {
        key: null,
        headers: { Authorization: `Bearer ${KEY}` },
      });
      assert.equal(response.status, 200, id);
    }
  });

  it("refuses a request that sends the key in both headers", async () => {
    const response = await send("contacts.list", {
      headers: { Authorization: `Bearer ${KEY}` },
      record: false,
    });
    assert.equal(response.status, 401);
  });
});

describe("public API contract: pacing (HOOK-006)", () => {
  it("keeps authenticated capabilities available when Redis rejects, without bypassing authentication", async () => {
    state.redisError = new Error("Redis unavailable");
    try {
      for (const key of [KEY, PERSONAL_KEY]) {
        const response = await send("capabilities.get", { key });
        assert.equal(response.status, 200);
        assert.deepEqual(response.body, contract.capabilities);
      }
      for (const key of [null, "cik_live_unknown"]) {
        assert.equal(
          (await send("capabilities.get", { key, record: false })).status,
          401,
        );
      }
    } finally {
      state.redisError = null;
    }
  });

  for (const { id, paced } of contract.routes) {
    it(`${id}: ${paced ? "answers 429 with Retry-After past the limit" : "is not paced by the per-integration limit"}`, async () => {
      state.redisCount = 601;
      try {
        const response = await send(id, { record: false });
        if (paced) {
          assert.equal(response.status, 429);
          assert.equal(response.headers.get("retry-after"), "60");
          assertShape(response.body, "Refusal");
        } else {
          assert.notEqual(response.status, 429);
        }
      } finally {
        state.redisCount = 1;
      }
    });
  }
});

// ── Discovery ───────────────────────────────────────────────────────────

describe("public API contract: capabilities (HOOK-011)", () => {
  it("answers apiVersion 1 and the exact capability values clients branch on", async () => {
    const response = await send("capabilities.get");
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, contract.capabilities);
  });
});

// ── AI voice agents ─────────────────────────────────────────────────────

describe("public API contract: AI voice agents", () => {
  it("agents.list: a page of agents with caller numbers and variables per type", async () => {
    const response = await send("agents.list");
    assert.equal(response.status, 200);
    assertShape(response.body, "AgentList");
    const agent = (response.body as { data: Array<Record<string, unknown>> })
      .data[0]!;
    assert.equal(agent.callsFrom, "+13055550100");
    for (const hidden of ["providerAssistantId", "userId", "organizationId"]) {
      assert.equal(hidden in agent, false, `${hidden} stays private`);
    }
  });

  it("agents.list: pages up to 100 and refuses more, or an unknown type", async () => {
    const max = route("agents.list").maxLimit!;
    assert.equal(
      (await hit("agents.list", `/v1/ai-voice-agents?page=1&limit=${max}`))
        .status,
      200,
    );
    const over = await hit(
      "agents.list",
      `/v1/ai-voice-agents?limit=${max + 1}`,
    );
    assert.equal(over.status, 400);
    assertShape(over.body, "Error");
    assert.equal(
      (await hit("agents.list", "/v1/ai-voice-agents?type=robocall")).status,
      400,
    );
  });

  it("agents.phoneNumbers: the caller numbers, not an agent id", async () => {
    const response = await send("agents.phoneNumbers");
    assert.equal(response.status, 200);
    assertShape(response.body, "array<CallerNumber>");
  });

  it("agents.get: the agent with its variables; 400 for a malformed id, 404 for another workspace's", async () => {
    const response = await send("agents.get");
    assert.equal(response.status, 200);
    assertShape(response.body, "AgentDetail");
    assert.equal(
      (await hit("agents.get", "/v1/ai-voice-agents/not-a-uuid")).status,
      400,
    );
    const missing = await hit("agents.get", `/v1/ai-voice-agents/${OTHER}`);
    assert.equal(missing.status, 404);
    assertShape(missing.body, "Error");
  });

  describe("agents.startCall", () => {
    const path = `/v1/ai-voice-agents/${AGENT}/calls`;
    const start = (
      headers: Record<string, string> = {},
      body: unknown = {
        to: "+14155550123",
        from_number_id: NUMBER,
        variables: { first_name: "Ada" },
        metadata: { external_id: "crm-42" },
      },
    ) =>
      hit("agents.startCall", path, {
        body: JSON.stringify(body),
        headers,
      });
    const restore = () => {
      state.start = () => ({
        id: AGENT_CALL,
        status: "initiating",
        replayed: false,
      });
    };

    it("201 { id, status } without a key; with a key, idempotent_replayed false", async () => {
      const plain = await start();
      assert.equal(plain.status, 201);
      assertShape(plain.body, "StartedCall");
      assert.equal((plain.body as { id: string }).id, AGENT_CALL);
      assert.equal((plain.body as { status: string }).status, "initiating");
      assert.equal("idempotent_replayed" in (plain.body as object), false);
      const keyed = await start({
        "Idempotency-Key": "n8n:wf:exec:node:r0:i0",
      });
      assert.equal(keyed.status, 201);
      assert.equal(
        (keyed.body as { idempotent_replayed: boolean }).idempotent_replayed,
        false,
      );
    });

    it("200, Idempotent-Replayed: true and idempotent_replayed true on a replay", async () => {
      state.start = () => ({
        id: AGENT_CALL,
        status: "ringing",
        replayed: true,
      });
      try {
        const replay = await start({ "Idempotency-Key": "reminder-1" });
        assert.equal(replay.status, 200);
        assert.equal(replay.headers.get("idempotent-replayed"), "true");
        assertShape(replay.body, "StartedCall");
        assert.equal(
          (replay.body as { idempotent_replayed: boolean }).idempotent_replayed,
          true,
        );
      } finally {
        restore();
      }
    });

    it("202 queued with queued_at and expires_at when the call waits for capacity", async () => {
      state.start = () => ({
        id: AGENT_CALL,
        status: "queued",
        replayed: false,
        queue: {
          queuedAt: new Date("2026-12-01T14:00:00.000Z"),
          expiresAt: new Date("2026-12-01T16:00:00.000Z"),
        },
      });
      try {
        const queued = await start({ "Idempotency-Key": "lead-9" });
        assert.equal(queued.status, 202);
        assert.deepEqual(queued.body, {
          id: AGENT_CALL,
          status: "queued",
          idempotent_replayed: false,
          queued_at: "2026-12-01T14:00:00.000Z",
          expires_at: "2026-12-01T16:00:00.000Z",
        });
      } finally {
        restore();
      }
    });

    it("400 for a key outside the pattern, a missing number or a bad variables body", async () => {
      const pattern = new RegExp(contract.idempotencyKeyPattern);
      assert.equal(pattern.test("has space"), false);
      assert.equal(
        (await start({ "Idempotency-Key": "has space" })).status,
        400,
      );
      const missing = await start({}, {});
      assert.equal(missing.status, 400);
      assertShape(missing.body, "ValidationError");
      assert.equal(
        (await start({}, { to: "+14155550123", variables: "nope" })).status,
        400,
      );
    });

    for (const code of contract.errorCodes.idempotencyReplayRefused) {
      it(`409 with code ${code} for a replayed key whose first attempt never dialed`, async () => {
        state.start = () => {
          throw new ConflictException({
            statusCode: 409,
            error: "Conflict",
            code,
            message: "Nothing was dialed. Send a new Idempotency-Key.",
          });
        };
        try {
          const refused = await start({ "Idempotency-Key": "retry-1" });
          assert.equal(refused.status, 409);
          assertShape(refused.body, "CodedError");
          assert.equal((refused.body as { code: string }).code, code);
        } finally {
          restore();
        }
      });
    }

    it("422 for a key already used on another agent or number", async () => {
      state.start = () => {
        throw new UnprocessableEntityException(
          "This idempotency key was already used for a different call. Send a new key to place a new call.",
        );
      };
      try {
        const refused = await start({ "Idempotency-Key": "reused" });
        assert.equal(refused.status, 422);
        assertShape(refused.body, "Error");
      } finally {
        restore();
      }
    });

    it("429 with the capacity codes the node does not retry", async () => {
      const [queueFull, deferred] = contract.errorCodes.capacity;
      const errors = [
        new VoiceAgentCallStartError(
          VoiceAgentCallStartOutcome.retryable_before_placement,
          new HttpException(
            {
              statusCode: HttpStatus.TOO_MANY_REQUESTS,
              error: "Too Many Requests",
              code: queueFull,
              retryAfterMs: 30_000,
              message:
                "The call queue is full. Nothing was queued; retry in 30s.",
            },
            HttpStatus.TOO_MANY_REQUESTS,
          ),
        ),
        new VoiceAgentCallStartError(
          VoiceAgentCallStartOutcome.retryable_before_placement,
          new ProviderDispatchDeferredError("account_cps" as never, 5_000),
        ),
      ];
      try {
        for (const [index, error] of errors.entries()) {
          state.start = () => {
            throw error;
          };
          const refused = await start({ "Idempotency-Key": `busy-${index}` });
          assert.equal(refused.status, 429);
          assertShape(refused.body, "CodedError");
          assert.equal(
            (refused.body as { code: string }).code,
            index === 0 ? queueFull : deferred,
          );
        }
      } finally {
        restore();
      }
    });
  });

  it("agents.callResult: the result as VoiceAgentResultService shapes it", async () => {
    const response = await send("agents.callResult");
    assert.equal(response.status, 200);
    assertShape(response.body, "AgentCallResult");
    const result = response.body as Record<string, unknown>;
    assert.ok(contract.enums.aiCallStatus!.includes(result.status as string));
    assert.ok(contract.enums.aiOutcome!.includes(result.outcome as string));
    assert.equal(
      (await hit("agents.callResult", "/v1/ai-voice-agents/calls/nope")).status,
      400,
    );
    assert.equal(
      (await hit("agents.callResult", `/v1/ai-voice-agents/calls/${OTHER}`))
        .status,
      404,
    );
  });

  it("agents.callResult: queue times on a queued call, qualification on a qualification call", () => {
    const results = Object.create(
      VoiceAgentResultService.prototype,
    ) as VoiceAgentResultService;
    const queued = results.toResult({
      ...agentCallRow,
      status: "queued",
      outcome: null,
      dispatch: {
        queuedAt: new Date("2026-12-01T14:00:00.000Z"),
        expiresAt: new Date("2026-12-01T16:00:00.000Z"),
      },
    } as never);
    assertShape(JSON.parse(JSON.stringify(queued)), "AgentCallResult");
    assert.equal(queued.queued_at, "2026-12-01T14:00:00.000Z");
    const qualified = results.toResult({
      ...agentCallRow,
      qualificationResult: { status: "qualified", score: 82 },
      qualificationSnapshot: { version: 3 },
    } as never);
    assertShape(JSON.parse(JSON.stringify(qualified)), "AgentCallResult");
    assert.equal(
      (qualified as { qualification_configuration_version?: number })
        .qualification_configuration_version,
      3,
    );
  });

  it("agents.cancelCall: 201 cancelled; 409 call_not_cancellable once dialing; 404 for another workspace's", async () => {
    const response = await send("agents.cancelCall");
    assert.equal(response.status, 201);
    assertShape(response.body, "CancelledCall");
    const calls = Object.assign(
      Object.create(VoiceAgentCallService.prototype),
      {
        dispatches: {
          cancel: async () => ({
            result: "not_cancellable",
            status: "ringing",
          }),
        },
      },
    ) as VoiceAgentCallService;
    state.cancel = () => calls.cancelQueued(ORG_CTX, AGENT_CALL);
    try {
      const refused = await send("agents.cancelCall");
      assert.equal(refused.status, 409);
      assertShape(refused.body, "CodedError");
      assert.equal(
        (refused.body as { code: string }).code,
        contract.errorCodes.notCancellable,
      );
    } finally {
      state.cancel = () => ({ id: AGENT_CALL, status: "cancelled" });
    }
    assert.equal(
      (
        await hit(
          "agents.cancelCall",
          `/v1/ai-voice-agents/calls/${OTHER}/cancel`,
        )
      ).status,
      404,
    );
    assert.equal(
      (await hit("agents.cancelCall", "/v1/ai-voice-agents/calls/nope/cancel"))
        .status,
      400,
    );
  });

  it("agents.listCalls: a page of results, up to 100 per page", async () => {
    const response = await send("agents.listCalls");
    assert.equal(response.status, 200);
    assertShape(response.body, "AgentCallPage");
    const max = route("agents.listCalls").maxLimit!;
    assert.equal(
      (
        await hit(
          "agents.listCalls",
          `/v1/ai-voice-agents/${AGENT}/calls?limit=${max + 1}`,
        )
      ).status,
      400,
    );
  });

  it("qualification routes the unreleased node candidate depends on", async () => {
    assert.equal((await send("qualification.templates")).status, 200);
    assert.equal((await send("qualification.results")).status, 200);
    assert.equal((await send("qualification.create")).status, 201);
    assert.equal(
      (
        await hit("qualification.create", "/v1/ai-voice-agents", {
          body: JSON.stringify({ name: "Front desk", type: "receptionist" }),
        })
      ).status,
      400,
    );
    assert.equal((await send("qualification.update")).status, 200);
    assert.equal(
      (
        await hit(
          "qualification.update",
          `/v1/ai-voice-agents/${AGENT}/qualification`,
          { body: "{}" },
        )
      ).status,
      400,
    );
  });
});

// ── Contacts ────────────────────────────────────────────────────────────

describe("public API contract: contacts (HOOK-009)", () => {
  it("contacts.list: a page of contacts, up to 100 per page", async () => {
    const response = await hit(
      "contacts.list",
      "/v1/contacts?query=ada&page=1&limit=100",
    );
    assert.equal(response.status, 200);
    assertShape(response.body, "ContactPage");
    const contact = (response.body as { data: Array<Record<string, unknown>> })
      .data[0]!;
    for (const hidden of ["userId", "organizationId"]) {
      assert.equal(hidden in contact, false, `${hidden} stays private`);
    }
    const over = await hit("contacts.list", "/v1/contacts?limit=101");
    assert.equal(over.status, 400);
  });

  it("contacts.get: 200 contact; 400 malformed id; 404 another workspace's", async () => {
    const response = await send("contacts.get");
    assert.equal(response.status, 200);
    assertShape(response.body, "Contact");
    const foreign = await send("contacts.get", { key: PERSONAL_KEY });
    assert.equal(
      foreign.status,
      404,
      "the same existing contact is outside the personal key's workspace",
    );
    assertShape(foreign.body, "Error");
    assert.equal((await hit("contacts.get", "/v1/contacts/nope")).status, 400);
    const missing = await hit("contacts.get", `/v1/contacts/${OTHER}`);
    assert.equal(missing.status, 404);
    assertShape(missing.body, "Error");
  });

  it("contacts.create: 201 with every field the node sends; 400 for a duplicate or a missing number", async () => {
    const response = await hit("contacts.create", "/v1/contacts", {
      body: JSON.stringify({
        phoneNumber: "+14155550100",
        name: "Ada Lovelace",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.com",
        organization: "Analytical Engines",
        jobTitle: "Founder",
        state: "CA",
        website: "https://example.com",
        revenue: "$1M",
        companySize: "11-50",
        source: "n8n",
        note: "From the form",
      }),
    });
    assert.equal(response.status, 201);
    assertShape(response.body, "Contact");
    state.contactExists = true;
    try {
      const duplicate = await send("contacts.create");
      assert.equal(duplicate.status, 400);
      assertShape(duplicate.body, "Error");
    } finally {
      state.contactExists = false;
    }
    const invalid = await hit("contacts.create", "/v1/contacts", {
      body: JSON.stringify({ email: "ada@example.com" }),
    });
    assert.equal(invalid.status, 400);
    assertShape(invalid.body, "ValidationError");
  });

  it("contacts.upsert: 201 when it created, 200 when it found, with created", async () => {
    state.upsertCreated = true;
    const created = await send("contacts.upsert");
    assert.equal(created.status, 201);
    assertShape(created.body, "UpsertedContact");
    state.upsertCreated = false;
    try {
      const found = await send("contacts.upsert");
      assert.equal(found.status, 200);
      assert.equal((found.body as { created: boolean }).created, false);
    } finally {
      state.upsertCreated = true;
    }
    assert.equal(
      (await hit("contacts.upsert", "/v1/contacts", { body: "{}" })).status,
      400,
    );
  });

  it("contacts.update: a partial patch; 400 for an invalid field", async () => {
    const response = await send("contacts.update");
    assert.equal(response.status, 200);
    assertShape(response.body, "Contact");
    assert.equal(
      (
        await hit("contacts.update", `/v1/contacts/${CONTACT}`, {
          body: JSON.stringify({ email: "not-an-email" }),
        })
      ).status,
      400,
    );
  });

  it("contacts.delete: { deleted, id } only with the contact's own number", async () => {
    const response = await send("contacts.delete");
    assert.equal(response.status, 200);
    assertShape(response.body, "DeletedContact");
    assert.deepEqual(response.body, { deleted: true, id: CONTACT });
    const refused = await hit("contacts.delete", `/v1/contacts/${CONTACT}`);
    assert.equal(refused.status, 400);
    assertShape(refused.body, "Error");
  });

  it("contacts.addNote: returns the saved note and bounds the required content", async () => {
    const id = "contacts.addNote";
    const created = await send(id);
    assert.equal(created.status, 201);
    assertShape(created.body, "ContactNote");
    assert.deepEqual(created.body, {
      id: OTHER,
      contactId: CONTACT,
      content: "Follow up Friday",
      createdAt: contactRow.createdAt.toISOString(),
    });

    for (const body of [
      {},
      { content: 4 },
      { content: " \n " },
      { content: "x".repeat(2001) },
    ]) {
      const refused = await send(id, { body: JSON.stringify(body) });
      assert.equal(refused.status, 400);
      assertShape(refused.body, "ValidationError");
    }
  });

  it("contacts.addNote: a foreign contact and a missing contact both return 404", async () => {
    const id = "contacts.addNote";
    const foreign = await send(id, { key: PERSONAL_KEY });
    const missing = await hit(id, `/v1/contacts/${OTHER}/notes`, {
      body: JSON.stringify({ content: "Follow up Friday" }),
    });
    assert.equal(foreign.status, 404);
    assert.equal(missing.status, 404);
    assert.deepEqual(foreign.body, missing.body);
  });
});

// ── Calls ───────────────────────────────────────────────────────────────

describe("public API contract: calls (HOOK-010)", () => {
  it("calls.list: a page of summaries with the filters the node sends", async () => {
    const unfiltered = await send("calls.list");
    assert.equal((unfiltered.body as { data: unknown[] }).data.length, 2);
    const response = await hit(
      "calls.list",
      `/v1/calls?contact_id=${CONTACT}&outcome=meeting_booked&status=completed&date_from=2026-12-01T00:00:00.000Z&date_to=2026-12-02T00:00:00.000Z&page=1&limit=100`,
    );
    assert.equal(response.status, 200);
    assertShape(response.body, "CallPage");
    assert.deepEqual(
      (
        response.body as { data: Array<{ id: string; contactId: string }> }
      ).data.map((call) => ({ id: call.id, contactId: call.contactId })),
      [{ id: CALL, contactId: CONTACT }],
    );
    assert.equal((response.body as { total: number }).total, 1);
    const otherContact = await hit(
      "calls.list",
      `/v1/calls?contact_id=${OTHER}`,
    );
    assert.deepEqual(
      (otherContact.body as { data: Array<{ id: string }> }).data.map(
        (call) => call.id,
      ),
      [SECOND_CALL],
    );
    const summary = (response.body as { data: Array<Record<string, unknown>> })
      .data[0]!;
    assert.equal("cost" in summary, false, "cost stays private");
    for (const outcome of contract.enums.callOutcome!) {
      assert.equal(
        (await hit("calls.list", `/v1/calls?outcome=${outcome}`)).status,
        200,
        outcome,
      );
    }
    for (const status of contract.enums.callStatus!) {
      assert.equal(
        (await hit("calls.list", `/v1/calls?status=${status}`)).status,
        200,
        status,
      );
    }
    for (const bad of [
      "outcome=great",
      "contact_id=nope",
      "date_from=yesterday",
      "limit=101",
    ]) {
      assert.equal(
        (await hit("calls.list", `/v1/calls?${bad}`)).status,
        400,
        bad,
      );
    }
  });

  it("calls.get: the event-shaped detail; 400 malformed id; 404 another workspace's", async () => {
    const response = await send("calls.get");
    assert.equal(response.status, 200);
    assertShape(response.body, "CallDetail");
    assert.equal(
      "voiceAgentCall" in (response.body as object),
      false,
      "ordinary calls keep the AI-call detail optional",
    );
    assert.equal(
      (response.body as { recording: { url: string } }).recording.url,
      "https://cdn.example/recording-1.mp3",
    );
    assert.equal((await hit("calls.get", "/v1/calls/nope")).status, 400);
    assert.equal((await hit("calls.get", `/v1/calls/${OTHER}`)).status, 404);
  });

  it("calls.get: an analyzed AI call retains the outcome and summary built by buildCallDetailData", async () => {
    const response = await hit("calls.get", `/v1/calls/${ANALYZED_CALL}`);
    assert.equal(response.status, 200);
    assertShape(response.body, "CallDetail");
    const detail = response.body as {
      voiceAgentCall: { outcome: string; summary: string };
    };
    assert.equal(detail.voiceAgentCall.outcome, agentCallRow.outcome);
    assert.equal(detail.voiceAgentCall.summary, agentCallRow.summary);
  });

  it("calls.recording: a private mp3 download; 404 when there is none", async () => {
    const response = await send("calls.recording");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(
      response.headers.get("content-disposition"),
      `attachment; filename="recording-${CALL}.mp3"`,
    );
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    state.recording = null;
    try {
      assert.equal((await send("calls.recording")).status, 404);
    } finally {
      state.recording = Buffer.from("ID3-recording");
    }
  });
});

// ── Dialer link ─────────────────────────────────────────────────────────

describe("public API contract: click-to-call dialer link", () => {
  it("clickToCall.create: 201 with the link fields the node reads, in both workspace types", async () => {
    const organization = await send("clickToCall.create");
    assert.equal(organization.status, 201);
    assertShape(organization.body, "DialerLink");
    const personal = await hit(
      "clickToCall.create",
      "/integrations/custom/click-to-call",
      {
        key: PERSONAL_KEY,
        body: JSON.stringify({
          phoneNumber: "+14155550100",
          fromNumber: "+13055550100",
        }),
      },
    );
    assert.equal(personal.status, 201);
    assertShape(personal.body, "DialerLink");
  });

  it("clickToCall.create: 422 when an organization does not say who calls; 400 without a number", async () => {
    const anonymous = await hit(
      "clickToCall.create",
      "/integrations/custom/click-to-call",
      { body: JSON.stringify({ phoneNumber: "+14155550100" }) },
    );
    assert.equal(anonymous.status, 422);
    assertShape(anonymous.body, "Error");
    assert.equal(
      (
        await hit("clickToCall.create", "/integrations/custom/click-to-call", {
          body: JSON.stringify({ agentEmail: "agent@example.com" }),
        })
      ).status,
      400,
    );
  });
});

// ── Templates and the SDK prefix ────────────────────────────────────────

describe("n8n template replay (COMPATIBILITY §3.9)", () => {
  const directory = resolve(
    __dirname,
    "../../../../..",
    contract.templates.directory,
  );
  const files = readdirSync(directory)
    .filter((file) => file.endsWith(".json"))
    .sort();
  const templates = files.map((file) => ({
    file,
    nodes: (
      JSON.parse(readFileSync(resolve(directory, file), "utf8")) as {
        nodes: Array<{
          type: string;
          name: string;
          parameters: Record<string, any>;
        }>;
      }
    ).nodes,
  }));

  it("matches the commercial template inventory", () => {
    assert.equal(files.length, contract.templates.count);
  });

  it("uses only node operations whose routes are in the contract", () => {
    const known = new Set(contract.routes.map((r) => r.id));
    const problems: string[] = [];
    for (const { file, nodes } of templates) {
      for (const node of nodes) {
        if (!/^n8n-nodes-ringee\.ringee(Tool)?$/.test(node.type)) continue;
        const operation = `${node.parameters.resource}.${node.parameters.operation}`;
        const routes = contract.n8nOperations[operation];
        if (!Array.isArray(routes)) {
          problems.push(`${file}: ${operation} is not a known node operation`);
          continue;
        }
        for (const id of routes) {
          if (!known.has(id))
            problems.push(`${file}: ${operation} needs ${id}`);
        }
      }
    }
    assert.deepEqual(problems, []);
  });

  it("listens only to events Ringee emits", () => {
    const emitted = new Set(Object.keys(OUTBOUND_EVENT_NAME_TO_ENUM));
    const unknown = templates.flatMap(({ file, nodes }) =>
      nodes
        .filter((node) => node.type === "n8n-nodes-ringee.ringeeTrigger")
        .flatMap((node) => (node.parameters.events ?? []) as string[])
        .filter((event) => !emitted.has(event))
        .map((event) => `${file}: ${event}`),
    );
    assert.deepEqual(unknown, []);
  });

  it("requires capability values this server answers, except the known D-07 templates", async () => {
    const served = (await send("capabilities.get", { record: false })).body as {
      apiVersion: number;
      capabilities: Record<string, unknown>;
    };
    const unsatisfied: string[] = [];
    for (const { file, nodes } of templates) {
      const checks = nodes.flatMap((node) =>
        [
          ...String(node.parameters.jsCode ?? "").matchAll(
            /(apiVersion|capabilities\?\.(\w+))\s*!==\s*(true|false|\d+)/g,
          ),
        ].map((match) => ({
          name: match[2] ?? "apiVersion",
          wanted: JSON.parse(match[3]!) as unknown,
        })),
      );
      const fails = checks.some(({ name, wanted }) =>
        name === "apiVersion"
          ? served.apiVersion !== wanted
          : served.capabilities[name] !== wanted,
      );
      if (fails) unsatisfied.push(file);
    }
    assert.deepEqual(
      unsatisfied,
      Object.keys(contract.templates.unsatisfiedCapabilityChecks).sort(),
    );
  });
});

describe("the public API's guards stay off the Dialer SDK routes (COMPATIBILITY §4.5)", () => {
  const guardsOf = (target: object): unknown[] =>
    (Reflect.getMetadata("__guards__", target) as unknown[] | undefined) ?? [];

  it("are attached per controller, never globally", () => {
    const appModule = readFileSync(
      resolve(__dirname, "../../app.module.ts"),
      "utf8",
    );
    const globals = [
      ...appModule.matchAll(/provide:\s*(APP_\w+)[\s\S]*?useClass:\s*(\w+)/g),
    ].map((match) => `${match[1]} ${match[2]}`);
    assert.deepEqual(globals, ["APP_GUARD ClerkAuthGuard"]);
    const main = readFileSync(resolve(__dirname, "../../main.ts"), "utf8");
    assert.doesNotMatch(
      main,
      /useGlobal(Guards|Interceptors|Filters)\(/,
      "a global guard, interceptor or filter also reaches /api/v1/sdk/*",
    );
  });

  it("are on every public controller and on no SDK controller", () => {
    for (const controller of [
      ...expansionControllers,
      PublicAiVoiceAgentController,
      PublicContactsController,
      PublicCallsController,
      PublicCapabilitiesController,
    ]) {
      assert.ok(
        guardsOf(controller).includes(CustomIntegrationApiKeyGuard),
        controller.name,
      );
    }
    for (const controller of [
      SdkAuthController,
      SdkCallController,
      SdkSessionController,
    ]) {
      const methods = Object.getOwnPropertyNames(controller.prototype).map(
        (name) =>
          (controller.prototype as Record<string, object>)[name] as object,
      );
      for (const target of [controller, ...methods]) {
        const guards = guardsOf(target);
        assert.equal(guards.includes(CustomIntegrationApiKeyGuard), false);
        assert.equal(guards.includes(PublicApiRateLimitGuard), false);
      }
    }
  });
});

describe("the response checker refuses what would break a consumer (negative checks)", () => {
  it("rejects stale request URLs when a published route changes, ignoring only query strings and substituting parameters", () => {
    assert.equal(
      publishedRequestPath(
        "/v1/contacts/:id",
        `/v1/contacts/${CONTACT}?limit=1`,
      ),
      `/v1/contacts/${CONTACT}?limit=1`,
    );
    assert.throws(() =>
      publishedRequestPath(
        "/v2/contacts/:id",
        `/v1/contacts/${CONTACT}?limit=1`,
      ),
    );
    assert.throws(() =>
      publishedRequestPath(
        "/v1/contacts/:id/activity",
        `/v1/contacts/${CONTACT}`,
      ),
    );
    assert.throws(() => publishedRequestPath("/v1/contacts", "/v1/calls"));
  });
  const contact = JSON.parse(
    JSON.stringify({
      ...contactRow,
      state: contactRow.locationRegion,
      website: contactRow.websiteUrl,
    }),
  ) as Record<string, unknown>;

  it("accepts the contact as the API serves it", () => {
    assert.deepEqual(shapeProblems(contact, "Contact"), []);
  });

  it("refuses a removed field, a changed type and a missing error code", () => {
    const { email: _email, ...withoutEmail } = contact;
    assert.deepEqual(shapeProblems(withoutEmail, "Contact"), [
      "$.email: missing",
    ]);
    assert.notDeepEqual(
      shapeProblems({ ...contact, phoneNumber: 14155550100 }, "Contact"),
      [],
    );
    assert.notDeepEqual(
      shapeProblems(
        { statusCode: 409, message: "x", error: "Conflict" },
        "CodedError",
      ),
      [],
    );
  });

  it("refuses a broken item inside a list and a wrongly typed optional field", () => {
    assert.notDeepEqual(
      shapeProblems(
        [{ id: NUMBER, isoCountry: null, kind: "purchased" }],
        "array<CallerNumber>",
      ),
      [],
    );
    assert.notDeepEqual(
      shapeProblems(
        {
          call_id: AGENT_CALL,
          status: "queued",
          outcome: null,
          summary: null,
          sentiment: null,
          extracted_data: {},
          metadata: {},
          queued_at: 1764597600000,
        },
        "AgentCallResult",
      ),
      [],
    );
  });
});

describe("public API contract: expansion waves", () => {
  for (const [id, request] of Object.entries(expansionSamples)) {
    const published = route(id);
    const init =
      "body" in request ? { body: JSON.stringify(request.body) } : undefined;
    it(`${id} returns its declared response`, async () => {
      const result = await send(id);
      assert.equal(result.status, published.status[0], result.text);
      assertShape(result.body, published.response!);
      assert.doesNotMatch(result.text, /internal-claim|internal-account/);
    });
    if (published.status.includes(400)) {
      it(`${id} rejects malformed input`, async () => {
        const path = request.path.replace(/\?.*$/, "");
        const malformed = init
          ? await hit(id, path, {
              body:
                "{}" === init.body
                  ? '{"invalid":true}'
                  : invalidExpansionBody(id),
            })
          : await hit(
              id,
              /:\w+/.test(published.path)
                ? replaceExpansionId(path, "bad-id")
                : `${path}?limit=51`,
            );
        assert.equal(malformed.status, 400, malformed.text);
        assertShape(malformed.body, "Error");
      });
    }
    if (published.status.includes(403)) {
      it(`${id} requires an organization for campaigns`, async () => {
        assert.equal((await send(id, { key: PERSONAL_KEY })).status, 403);
      });
    }
    if (published.status.includes(404)) {
      it(`${id} answers 404 for an existing resource in another workspace`, async () => {
        const foreign = await send(id, { key: OTHER_ORG_KEY });
        assert.equal(foreign.status, 404, foreign.text);
        assertShape(foreign.body, "Error");
        if (/:\w+/.test(published.path)) {
          const missing = await hit(
            id,
            replaceExpansionId(request.path, OTHER),
            init,
          );
          assert.equal(missing.status, 404, missing.text);
          assert.deepEqual(missing.body, foreign.body);
        }
      });
    }
    if (published.status.includes(409)) {
      it(`${id} refuses to mutate an actively claimed callback`, async () => {
        const result = await hit(
          id,
          replaceExpansionId(request.path, ANALYZED_CALL),
          init,
        );
        assert.equal(result.status, 409);
        assertShape(result.body, "Error");
      });
    }
  }

  it("reports the authenticated integration and personal workspace from the key", async () => {
    const result = await send("workspaces.whoami", { key: PERSONAL_KEY });
    assert.deepEqual(result.body, {
      actor: { kind: "integration", integrationId: "integration-9" },
      workspace: { type: "personal", id: "personal" },
    });
  });
});

function replaceExpansionId(path: string, replacement: string) {
  return path.replace(
    /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/,
    replacement,
  );
}

function invalidExpansionBody(id: string) {
  if (id === "meetings.update") return JSON.stringify({ duration: -1 });
  if (id === "meetings.cancel") return JSON.stringify({ confirm: false });
  return "{}";
}

describe("public API contract: coverage", () => {
  it("exercises every route and every status the contract lists", () => {
    const missing = contract.routes.flatMap((r) =>
      r.status
        .filter((status) => !observed.get(r.id)?.has(status))
        .map((status) => `${r.id} ${status}`),
    );
    assert.deepEqual(missing, []);
    const undeclared = contract.routes.flatMap((r) =>
      [...(observed.get(r.id) ?? [])]
        .filter((status) => !r.status.includes(status))
        .map((status) => `${r.id} ${status}`),
    );
    assert.deepEqual(undeclared, [], "a status the contract does not list");
  });
});
