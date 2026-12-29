/// <reference types="node" />

import { randomUUID } from "node:crypto";
import { ConflictException, NotFoundException } from "@nestjs/common";
import type {
  AiConversation,
  AiMessage,
  AiToolEvent,
  Prisma,
} from "@ringee/database";
import type {
  AiStreamEvent,
  AiStreamRequest,
  AiUsage,
  ExecutionContext,
} from "@ringee/platform";
import { fromClerkUser } from "@ringee/platform";
import { AiConversationService } from "../src/services/ai-agents/ai-conversation.service";
import type { AiChatStreamEvent } from "../src/services/ai-agents/ai-event.types";
import { AssistantActionsService } from "../src/services/assistant/assistant-actions.service";
import { AssistantAuthorityService } from "../src/services/assistant/assistant-authority.service";
import { AssistantBillingService } from "../src/services/assistant/assistant-billing.service";
import { AssistantCardsService } from "../src/services/assistant/assistant-cards.service";
import { AssistantContextService } from "../src/services/assistant/assistant-context.service";
import { ASSISTANT_SUMMARY_PROMPT } from "../src/services/assistant/assistant-prompt";
import { AssistantSummaryService } from "../src/services/assistant/assistant-summary.service";
import { AssistantTurnLockService } from "../src/services/assistant/assistant-turn-lock.service";
import { AssistantTurnService } from "../src/services/assistant/assistant-turn.service";
import { AssistantUndoService } from "../src/services/assistant/assistant-undo.service";
import { AssistantService } from "../src/services/assistant/assistant.service";
import type {
  AssistantTool,
  AssistantToolInput,
  AssistantToolOutcome,
  AssistantToolsPort,
} from "../src/services/assistant/assistant.types";
import {
  clientIdempotencyKey,
  personalClientScope,
} from "../src/services/voice-agents";

/**
 * The assistant with everything around it in memory: the model, Redis, the
 * credit ledger and the tables. Nothing here calls a provider or a database.
 */

export const ORG = "11111111-1111-4111-8111-111111111111";
export const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
export const ANA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const BEN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const PRIYA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

export const admin = (id = ANA, org: string | null = ORG): ExecutionContext =>
  fromClerkUser({ id, activeOrgId: org, activeOrgRole: org && "org:admin" });
export const member = (id = BEN, org = ORG): ExecutionContext =>
  fromClerkUser({ id, activeOrgId: org, activeOrgRole: "org:member" });

// ── The model ───────────────────────────────────────────────────────────────

const USAGE: AiUsage = {
  inputTokens: 1_000,
  outputTokens: 200,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  model: "claude-haiku-5-5",
};

type Script = (
  request: AiStreamRequest,
) => AsyncIterable<AiStreamEvent> | Iterable<AiStreamEvent>;

/** A reply that ends in text. */
export const says =
  (text: string, usage: Partial<AiUsage> = {}): Script =>
  () => [
    { type: "text_delta", delta: text },
    {
      type: "completed",
      finishReason: "stop",
      usage: { ...USAGE, ...usage },
      replay: { provider: "anthropic", content: [{ type: "text", text }] },
    },
  ];

export interface ScriptedCall {
  name: string;
  input?: Record<string, unknown>;
  id?: string;
}

/** A reply that asks for tools, after thinking about it. */
export const calls =
  (list: ScriptedCall[], usage: Partial<AiUsage> = {}): Script =>
  () => {
    const made = list.map((call, index) => ({
      id: call.id ?? `toolu_${call.name}_${index}`,
      name: call.name,
      arguments: call.input ?? {},
    }));
    return [
      ...made.map(({ id, name }) => ({
        type: "tool_call_started" as const,
        id,
        name,
      })),
      ...made.map((call) => ({
        type: "tool_call_completed" as const,
        ...call,
      })),
      {
        type: "completed" as const,
        finishReason: "tool_calls" as const,
        usage: { ...USAGE, ...usage },
        replay: {
          provider: "anthropic",
          content: [
            { type: "thinking", thinking: "", signature: "signed" },
            ...made.map((call) => ({
              type: "tool_use",
              id: call.id,
              name: call.name,
              input: call.arguments,
            })),
          ],
        },
      },
    ];
  };

export class FakeClaude {
  readonly name = "anthropic";
  readonly requests: AiStreamRequest[] = [];
  readonly summaries: AiStreamRequest[] = [];
  /** What it writes when it is asked to sum a conversation up. */
  summary: Script = says("Summary.");
  private readonly script: Script[] = [];

  will(...replies: Script[]): this {
    this.script.push(...replies);
    return this;
  }

  async *stream(request: AiStreamRequest): AsyncIterable<AiStreamEvent> {
    const { signal: _signal, ...sent } = request;
    if (request.system === ASSISTANT_SUMMARY_PROMPT) {
      this.summaries.push(structuredClone(sent));
      yield* this.summary(request);
      return;
    }
    this.requests.push(structuredClone(sent));
    const reply = this.script.shift();
    if (!reply) throw new Error("The model was asked for one reply too many");
    yield* reply(request);
  }
}

// ── The tables ──────────────────────────────────────────────────────────────

let clock = 0;
/** Rows are told apart by their time, as they are in the database. */
const nextTime = () => new Date((clock = Math.max(clock + 1, Date.now())));

/** What a JSONB column gives back: the same data, its keys in another order. */
function jsonb<T>(value: T): T {
  if (value === null || value === undefined) return null as T;
  return JSON.parse(JSON.stringify(value), (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(
            ([a], [b]) => a.length - b.length || (a < b ? -1 : 1),
          ),
        )
      : item,
  );
}

export class Tables {
  readonly conversations = new Map<string, AiConversation>();
  readonly messages: AiMessage[] = [];
  readonly events: AiToolEvent[] = [];

  conversationRepository = {
    create: async (input: Partial<AiConversation>) => {
      const row = {
        id: randomUUID(),
        title: null,
        agentState: null,
        summary: null,
        summaryTokens: null,
        providerSelection: null,
        totalCostCredits: 0,
        lastMessageAt: null,
        archivedAt: null,
        createdAt: nextTime(),
        updatedAt: nextTime(),
        ...input,
      } as AiConversation;
      this.conversations.set(row.id, row);
      return { ...row };
    },
    findById: async (id: string) => {
      const row = this.conversations.get(id);
      return row ? { ...row } : null;
    },
    listForOwner: async (input: {
      userId: string;
      organizationId: string | null;
      agent?: string;
    }) =>
      [...this.conversations.values()]
        .filter(
          (row) =>
            !row.archivedAt &&
            (input.agent
              ? row.agent === input.agent
              : row.agent !== "assistant") &&
            (input.organizationId
              ? row.organizationId === input.organizationId
              : row.userId === input.userId && !row.organizationId) &&
            (input.agent !== "assistant" || row.userId === input.userId),
        )
        .sort((a, b) => Number(b.lastMessageAt) - Number(a.lastMessageAt)),
    updateTitle: async (id: string, title: string) => this.edit(id, { title }),
    archive: async (id: string) => this.edit(id, { archivedAt: new Date() }),
    touchLastMessageAt: async (id: string, at = new Date()) =>
      this.edit(id, { lastMessageAt: at }),
    incrementCost: async (id: string, amount: number) =>
      this.edit(id, {
        totalCostCredits: this.conversations.get(id)!.totalCostCredits + amount,
      }),
    patchAgentState: async (id: string, patch: Prisma.JsonObject) => {
      const state = this.conversations.get(id)!.agentState as object | null;
      this.edit(id, { agentState: jsonb({ ...state, ...patch }) });
    },
    // One statement in the database, which checks where the last one ended.
    saveSummary: async (
      id: string,
      summary: { text: string; tokens: number | null; through: string },
      after: string | null,
    ) => {
      const state = this.conversations.get(id)!.agentState as {
        summarizedThrough?: string;
      } | null;
      if ((state?.summarizedThrough ?? null) !== after) return false;
      this.edit(id, {
        summary: summary.text,
        summaryTokens: summary.tokens,
        agentState: jsonb({ ...state, summarizedThrough: summary.through }),
      });
      return true;
    },
  };

  messageRepository = {
    create: async (input: Partial<AiMessage>) => {
      const row = {
        id: randomUUID(),
        userId: null,
        status: "completed",
        content: null,
        toolName: null,
        model: null,
        inputTokens: null,
        outputTokens: null,
        cachedTokens: null,
        cacheWriteTokens: null,
        costCredits: null,
        createdAt: nextTime(),
        updatedAt: nextTime(),
        ...input,
        toolPayload: jsonb(input.toolPayload),
      } as AiMessage;
      this.messages.push(row);
      return { ...row };
    },
    finalize: async ({ id, ...data }: Partial<AiMessage> & { id: string }) => {
      const row = this.messages.find((message) => message.id === id)!;
      Object.assign(row, data);
      return { ...row };
    },
    setPayload: async (id: string, toolPayload: Prisma.JsonObject) => {
      const row = this.messages.find((message) => message.id === id)!;
      row.toolPayload = jsonb(toolPayload);
      return { ...row };
    },
    listSince: async (conversationId: string, since: Date | null) =>
      this.messages
        .filter(
          (row) =>
            row.conversationId === conversationId &&
            (!since || row.createdAt > since),
        )
        .map((row) => ({ ...row })),
    listForConversation: async (conversationId: string) =>
      this.messages.filter((row) => row.conversationId === conversationId),
  };

  eventRepository = {
    create: async (input: Partial<AiToolEvent>) => {
      const row = {
        id: randomUUID(),
        messageId: null,
        resolved: false,
        resolvedAt: null,
        resolutionData: null,
        createdAt: nextTime(),
        ...input,
        payload: jsonb(input.payload),
      } as AiToolEvent;
      this.events.push(row);
      return { ...row };
    },
    findById: async (id: string) => {
      const row = this.events.find((event) => event.id === id);
      return row ? { ...row } : null;
    },
    // One statement in the database: nothing runs between the check and the write.
    claim: async (
      input: {
        id: string;
        conversationId: string;
        kind: string;
        createdAfter?: Date;
      },
      resolutionData: Prisma.JsonObject,
    ) => {
      await Promise.resolve();
      const row = this.events.find(
        (event) =>
          event.id === input.id &&
          event.conversationId === input.conversationId &&
          event.kind === input.kind &&
          !event.resolved &&
          (!input.createdAfter || event.createdAt > input.createdAfter),
      );
      if (!row) return false;
      Object.assign(row, {
        resolved: true,
        resolvedAt: nextTime(),
        resolutionData: jsonb(resolutionData),
      });
      return true;
    },
    setResolution: async (id: string, resolutionData: Prisma.JsonObject) => {
      const row = this.events.find((event) => event.id === id)!;
      Object.assign(row, {
        resolvedAt: nextTime(),
        resolutionData: jsonb(resolutionData),
      });
      return { ...row };
    },
    reopen: async (id: string) => {
      const row = this.events.find((event) => event.id === id)!;
      Object.assign(row, {
        resolved: false,
        resolvedAt: null,
        resolutionData: null,
      });
      return { ...row };
    },
    listPendingConfirmations: async (conversationId: string) =>
      this.events.filter(
        (row) =>
          row.conversationId === conversationId &&
          row.kind === "confirmation_request" &&
          !row.resolved,
      ),
    recentForConversation: async (conversationId: string) =>
      this.events
        .filter((row) => row.conversationId === conversationId)
        .map((row) => ({ ...row })),
    listForConversation: async (conversationId: string) =>
      this.events.filter((row) => row.conversationId === conversationId),
  };

  private edit(id: string, data: Partial<AiConversation>): AiConversation {
    const row = Object.assign(this.conversations.get(id)!, data);
    return { ...row };
  }
}

// ── Redis, credit, tools ────────────────────────────────────────────────────

export class FakeRedis {
  readonly values = new Map<string, string>();
  setIfAbsent = async (key: string, value: string) => {
    if (this.values.has(key)) return false;
    this.values.set(key, value);
    return true;
  };
  getRaw = async (key: string) => this.values.get(key) ?? null;
  set = async (key: string, value: string) => void this.values.set(key, value);
  renewLease = async (key: string, token: string) =>
    this.values.get(key) === token;
  compareAndSwap = async (key: string, expected: string) => {
    if (this.values.get(key) !== expected) return false;
    this.values.delete(key);
    return true;
  };
}

export class FakeCredits {
  balance = 10;
  /** Debits that fail before one lands. */
  failures = 0;
  readonly debits: Array<{
    ctx: { userId: string; organizationId?: string | null };
    amount: number;
    key: string;
    source: string;
  }> = [];
  getBalance = async () => this.balance;
  consumeCredits = async (
    ctx: { userId: string; organizationId?: string | null },
    amount: number,
    ref: { idempotencyKey: string; source: string },
  ) => {
    if (this.failures > 0) {
      this.failures -= 1;
      throw new Error("The database is away");
    }
    // The ledger takes each key once (BILL-003).
    if (this.debits.some((debit) => debit.key === ref.idempotencyKey)) return;
    this.debits.push({
      ctx,
      amount,
      key: ref.idempotencyKey,
      source: ref.source,
    });
    this.balance -= amount;
  };
  get spent(): number {
    return this.debits.reduce((sum, debit) => sum + debit.amount, 0);
  }
}

const tool = (
  name: string,
  overrides: Partial<Omit<AssistantTool, "policy">> & {
    policy?: Partial<AssistantTool["policy"]>;
  } = {},
): AssistantTool => ({
  name,
  title: name.replace(/_/g, " "),
  description: `${name}.`,
  inputSchema: { type: "object", properties: {} },
  readOnly: false,
  destructive: false,
  takesConfirmFlag: false,
  voiceAgents: false,
  ...overrides,
  policy: {
    workspace: "any",
    authority: "member",
    confirmation: "none",
    billing: "none",
    ...overrides.policy,
  },
});

/** The policies the real catalog declares for these operations. */
const TOOLS: readonly AssistantTool[] = [
  tool("search_contacts", { readOnly: true }),
  tool("log_call_outcome"),
  tool("get_ai_voice_agent_call", { readOnly: true, voiceAgents: true }),
  tool("list_calls", { readOnly: true }),
  tool("list_callbacks", { readOnly: true }),
  tool("get_call_analytics", { readOnly: true }),
  tool("create_callback"),
  tool("cancel_callback"),
  tool("reschedule_callback"),
  tool("add_to_dnc"),
  tool("add_contact_note"),
  tool("create_contact"),
  tool("delete_contact", {
    destructive: true,
    takesConfirmFlag: true,
    policy: { confirmation: "double" },
  }),
  tool("cancel_meeting", { destructive: true, takesConfirmFlag: true }),
  tool("create_call_session", { policy: { confirmation: "human" } }),
  tool("start_ai_voice_agent_call", {
    voiceAgents: true,
    policy: { confirmation: "human", billing: "ringee_credits" },
  }),
  tool("update_campaign_status", {
    policy: { workspace: "organization", authority: "admin" },
  }),
  tool("list_ai_pipelines", {
    readOnly: true,
    policy: { authority: "admin" },
  }),
];

export class FakeTools implements AssistantToolsPort {
  readonly runs: Array<{
    name: string;
    input: AssistantToolInput;
    execution: ExecutionContext;
  }> = [];
  readonly answers = new Map<
    string,
    (input: AssistantToolInput) => Promise<AssistantToolOutcome>
  >();
  /** Inputs a tool's own schema refuses. */
  readonly invalid = new Map<string, string>();

  list = () => TOOLS;

  answer(
    name: string,
    result: Record<string, unknown>,
    options: { ok?: boolean; during?: () => Promise<void> | void } = {},
  ): this {
    this.answers.set(name, async () => {
      await options.during?.();
      return { ok: options.ok ?? true, result };
    });
    return this;
  }

  validate(name: string, input: unknown) {
    const error = this.invalid.get(name);
    return error
      ? { ok: false as const, error }
      : { ok: true as const, input: { ...(input as AssistantToolInput) } };
  }

  async run(execution: ExecutionContext, name: string, input: unknown) {
    this.runs.push({ name, input: input as AssistantToolInput, execution });
    const answer = this.answers.get(name);
    return answer
      ? answer(input as AssistantToolInput)
      : { ok: true, result: { ok: true } };
  }

  ran = (name: string) => this.runs.filter((run) => run.name === name);
}

// ── All of it, wired ────────────────────────────────────────────────────────

export function build() {
  const claude = new FakeClaude();
  const tables = new Tables();
  const credits = new FakeCredits();
  const tools = new FakeTools();
  const redis = new FakeRedis();
  const events: Array<{ channel: string; event: AiChatStreamEvent }> = [];
  const roles = new Map<string, string>([
    [`${ANA}:${ORG}`, "org:admin"],
    [`${BEN}:${ORG}`, "org:member"],
    [`${ANA}:${OTHER_ORG}`, "org:admin"],
  ]);
  const blocked = new Set<string>();
  const deletedNotes: string[] = [];
  const deletedContacts: string[] = [];
  /** Contacts somebody called, booked or wrote about since they were created. */
  const usedContacts = new Set<string>();
  const callbacks = new Map<
    string,
    { id: string; status: string; scheduledAt: Date; contactId: string }
  >();
  /** The Do Not Call list, by number. Each time one is added it is a new entry. */
  const dnc = new Map<string, { id: string }>();
  const numbers = [{ id: "number-1", phoneNumber: "+14155550142" }];
  /** The number the AI agent is assigned, when it has one. */
  const agent = { callerNumberId: null as string | null };
  /** The rows of the AI calls, by the key Ringee keeps them under. */
  const agentCallsByKey = new Map<
    string,
    { id: string; status: string; providerCallControlId: string | null }
  >();
  /** A call as its start leaves it, whatever that start gets to answer. */
  const agentCallStarted = (
    execution: ExecutionContext,
    idempotencyKey: unknown,
    status = "initiating",
  ) =>
    void agentCallsByKey.set(
      clientIdempotencyKey(
        personalClientScope(execution),
        String(idempotencyKey),
      ),
      { id: "agent-call-1", status, providerCallControlId: null },
    );
  const contact = {
    id: PRIYA,
    name: "Priya Shah",
    company: "Coastal Supply Co.",
    phoneNumber: "+13055550164",
    timezone: "America/New_York",
    organizationId: ORG,
    updatedAt: new Date("2026-12-29T12:00:00.000Z"),
  };
  /** Calls and AI calls of the organization, by who placed them. */
  const placedBy = new Map<string, string>();
  const listeners = new Set<(payload: unknown) => void>();

  const conversationService = new AiConversationService(
    tables.conversationRepository as never,
    tables.messageRepository as never,
    tables.eventRepository as never,
  );
  const billing = new AssistantBillingService(
    credits as never,
    tables.conversationRepository as never,
  );
  const authority = new AssistantAuthorityService(
    {
      getMemberRole: async (userId: string, organizationId: string) =>
        roles.get(`${userId}:${organizationId}`) ?? null,
    } as never,
    {
      findById: async (id: string) => ({
        id,
        blockedAt: blocked.has(id) ? new Date() : null,
      }),
    } as never,
    {
      findByIdForOwner: async (
        _ctx: unknown,
        id: string,
        options: { filterUserId?: string } = {},
      ) =>
        placedBy.has(id) &&
        (!options.filterUserId || placedBy.get(id) === options.filterUserId)
          ? { id, userId: placedBy.get(id) }
          : null,
    } as never,
    {
      requireCall: async (ctx: { memberScopeUserId?: string }, id: string) => {
        if (
          !placedBy.has(id) ||
          (ctx.memberScopeUserId && placedBy.get(id) !== ctx.memberScopeUserId)
        )
          throw new NotFoundException("AI voice agent call not found");
        return { id, userId: placedBy.get(id) };
      },
    } as never,
  );
  /** The conditions of the real writes, which the database checks for them. */
  const callback = (id: string, ifStillAt?: Date) => {
    const row = callbacks.get(id);
    if (!row) throw new NotFoundException("Callback not found");
    if (
      ifStillAt &&
      (!["scheduled", "due"].includes(row.status) ||
        row.scheduledAt.getTime() !== ifStillAt.getTime())
    )
      throw new ConflictException("This callback changed since.");
    return row;
  };
  const callbackService = {
    findOwnedById: async (id: string) => callback(id),
    cancel: async (
      _owner: unknown,
      id: string,
      { ifStillAt }: { ifStillAt?: Date } = {},
    ) => void (callback(id, ifStillAt).status = "cancelled"),
    reschedule: async (
      _owner: unknown,
      id: string,
      at: Date,
      { ifStillAt }: { ifStillAt?: Date } = {},
    ) => void (callback(id, ifStillAt).scheduledAt = at),
  };
  const contactService = {
    findByPhone: async () => contact,
    deleteNote: async (_ctx: unknown, _contact: string, note: string) =>
      void deletedNotes.push(note),
    deleteUnused: async (_ctx: unknown, id: string, asOf: Date) => {
      if (
        usedContacts.has(id) ||
        asOf.getTime() !== contact.updatedAt.getTime()
      )
        return false;
      deletedContacts.push(id);
      return true;
    },
  };
  const compliance = {
    deleteDNCById: async (_owner: unknown, id: string) => {
      const listed = [...dnc].find(([, entry]) => entry.id === id);
      if (!listed) throw new NotFoundException("DNC entry not found");
      dnc.delete(listed[0]);
    },
  };
  const agentCalls = {
    requireCall: async (_ctx: unknown, id: string) => ({
      id,
      status: "ringing",
    }),
    resolveCallerId: async (
      _ctx: unknown,
      { callerNumberId }: { callerNumberId: string | null },
      fromNumberId?: string,
    ) => {
      const id = fromNumberId ?? callerNumberId;
      return numbers.find((number) => !id || number.id === id)!;
    },
  };
  const cards = new AssistantCardsService(
    {
      findByIdForOwner: async (
        ctx: { organizationId?: string | null },
        id: string,
      ) =>
        id === contact.id && ctx.organizationId === contact.organizationId
          ? contact
          : null,
    } as never,
    { findByIdForOwner: async () => null } as never,
    contactService as never,
    callbackService as never,
    {
      getMeetingById: async (_ctx: unknown, id: string) => ({
        id,
        title: "Demo",
        contactId: contact.id,
        scheduledAt: new Date("2027-01-04T15:00:00.000Z"),
      }),
    } as never,
    {
      getForClient: async (_ctx: unknown, id: string) => ({
        id,
        name: "Q1 outreach",
        status: "paused",
        _count: { leads: 40 },
      }),
    } as never,
    {} as never,
    {
      require: async (_ctx: unknown, id: string) => ({
        id,
        name: "Demo booking",
        type: "appointment_booking",
        voiceLabel: "Sofía",
        ...agent,
      }),
      listTypes: () => [
        {
          type: "appointment_booking",
          variables: [{ key: "first_name", label: "First name" }],
        },
      ],
    } as never,
    agentCalls as never,
  );
  const actions = new AssistantActionsService(
    tools,
    tables.eventRepository as never,
    authority,
    cards,
    new AssistantUndoService(
      callbackService as never,
      contactService as never,
      compliance as never,
    ),
    agentCalls as never,
    {
      findByIdempotencyKey: async (key: string) =>
        agentCallsByKey.get(key) ?? null,
    } as never,
    {
      toResult: (call: { id: string; status: string }) => ({
        call_id: call.id,
        status: call.status,
        outcome: null,
        summary: null,
      }),
    } as never,
  );
  const locks = new AssistantTurnLockService(
    redis as never,
    {
      subscribe: async (_channel: string, handler: (p: unknown) => void) => {
        listeners.add(handler);
        return () => listeners.delete(handler);
      },
      publish: async (_channel: string, payload: unknown) =>
        listeners.forEach((handler) => handler(payload)),
    } as never,
  );
  locks.onModuleInit();
  const contexts = new AssistantContextService(
    cards,
    { findByIdForOwner: async () => null } as never,
    {
      getForClient: async () => {
        throw new Error("not used");
      },
    } as never,
    actions,
  );
  const providers = { get: () => claude } as never;
  const summaries = new AssistantSummaryService(
    providers,
    tables.conversationRepository as never,
    billing,
  );
  const turns = new AssistantTurnService(
    tools,
    providers,
    tables.conversationRepository as never,
    tables.messageRepository as never,
    {
      emit: (channel: string, _event: string, data: AiChatStreamEvent) =>
        void events.push({ channel, event: data }),
    } as never,
    locks,
    billing,
    authority,
    cards,
    actions,
    summaries,
  );
  const finished: Array<Promise<void>> = [];
  const run = turns.run.bind(turns);
  turns.run = (input) => {
    const running = run(input);
    finished.push(running);
    return running;
  };
  const assistant = new AssistantService(
    conversationService,
    tables.conversationRepository as never,
    tables.messageRepository as never,
    turns,
    locks,
    contexts,
    actions,
    billing,
  );

  return {
    assistant,
    actions,
    agent,
    agentCallStarted,
    billing,
    callbacks,
    callbackService,
    claude,
    contact,
    conversationService,
    credits,
    deletedContacts,
    deletedNotes,
    dnc,
    numbers,
    summaries,
    usedContacts,
    events,
    blocked,
    locks,
    placedBy,
    redis,
    roles,
    tables,
    tools,
    turns,
    /** Sends a message and waits until its turn is over. */
    async ask(
      execution: ExecutionContext,
      text: string,
      options: { conversationId?: string; page?: object } = {},
    ) {
      const sent = await assistant.send(execution, {
        text,
        timeZone: "America/Santo_Domingo",
        ...options,
      });
      await Promise.all(finished.splice(0));
      return {
        ...sent,
        thread: await assistant.thread(execution, sent.conversation.id),
      };
    },
    /** Waits for whatever turns are running. */
    settle: () => Promise.all(finished.splice(0)),
    ends: () =>
      events.flatMap(({ event }) =>
        event.type === "completed" ? [event.finishReason] : [],
      ),
  };
}

export type Harness = ReturnType<typeof build>;
