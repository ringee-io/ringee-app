import { isDeepStrictEqual } from "node:util";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  AiToolEventKind,
  AiToolEventRepository,
  AiVoiceAgentCallRepository,
  type AiToolEvent,
  type AiVoiceAgentCall,
} from "@ringee/database";
import type { ExecutionContext } from "@ringee/platform";
import { errorKind } from "../error-kind.util";
import {
  clientIdempotencyKey,
  failedBeforePlacement,
  personalClientScope,
  VoiceAgentCallService,
  VoiceAgentResultService,
} from "../voice-agents";
import { AssistantAuthorityService } from "./assistant-authority.service";
import {
  AssistantCardsService,
  type DoneAction,
} from "./assistant-cards.service";
import { withoutConfirm } from "./assistant-policy";
import { trimToolResult } from "./assistant-results";
import {
  AssistantUndoService,
  type StoredUndo,
} from "./assistant-undo.service";
import {
  ASSISTANT_TOOLS,
  LIVE_AGENT_CALL_STATUSES,
  type AssistantActionView,
  type AssistantAgentCallView,
  type AssistantApprovalCard,
  type AssistantDoneCard,
  type AssistantTool,
  type AssistantToolInput,
  type AssistantToolOutcome,
  type AssistantToolsPort,
} from "./assistant.types";

/** How long an approval waits. What it would do was checked when it was asked. */
export const APPROVAL_TTL_MS = 30 * 60_000;
/** How long something done can be taken back from its card. */
export const UNDO_TTL_MS = 60 * 60_000;
/** An approval or an undo still "running" after this never reported back. */
const RUNNING_LIMIT_MS = 2 * 60_000;

const DONE = AiToolEventKind.tool_result;
const APPROVAL = AiToolEventKind.confirmation_request;

interface StoredDone {
  stepId: string;
  tool: string;
  card: AssistantDoneCard;
  undo: StoredUndo | null;
}

interface StoredApproval {
  stepId: string;
  tool: string;
  /** Validated when it was asked for: exactly this runs, nothing else. */
  input: AssistantToolInput;
  approval: AssistantApprovalCard;
}

interface ApprovalResolution {
  accepted: boolean;
  state: "running" | "done" | "failed" | "declined" | "expired";
  result?: Record<string, unknown>;
  error?: string;
  errorCode?: string;
  agentCallId?: string;
}

interface UndoResolution {
  state: "running" | "undone";
}

const AGENT_CALL_TOOL = "start_ai_voice_agent_call";
/**
 * Only the server names an attempt: a key written by the model could make an
 * approval replay an earlier call instead of placing the one on the card.
 */
const SERVER_OWNED_INPUT = "idempotencyKey";
/** One key per approval: even a retry below us cannot dial twice. */
const agentCallKey = (actionId: string) => `assistant:${actionId}`;

/**
 * The cards of a conversation: what was done, what waits for the person, and
 * what they decide. The server holds every approval — the model can ask for
 * one, never give it — and runs it once, however many clicks arrive.
 */
@Injectable()
export class AssistantActionsService {
  private readonly logger = new Logger(AssistantActionsService.name);

  constructor(
    @Inject(ASSISTANT_TOOLS) private readonly tools: AssistantToolsPort,
    private readonly events: AiToolEventRepository,
    private readonly authority: AssistantAuthorityService,
    private readonly cards: AssistantCardsService,
    private readonly undos: AssistantUndoService,
    private readonly agentCalls: VoiceAgentCallService,
    private readonly agentCallRows: AiVoiceAgentCallRepository,
    private readonly agentResults: VoiceAgentResultService,
  ) {}

  // ── Writing them down ───────────────────────────────────────────

  async recordDone(
    at: { conversationId: string; messageId: string; stepId: string },
    tool: string,
    action: DoneAction,
  ): Promise<AssistantActionView> {
    const event = await this.events.create({
      conversationId: at.conversationId,
      messageId: at.messageId,
      kind: DONE,
      payload: {
        stepId: at.stepId,
        tool,
        card: action.card,
        undo: action.undo,
      } satisfies StoredDone as unknown as Record<string, unknown>,
    });
    return this.viewOf(event);
  }

  /**
   * Puts an action in front of the person instead of running it. Asked for
   * twice while the first still waits, it stays one card.
   */
  async requestApproval(
    execution: ExecutionContext,
    at: { conversationId: string; messageId: string; stepId: string },
    tool: AssistantTool,
    input: AssistantToolInput,
  ): Promise<{ view: AssistantActionView; isNew: boolean }> {
    const { [SERVER_OWNED_INPUT]: _key, ...asked } = withoutConfirm(input);
    const request = await this.cards.approval(execution, tool, asked);
    const waiting = (
      await this.events.listPendingConfirmations(at.conversationId)
    ).find((event) => {
      const stored = event.payload as unknown as StoredApproval;
      return (
        stored.tool === tool.name &&
        !isPast(event, APPROVAL_TTL_MS) &&
        isSameInput(stored.input, request.input)
      );
    });
    if (waiting) return { view: this.viewOf(waiting), isNew: false };

    const event = await this.events.create({
      conversationId: at.conversationId,
      messageId: at.messageId,
      kind: APPROVAL,
      payload: {
        stepId: at.stepId,
        tool: tool.name,
        input: request.input,
        approval: request.card,
      } satisfies StoredApproval as unknown as Record<string, unknown>,
    });
    return { view: this.viewOf(event), isNew: true };
  }

  // ── The person decides ──────────────────────────────────────────

  /**
   * Runs or drops what a card asked. `conversationId` was already checked to
   * be this person's. The first decision counts: a second click, another tab
   * or a late answer gets the outcome of the first.
   */
  async decide(
    execution: ExecutionContext,
    conversationId: string,
    actionId: string,
    accepted: boolean,
  ): Promise<AssistantActionView> {
    const event = await this.require(conversationId, actionId, APPROVAL);
    if (event.resolved) return this.withAgentCall(execution, event);
    const stored = event.payload as unknown as StoredApproval;

    if (!accepted) {
      await this.claim(event, { accepted: false, state: "declined" });
      return this.viewOf(await this.reload(actionId));
    }

    const tool = this.toolNamed(stored.tool);
    const current = await this.authority.refresh(execution);
    if (!this.authority.may(tool, current))
      throw new ForbiddenException(
        "Only an administrator can approve this now.",
      );

    const claimed = await this.claim(
      event,
      { accepted: true, state: "running" },
      new Date(Date.now() - APPROVAL_TTL_MS),
    );
    if (!claimed) {
      const latest = await this.reload(actionId);
      if (!latest.resolved)
        await this.claim(latest, { accepted: false, state: "expired" });
      return this.withAgentCall(current, await this.reload(actionId));
    }

    const outcome = await this.run(current, tool, {
      ...stored.input,
      ...(tool.takesConfirmFlag ? { confirm: true } : {}),
      ...(tool.name === AGENT_CALL_TOOL
        ? { [SERVER_OWNED_INPUT]: agentCallKey(actionId) }
        : {}),
    });
    const placed =
      !outcome.ok && tool.name === AGENT_CALL_TOOL
        ? await this.placedCall(current, actionId)
        : null;
    const settled = await this.settle(
      actionId,
      placed ? callPlaced(placed) : resolutionOf(tool, outcome),
    );
    const view = await this.withAgentCall(current, settled);
    // The link carries its token: shown to whoever approved it, stored nowhere.
    return outcome.ok && typeof outcome.result.joinUrl === "string"
      ? { ...view, joinUrl: outcome.result.joinUrl }
      : view;
  }

  /** Takes back something done, once, with the operation that undoes it. */
  async undo(
    execution: ExecutionContext,
    conversationId: string,
    actionId: string,
  ): Promise<AssistantActionView> {
    const event = await this.require(conversationId, actionId, DONE);
    const stored = event.payload as unknown as StoredDone;
    if (!stored.undo)
      throw new BadRequestException("This cannot be undone from here.");
    // One that was cut short is tried again. Its write tells whether there is
    // still something to take back, so two of them do no harm.
    const again = isAbandoned(event);
    if (event.resolved && !again) return this.viewOf(event);

    const current = await this.authority.refresh(execution);
    const since = new Date(Date.now() - UNDO_TTL_MS);
    const claimed = again
      ? event.createdAt > since
      : await this.claim(event, { state: "running" }, since);
    if (!claimed) {
      const latest = await this.reload(actionId);
      if (latest.resolved && !again) return this.viewOf(latest);
      throw new ConflictException("It is too late to undo this from here.");
    }

    try {
      await this.undos.run(current, stored.undo);
    } catch (error) {
      // Nothing was taken back: leave the button where it was.
      if (!again) await this.events.reopen(actionId);
      throw error;
    }
    return this.viewOf(await this.settle(actionId, { state: "undone" }));
  }

  // ── Reading them back ───────────────────────────────────────────

  /** One card as it stands now, with what its AI call is doing. */
  async view(
    execution: ExecutionContext,
    conversationId: string,
    actionId: string,
  ): Promise<AssistantActionView> {
    const event = await this.events.findById(actionId);
    if (!event || event.conversationId !== conversationId)
      throw new NotFoundException("Action not found");
    return this.withAgentCall(execution, event);
  }

  async list(
    execution: ExecutionContext,
    conversationId: string,
    limit: number,
  ): Promise<Array<AssistantActionView & { messageId: string | null }>> {
    const events = await this.events.recentForConversation(
      conversationId,
      limit,
    );
    return Promise.all(
      events.map(async (event) => ({
        ...(await this.withAgentCall(execution, event)),
        messageId: event.messageId,
      })),
    );
  }

  /** What the person decided or took back after `since`, for the next message. */
  async updatesSince(
    execution: ExecutionContext,
    conversationId: string,
    since: Date | null,
  ): Promise<Array<Record<string, unknown>>> {
    if (!since) return [];
    const events = await Promise.all(
      (await this.events.recentForConversation(conversationId, 40)).map(
        (event) => this.recovered(execution, event),
      ),
    );
    return events.flatMap((event): Array<Record<string, unknown>> => {
      if (!event.resolvedAt || event.resolvedAt <= since) return [];
      const action = (event.payload as { tool?: string }).tool;
      if (event.kind === DONE)
        return isUndone(event) ? [{ action, undone: true }] : [];
      if (isAbandoned(event))
        return [
          {
            action,
            approval: "unknown",
            note: "It never reported back and may have been done. Check before asking for it again.",
          },
        ];
      const { state, result, error } = (event.resolutionData ??
        {}) as unknown as ApprovalResolution;
      return [
        {
          action,
          approval: state,
          ...(state === "done" ? { result } : {}),
          ...(error ? { error } : {}),
        },
      ];
    });
  }

  // ── Helpers ─────────────────────────────────────────────────────

  private async run(
    execution: ExecutionContext,
    tool: AssistantTool,
    input: AssistantToolInput,
  ): Promise<AssistantToolOutcome> {
    try {
      return await this.tools.run(execution, tool.name, input);
    } catch (error) {
      this.logger.error(`Approved ${tool.name} failed (${errorKind(error)})`);
      return { ok: false, result: { error: "It could not be done." } };
    }
  }

  private claim(
    event: Pick<AiToolEvent, "id" | "conversationId" | "kind">,
    resolution: ApprovalResolution | UndoResolution,
    createdAfter?: Date,
  ): Promise<boolean> {
    return this.events.claim(
      {
        id: event.id,
        conversationId: event.conversationId,
        kind: event.kind,
        createdAfter,
      },
      resolution as unknown as Record<string, unknown>,
    );
  }

  private settle(
    actionId: string,
    resolution: ApprovalResolution | UndoResolution,
  ): Promise<AiToolEvent> {
    return this.events.setResolution(
      actionId,
      resolution as unknown as Record<string, unknown>,
    );
  }

  private async require(
    conversationId: string,
    actionId: string,
    kind: AiToolEventKind,
  ): Promise<AiToolEvent> {
    const event = await this.events.findById(actionId);
    if (
      !event ||
      event.conversationId !== conversationId ||
      event.kind !== kind
    )
      throw new NotFoundException("Action not found");
    return event;
  }

  private async reload(id: string): Promise<AiToolEvent> {
    const event = await this.events.findById(id);
    if (!event) throw new NotFoundException("Action not found");
    return event;
  }

  private toolNamed(name: string): AssistantTool {
    const tool = this.tools.list().find((item) => item.name === name);
    if (!tool) throw new NotFoundException("This action no longer exists");
    return tool;
  }

  /**
   * The call this approval placed, whatever was heard of it since: it carries
   * the approval's key. A start that is refused may still have a phone ringing
   * (the provider did not answer in time, AGENT-019), and one that was cut
   * short may too. Told as a failure, the person would ask for a second call.
   */
  private async placedCall(
    execution: ExecutionContext,
    actionId: string,
  ): Promise<AiVoiceAgentCall | null> {
    const call = await this.agentCallRows.findByIdempotencyKey(
      clientIdempotencyKey(
        personalClientScope(execution),
        agentCallKey(actionId),
      ),
    );
    return call && !failedBeforePlacement(call) ? call : null;
  }

  /** An approved call that nobody got to write down, found by its key. */
  private async recovered(
    execution: ExecutionContext,
    event: AiToolEvent,
  ): Promise<AiToolEvent> {
    const { tool } = event.payload as unknown as StoredApproval;
    if (tool !== AGENT_CALL_TOOL || !isAbandoned(event)) return event;
    const call = await this.placedCall(execution, event.id);
    return call ? this.settle(event.id, callPlaced(call)) : event;
  }

  private async withAgentCall(
    execution: ExecutionContext,
    stored: AiToolEvent,
  ): Promise<AssistantActionView> {
    const event = await this.recovered(execution, stored);
    const view = this.viewOf(event);
    const agentCallId = (
      event.resolutionData as { agentCallId?: unknown } | null
    )?.agentCallId;
    if (typeof agentCallId !== "string") return view;
    const agentCall = await this.agentCallOf(execution, agentCallId);
    return agentCall ? { ...view, agentCall } : view;
  }

  private async agentCallOf(
    execution: ExecutionContext,
    callId: string,
  ): Promise<AssistantAgentCallView | null> {
    try {
      const result = this.agentResults.toResult(
        await this.agentCalls.requireCall(execution, callId),
      );
      return {
        callId,
        status: result.status,
        live: LIVE_AGENT_CALL_STATUSES.includes(result.status),
        outcome: result.outcome,
        summary: result.summary,
      };
    } catch (error) {
      if (error instanceof HttpException) return null;
      throw error;
    }
  }

  private viewOf(event: AiToolEvent): AssistantActionView {
    const common = {
      id: event.id,
      createdAt: event.createdAt.toISOString(),
      error: null,
      errorCode: null,
    };
    if (event.kind === APPROVAL) {
      const stored = event.payload as unknown as StoredApproval;
      const resolution =
        event.resolutionData as unknown as ApprovalResolution | null;
      const abandoned = isAbandoned(event);
      return {
        ...common,
        stepId: stored.stepId ?? null,
        card: null,
        approval: stored.approval,
        state: abandoned
          ? "failed"
          : (resolution?.state ??
            (isPast(event, APPROVAL_TTL_MS) ? "expired" : "pending")),
        canUndo: false,
        expiresAt: new Date(
          event.createdAt.getTime() + APPROVAL_TTL_MS,
        ).toISOString(),
        error: resolution?.error ?? null,
        errorCode: abandoned ? "interrupted" : (resolution?.errorCode ?? null),
      };
    }
    const stored = event.payload as unknown as StoredDone;
    return {
      ...common,
      stepId: stored.stepId ?? null,
      card: stored.card,
      approval: null,
      state: isUndone(event) ? "undone" : "done",
      canUndo:
        !!stored.undo &&
        (!event.resolved || isAbandoned(event)) &&
        !isPast(event, UNDO_TTL_MS),
      expiresAt: null,
    };
  }
}

function isPast(event: Pick<AiToolEvent, "createdAt">, ttlMs: number): boolean {
  return Date.now() - event.createdAt.getTime() > ttlMs;
}

const stateOf = ({ resolutionData }: Pick<AiToolEvent, "resolutionData">) =>
  (resolutionData as { state?: unknown } | null)?.state;

/** Begun, an approval or an undo, and nothing was heard of it since. */
function isAbandoned(
  event: Pick<AiToolEvent, "resolutionData" | "resolvedAt">,
): boolean {
  return (
    stateOf(event) === "running" &&
    !!event.resolvedAt &&
    Date.now() - event.resolvedAt.getTime() > RUNNING_LIMIT_MS
  );
}

const isUndone = (event: Pick<AiToolEvent, "resolutionData">): boolean =>
  stateOf(event) === "undone";

/** What an approved operation answered. */
function resolutionOf(
  tool: AssistantTool,
  { ok, result }: AssistantToolOutcome,
): ApprovalResolution {
  if (!ok)
    return {
      accepted: true,
      state: "failed",
      error: String(result.error ?? "It could not be done."),
      ...(typeof result.code === "string" ? { errorCode: result.code } : {}),
    };
  return {
    accepted: true,
    state: "done",
    result: trimToolResult(tool.name, result),
    ...(tool.name === AGENT_CALL_TOOL && typeof result.callId === "string"
      ? { agentCallId: result.callId }
      : {}),
  };
}

/** A call known by its own row, whatever its start answered. */
const callPlaced = (call: AiVoiceAgentCall): ApprovalResolution => ({
  accepted: true,
  state: "done",
  result: { callId: call.id, status: call.status },
  agentCallId: call.id,
});

/** Whatever the order of their keys, which the database does not keep. */
function isSameInput(
  stored: AssistantToolInput,
  input: AssistantToolInput,
): boolean {
  return isDeepStrictEqual(stored, JSON.parse(JSON.stringify(input)));
}
