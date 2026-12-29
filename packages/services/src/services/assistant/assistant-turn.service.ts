import {
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
} from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import {
  AiConversationRepository,
  AiMessageRepository,
  type AiConversation,
  type AiMessage,
} from "@ringee/database";
import {
  AiProviderRegistry,
  toOwnershipContext,
  type AiMessageInput,
  type AiRefusal,
  type AiReplay,
  type AiToolDefinition,
  type AiToolResultMessage,
  type AiUsage,
  type ExecutionContext,
  type OwnershipContext,
} from "@ringee/platform";
import type { AiChatStreamEvent } from "../ai-agents/ai-event.types";
import { errorKind } from "../error-kind.util";
import { SSEBridgeService } from "../outbound/sse-bridge.service";
import { AssistantActionsService } from "./assistant-actions.service";
import { AssistantAuthorityService } from "./assistant-authority.service";
import {
  AssistantBillingService,
  type AssistantCharge,
} from "./assistant-billing.service";
import {
  AssistantCardsService,
  type BeforeChange,
} from "./assistant-cards.service";
import { uuidOf } from "./assistant-context.service";
import {
  groupTurns,
  turnMessages,
  userPayload,
  type AssistantPayload,
  type StoredToolCall,
  type StoredTurn,
} from "./assistant-history";
import {
  INTERFACE_TOOLS,
  isAssistantPage,
  OFFER_CALL,
  OPEN_PAGE,
} from "./assistant-interface-tools";
import { needsApproval } from "./assistant-policy";
import { ASSISTANT_SYSTEM_PROMPT } from "./assistant-prompt";
import { trimToolResult } from "./assistant-results";
import { stepFactsOf, stepKindOf, topicOf } from "./assistant-steps";
import { AssistantSummaryService } from "./assistant-summary.service";
import {
  AssistantTurnLockService,
  TURN_INTERRUPTED,
  type HeldTurn,
} from "./assistant-turn-lock.service";
import {
  ASSISTANT_TOOLS,
  type AssistantActionView,
  type AssistantStepFacts,
  type AssistantStepKind,
  type AssistantStepState,
  type AssistantTool,
  type AssistantToolInput,
  type AssistantToolOutcome,
  type AssistantToolsPort,
  type AssistantTurnEnd,
} from "./assistant.types";

/** Replies of the model in one turn: enough for a few rounds of tools. */
const MAX_STEPS = 10;
/** Calls run from one reply; the rest are answered, not run. */
const MAX_CALLS_PER_STEP = 12;
/** Thinking counts towards it, so it leaves room before a short answer. */
const MAX_OUTPUT_TOKENS = 16_000;
const TURN_LIMIT_MS = 3 * 60_000;
/**
 * What a change in progress still gets once its turn is over: longer than the
 * slowest provider behind a tool takes to give up on its own.
 */
const CHANGE_GRACE_MS = 60_000;
/** Rows of history read for a turn; a summary keeps it far below. */
const HISTORY_ROWS = 400;
/** How long a shutdown waits for its turns to be charged and written. */
const SHUTDOWN_WAIT_MS = 8_000;

const TURN_OVER = "The turn ended before this ran.";
const WAITING = {
  status: "waiting_for_approval",
  note: "Nothing has been done yet. The person sees a card with the details and decides there.",
};

interface Turn {
  id: string;
  ctx: OwnershipContext;
  /** Re-read before every round of tools. */
  execution: ExecutionContext;
  conversationId: string;
  held: HeldTurn;
  signal: AbortSignal;
  kinds: AssistantStepKind[];
  /** Changes already made in this turn: asked for twice, made once. */
  changes: Map<string, StepAnswer>;
  /** Figures read in this turn, for the tiles above the answer. */
  figures: Array<Record<string, unknown>>;
  acted: boolean;
}

interface Reply {
  row: AiMessage;
  text: string;
  calls: StoredToolCall[];
  finish: "stop" | "tool_calls" | "length" | "error" | "cancelled";
  usage?: AiUsage;
  refusal?: AiRefusal;
  replay?: AiReplay;
  failed: boolean;
}

interface StepAnswer {
  result: Record<string, unknown>;
  state: AssistantStepState;
  kind: AssistantStepKind;
  facts: AssistantStepFacts;
}

/** What a tool row keeps, for the model and for the person. */
export interface StoredStep {
  kind: AssistantStepKind;
  state: AssistantStepState;
  facts: AssistantStepFacts;
}

/**
 * One turn of the assistant: the model answers, asks for tools, reads what
 * they say, and answers again until it is done or something ends it.
 *
 * Within a turn the history only grows. Claude's thinking comes back with the
 * tool results exactly as it arrived, and is valid only behind the very same
 * instructions, tools and messages (`AiReplay`); earlier turns go without it.
 */
@Injectable()
export class AssistantTurnService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(AssistantTurnService.name);
  private readonly active = new Set<Promise<void>>();

  constructor(
    @Inject(ASSISTANT_TOOLS) private readonly tools: AssistantToolsPort,
    private readonly providers: AiProviderRegistry,
    private readonly conversations: AiConversationRepository,
    private readonly messages: AiMessageRepository,
    private readonly sse: SSEBridgeService,
    private readonly locks: AssistantTurnLockService,
    private readonly billing: AssistantBillingService,
    private readonly authority: AssistantAuthorityService,
    private readonly cards: AssistantCardsService,
    private readonly actions: AssistantActionsService,
    private readonly summaries: AssistantSummaryService,
  ) {}

  /** The channel AI Agents uses too: one stream route serves both chats. */
  channel(conversationId: string): string {
    return `ai:${conversationId}`;
  }

  emit(conversationId: string, event: AiChatStreamEvent): void {
    this.sse.emit(this.channel(conversationId), event.type, event);
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (!this.active.size) return;
    this.locks.interruptAll();
    await Promise.race([
      Promise.allSettled([...this.active]),
      new Promise((resolve) => setTimeout(resolve, SHUTDOWN_WAIT_MS)),
    ]);
  }

  /** Runs the turn that answers `question`, and lets go of the conversation. */
  run(input: {
    execution: ExecutionContext;
    conversation: AiConversation;
    question: AiMessage;
    held: HeldTurn;
  }): Promise<void> {
    const running = this.runToEnd(input)
      // Nobody waits for a turn: what is not caught here ends the process.
      .catch((error: unknown) =>
        this.logger.error(
          `Assistant turn ${input.question.id} broke (${errorKind(error)})`,
        ),
      )
      .finally(() => this.active.delete(running));
    this.active.add(running);
    return running;
  }

  private async runToEnd(input: {
    execution: ExecutionContext;
    conversation: AiConversation;
    question: AiMessage;
    held: HeldTurn;
  }): Promise<void> {
    const { conversation, question, held } = input;
    const turn: Turn = {
      id: question.id,
      ctx: toOwnershipContext(input.execution),
      execution: input.execution,
      conversationId: conversation.id,
      held,
      signal: AbortSignal.any([
        held.signal,
        AbortSignal.timeout(TURN_LIMIT_MS),
      ]),
      kinds: [],
      changes: new Map(),
      figures: [],
      acted: false,
    };

    let end: AssistantTurnEnd = "error";
    let turns: StoredTurn[] = [];
    let messages: AiMessageInput[] = [];
    try {
      turns = groupTurns(
        await this.messages.listSince(
          conversation.id,
          this.summaries.summarizedThrough(conversation),
          HISTORY_ROWS,
        ),
      );
      messages = [
        ...(conversation.summary
          ? [
              {
                role: "user" as const,
                content: `<context>\n${JSON.stringify({
                  earlier_in_this_conversation: conversation.summary,
                }).replace(/</g, "\\u003c")}\n</context>`,
              },
            ]
          : []),
        ...turns.flatMap(turnMessages),
      ];
      end = await this.loop(turn, messages);
    } catch (error) {
      end = turn.signal.aborted ? endOfAbort(turn.signal) : "error";
      if (end === "error")
        this.logger.error(
          `Assistant turn ${turn.id} failed (${errorKind(error)})`,
        );
    }

    try {
      await this.close(turn, question, end);
    } catch (error) {
      this.logger.error(
        `Could not close assistant turn ${turn.id} (${errorKind(error)})`,
      );
    } finally {
      await held.release();
      if (end !== "stop" && end !== "cancelled") {
        this.emit(turn.conversationId, {
          type: "error",
          code: end,
          message: END_MESSAGES[end],
        });
      }
      this.emit(turn.conversationId, {
        type: "completed",
        finishReason: end,
        turnId: turn.id,
      });
    }
    if (end === "stop")
      await this.summaries.compactIfLong(
        turn.ctx,
        conversation,
        turns,
        messages,
      );
  }

  private async close(
    turn: Turn,
    question: AiMessage,
    end: AssistantTurnEnd,
  ): Promise<void> {
    await this.messages.setPayload(question.id, {
      ...userPayload(question),
      end,
    });
    if (turn.kinds.length)
      await this.conversations.patchAgentState(turn.conversationId, {
        topic: topicOf(turn.kinds),
      });
  }

  // ── The loop ────────────────────────────────────────────────────

  private async loop(
    turn: Turn,
    messages: AiMessageInput[],
  ): Promise<AssistantTurnEnd> {
    // The same tools for the whole turn, and in the same order for everybody
    // with the same role: they are part of the prefix Claude caches.
    const offered = this.tools
      .list()
      .filter((tool) => this.authority.may(tool, turn.execution));
    const definitions: AiToolDefinition[] = [
      ...offered.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
      })),
      ...INTERFACE_TOOLS,
    ];

    for (let step = 1; step <= MAX_STEPS; step++) {
      if (await turn.held.stopRequested()) return endOfAbort(turn.signal);
      if (step > 1 && !(await this.billing.hasCredit(turn.ctx)))
        return "insufficient_credit";

      const last = step === MAX_STEPS;
      const reply = await this.ask(turn, messages, definitions, last);
      // Charged before anything else is done with it, whatever it was.
      const charge = await this.settle(turn, reply);
      await this.write(turn, reply, charge);

      if (turn.signal.aborted) return endOfAbort(turn.signal);
      if (reply.failed) return "error";
      if (reply.refusal) return "refusal";
      if (reply.finish === "length") return "length";
      // A call may only run when the reply ended to make it.
      if (reply.finish !== "tool_calls" || !reply.calls.length) {
        await this.showFigures(turn, reply.row.id);
        return reply.text.trim() || turn.acted ? "stop" : "error";
      }
      if (last) return "step_limit";

      messages.push({ role: "assistant", replay: reply.replay! });
      messages.push(
        ...(await this.runCalls(turn, reply.row.id, reply.calls, offered)),
      );
    }
    return "step_limit";
  }

  /** One reply, streamed to the person as it is written. */
  private async ask(
    turn: Turn,
    messages: AiMessageInput[],
    tools: AiToolDefinition[],
    last: boolean,
  ): Promise<Reply> {
    const reply: Reply = {
      // Before Claude is asked: nothing is spent on a reply that could not be
      // written down with what it cost.
      row: await this.messages.create({
        conversationId: turn.conversationId,
        role: "assistant",
        status: "streaming",
        content: "",
        model: apiConfiguration.AI_ASSISTANT_MODEL,
      }),
      text: "",
      calls: [],
      finish: "stop",
      failed: false,
    };
    for await (const event of this.providers.get("anthropic").stream({
      system: ASSISTANT_SYSTEM_PROMPT,
      messages,
      tools,
      // On the last reply it can only answer, with what it already knows.
      toolChoice: last ? "none" : "auto",
      model: apiConfiguration.AI_ASSISTANT_MODEL,
      effort: apiConfiguration.AI_ASSISTANT_EFFORT,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      signal: turn.signal,
    })) {
      switch (event.type) {
        case "text_delta":
          // Shown from its first words: one that only asks for tools has none.
          if (!reply.text)
            this.emit(turn.conversationId, {
              type: "message_started",
              messageId: reply.row.id,
              role: "assistant",
              createdAt: reply.row.createdAt.toISOString(),
            });
          reply.text += event.delta;
          this.emit(turn.conversationId, {
            type: "text_delta",
            messageId: reply.row.id,
            delta: event.delta,
          });
          break;
        case "tool_call_started":
          this.emit(turn.conversationId, {
            type: "tool_started",
            toolCallId: event.id,
            toolName: event.name,
            step: this.kindOf(event.name),
          });
          break;
        case "tool_call_completed":
          reply.calls.push({
            id: event.id,
            name: event.name,
            arguments: event.arguments,
          });
          break;
        case "error":
          reply.failed = true;
          if (!turn.signal.aborted)
            this.logger.error(
              `Claude failed on assistant turn ${turn.id}: ${event.error.slice(0, 200)}`,
            );
          break;
        case "completed":
          reply.finish = event.finishReason;
          reply.usage = event.usage ?? event.interruptedUsage;
          reply.refusal = event.refusal;
          reply.replay = event.replay;
          break;
      }
    }
    return reply;
  }

  private settle(turn: Turn, reply: Reply): Promise<AssistantCharge> {
    return this.billing.charge(turn.ctx, turn.conversationId, reply.usage, {
      source: "ai.assistant.reply",
      refusal: reply.refusal,
    });
  }

  /** Keeps the reply with what it cost, and tells the person both. */
  private async write(
    turn: Turn,
    reply: Reply,
    charge: AssistantCharge,
  ): Promise<void> {
    const ran = !reply.failed && !reply.refusal && !turn.signal.aborted;
    const calls = ran && reply.finish === "tool_calls" ? reply.calls : [];
    const { id } = reply.row;
    // What Claude declined halfway is not an answer.
    const text = reply.refusal ? "" : reply.text;
    if (calls.length)
      await this.messages.setPayload(id, {
        toolCalls: calls,
      } satisfies AssistantPayload as unknown as Record<string, unknown>);
    await this.messages.finalize({
      id,
      content: text,
      status: ran || turn.signal.aborted ? "completed" : "failed",
      model: reply.usage?.model ?? null,
      inputTokens: reply.usage?.inputTokens ?? null,
      outputTokens: reply.usage?.outputTokens ?? null,
      cachedTokens: reply.usage?.cachedInputTokens ?? null,
      cacheWriteTokens: reply.usage?.cacheWriteTokens ?? null,
      costCredits: charge.costCredits,
    });
    this.emit(turn.conversationId, {
      type: "message_completed",
      messageId: id,
      content: text,
    });
    if (reply.usage)
      this.emit(turn.conversationId, {
        type: "usage",
        messageId: id,
        model: reply.usage.model ?? null,
        inputTokens: reply.usage.inputTokens ?? 0,
        outputTokens: reply.usage.outputTokens ?? 0,
        cachedTokens: reply.usage.cachedInputTokens ?? 0,
        cacheWriteTokens: reply.usage.cacheWriteTokens ?? 0,
        costCredits: charge.costCredits,
        conversationTotalCost: charge.conversationTotalCost ?? undefined,
      });
  }

  // ── Tools ───────────────────────────────────────────────────────

  /**
   * Every call of a reply, and one answer for each, all together. Lookups run
   * at the same time; changes one by one, in the order they were asked for. A
   * stop drops the lookups, lets the change in progress finish and leaves the
   * rest undone.
   */
  private async runCalls(
    turn: Turn,
    messageId: string,
    calls: readonly StoredToolCall[],
    offered: readonly AssistantTool[],
  ): Promise<AiToolResultMessage[]> {
    turn.execution = await this.authority.refresh(turn.execution);
    const byName = new Map(offered.map((tool) => [tool.name, tool]));
    const answers = new Map<string, StepAnswer>();

    const answer = async (call: StoredToolCall, index: number) => {
      const skipped = turn.signal.aborted || index >= MAX_CALLS_PER_STEP;
      const given = skipped
        ? this.notRun(
            call.name,
            turn.signal.aborted
              ? TURN_OVER
              : "Too many at once: this did not run. Ask for it again.",
          )
        : await this.runCall(turn, messageId, call, byName);
      answers.set(call.id, given);
      await this.recordStep(turn, call, given);
    };

    let index = 0;
    while (index < calls.length) {
      const batch: Array<Promise<void>> = [];
      while (
        index < calls.length &&
        byName.get(calls[index]!.name)?.readOnly === true
      )
        batch.push(answer(calls[index]!, index++));
      if (batch.length) await Promise.all(batch);
      else {
        // Reaches here even when the broadcast of the stop did not.
        await turn.held.stopRequested();
        await answer(calls[index]!, index++);
      }
    }

    return calls.map((call) => {
      const given = answers.get(call.id)!;
      return {
        role: "tool" as const,
        toolCallId: call.id,
        toolName: call.name,
        content: given.result,
        ...(given.state === "done" ? {} : { isError: true }),
      };
    });
  }

  private async runCall(
    turn: Turn,
    messageId: string,
    call: StoredToolCall,
    offered: ReadonlyMap<string, AssistantTool>,
  ): Promise<StepAnswer> {
    const at = {
      conversationId: turn.conversationId,
      messageId,
      stepId: call.id,
    };
    try {
      if (call.name === OFFER_CALL || call.name === OPEN_PAGE)
        return await this.offer(turn, at, call);

      const tool = offered.get(call.name);
      // Not offered, or no longer allowed: the role may have changed since.
      if (!tool || !this.authority.may(tool, turn.execution))
        return this.failed(call.name, "This person is not allowed to do that.");

      const valid = this.tools.validate(
        tool.name,
        // The flag is the person's to give: whatever the model wrote there is
        // dropped, and here it only lets the rest be checked.
        tool.takesConfirmFlag
          ? { ...call.arguments, confirm: true }
          : call.arguments,
      );
      if (!valid.ok) return this.failed(call.name, valid.error);
      await this.authority.assertOwnCall(turn.execution, tool, valid.input);

      if (needsApproval(tool, valid.input)) {
        const { view, isNew } = await this.actions.requestApproval(
          turn.execution,
          at,
          tool,
          valid.input,
        );
        turn.acted = true;
        if (isNew)
          this.emit(turn.conversationId, {
            type: "confirmation_request",
            confirmationId: view.id,
            action: "assistant",
            summary: tool.title,
            payload: view as unknown as Record<string, unknown>,
          });
        return this.answered(turn, "prepare_approval", WAITING, {
          ...(view.approval?.contact
            ? {
                contactId: view.approval.contact.id,
                name: view.approval.contact.name ?? undefined,
              }
            : {}),
        });
      }

      const change = tool.readOnly
        ? null
        : `${tool.name}:${JSON.stringify(valid.input)}`;
      const earlier = change ? turn.changes.get(change) : undefined;
      if (earlier) return earlier;
      const given = await this.perform(turn, at, tool, valid.input);
      if (change && given.state === "done") turn.changes.set(change, given);
      return given;
    } catch (error) {
      if (error instanceof HttpException)
        return this.failed(call.name, messageOf(error));
      this.logger.error(
        `Assistant step ${call.name} failed (${errorKind(error)})`,
      );
      return this.failed(call.name, "It could not be done right now.");
    }
  }

  private async perform(
    turn: Turn,
    at: { conversationId: string; messageId: string; stepId: string },
    tool: AssistantTool,
    input: AssistantToolInput,
  ): Promise<StepAnswer> {
    const { execution } = turn;
    const before = tool.readOnly
      ? {}
      : await this.cards.before(execution, tool.name, input);
    // A stop may have arrived while that was being read.
    if (turn.signal.aborted) return this.notRun(tool.name, TURN_OVER);

    const work = this.tools.run(execution, tool.name, input);
    const outcome = await unlessOver(
      work,
      turn.signal,
      tool.readOnly ? 0 : CHANGE_GRACE_MS,
    );
    if (!outcome) {
      if (tool.readOnly)
        return this.notRun(tool.name, "The turn ended before this answered.");
      // Nobody waits for it any more. If it does get done, its card is there
      // the next time the conversation is read.
      void work.then(
        async (late) => {
          if (late.ok)
            await this.recordChange(execution, at, tool, input, late, before);
        },
        (error: unknown) =>
          this.logger.error(
            `Assistant step ${tool.name} failed late (${errorKind(error)})`,
          ),
      );
      return this.failed(
        tool.name,
        "It did not finish in time and may have been done. Check before trying it again.",
      );
    }
    const kind = this.kindOf(tool.name);
    if (!outcome.ok)
      return {
        ...this.failed(tool.name, String(outcome.result.error ?? "")),
        result: trimToolResult(tool.name, outcome.result),
      };

    const given = this.answered(
      turn,
      kind,
      trimToolResult(tool.name, outcome.result),
      stepFactsOf(tool.name, outcome.result),
    );
    if (tool.readOnly) {
      const kpis = outcome.result.kpis;
      if (kpis && typeof kpis === "object")
        turn.figures.push(kpis as Record<string, unknown>);
      return given;
    }

    turn.acted = true;
    const card = await this.recordChange(
      execution,
      at,
      tool,
      input,
      outcome,
      before,
    );
    if (card) await this.show(turn, card);
    return given;
  }

  /** The card of a change. The change is made whatever happens to its card. */
  private async recordChange(
    execution: ExecutionContext,
    at: { conversationId: string; messageId: string; stepId: string },
    tool: AssistantTool,
    input: AssistantToolInput,
    { result }: AssistantToolOutcome,
    before: BeforeChange,
  ): Promise<AssistantActionView | null> {
    try {
      return await this.actions.recordDone(
        at,
        tool.name,
        await this.cards.done(execution, tool, input, result, before),
      );
    } catch (error) {
      this.logger.error(
        `Could not show the card of ${tool.name} (${errorKind(error)})`,
      );
      return null;
    }
  }

  /** The two things it can only put in front of the person. */
  private async offer(
    turn: Turn,
    at: { conversationId: string; messageId: string; stepId: string },
    call: StoredToolCall,
  ): Promise<StepAnswer> {
    if (call.name === OPEN_PAGE) {
      const { page } = call.arguments;
      if (!isAssistantPage(page))
        return this.failed(call.name, "There is no such page.");
      await this.show(
        turn,
        await this.actions.recordDone(at, call.name, {
          card: { type: "page_offer", page },
          undo: null,
        }),
      );
      return this.answered(turn, "offer", { shown: true }, {});
    }
    const { contactId, phoneNumber } = call.arguments;
    if (contactId !== undefined && !uuidOf(contactId))
      return this.failed(call.name, "contactId must come from a tool result.");
    const card = await this.cards.callOffer(turn.execution, {
      contactId,
      phoneNumber,
    });
    await this.show(
      turn,
      await this.actions.recordDone(at, call.name, { card, undo: null }),
    );
    return this.answered(
      turn,
      "offer",
      {
        shown: true,
        note: "The person sees a button and dials if they press it.",
      },
      {},
    );
  }

  /** The figures above an answer about one period; two of them would mislead. */
  private async showFigures(turn: Turn, messageId: string): Promise<void> {
    const [figures, ...more] = turn.figures;
    if (!figures || more.length) return;
    const number = (key: string) =>
      typeof figures[key] === "number" ? (figures[key] as number) : 0;
    await this.show(
      turn,
      await this.actions.recordDone(
        {
          conversationId: turn.conversationId,
          messageId,
          stepId: `figures:${messageId}`,
        },
        "figures",
        {
          card: {
            type: "numbers",
            calls: number("totalCalls"),
            conversations: number("answeredCalls"),
            meetings: number("meetingsBooked"),
            answerRate: number("answerRate"),
          },
          undo: null,
        },
      ),
    );
  }

  private async show(turn: Turn, view: AssistantActionView): Promise<void> {
    turn.acted = true;
    this.emit(turn.conversationId, {
      type: "tool_event",
      toolEventId: view.id,
      kind: "assistant_action",
      payload: view as unknown as Record<string, unknown>,
    });
  }

  private async recordStep(
    turn: Turn,
    call: StoredToolCall,
    given: StepAnswer,
  ): Promise<void> {
    const { kind, state, facts } = given;
    await this.messages.create({
      conversationId: turn.conversationId,
      role: "tool",
      toolName: call.name,
      toolPayload: {
        toolCallId: call.id,
        result: given.result,
        ...(state === "done" ? {} : { isError: true }),
        step: { kind, state, facts } satisfies StoredStep,
      },
    });
    this.emit(turn.conversationId, {
      type: "tool_completed",
      toolCallId: call.id,
      toolName: call.name,
      ok: state === "done",
      step: kind,
      state,
      facts,
    });
  }

  /** What a call looks like to a person, before and after it runs. */
  kindOf(name: string): AssistantStepKind {
    if (name === OFFER_CALL || name === OPEN_PAGE) return "offer";
    const tool = this.tools.list().find((item) => item.name === name);
    return tool && needsApproval(tool, {})
      ? "prepare_approval"
      : stepKindOf(name, tool);
  }

  private answered(
    turn: Turn,
    kind: AssistantStepKind,
    result: Record<string, unknown>,
    facts: AssistantStepFacts,
  ): StepAnswer {
    turn.kinds.push(kind);
    return { result, state: "done", kind, facts };
  }

  private failed(name: string, error: string): StepAnswer {
    return {
      result: { error: error || "It could not be done." },
      state: "failed",
      kind: this.kindOf(name),
      facts: {},
    };
  }

  private notRun(name: string, error: string): StepAnswer {
    return { ...this.failed(name, error), state: "skipped" };
  }
}

/** Fallback texts; the interface says each of these in its own words. */
const END_MESSAGES: Record<
  Exclude<AssistantTurnEnd, "stop" | "cancelled">,
  string
> = {
  refusal: "I can't help with that.",
  length: "The answer was too long and was cut short.",
  step_limit: "This took too many steps, so I stopped.",
  insufficient_credit: "You ran out of credit, so I stopped.",
  timeout: "This took too long, so I stopped.",
  interrupted: "I was interrupted before finishing.",
  error: "Something went wrong and I stopped.",
};

/**
 * What `work` gives, or null when the turn is over and `graceMs` more have
 * gone by: a tool that hangs must not keep the conversation for good.
 */
async function unlessOver<T>(
  work: Promise<T>,
  signal: AbortSignal,
  graceMs: number,
): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  let onOver = () => {};
  const over = new Promise<null>((resolve) => {
    onOver = () => {
      timer = setTimeout(resolve, graceMs, null);
    };
    if (signal.aborted) onOver();
    else signal.addEventListener("abort", onOver, { once: true });
  });
  try {
    return await Promise.race([work, over]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onOver);
  }
}

function endOfAbort(signal: AbortSignal): AssistantTurnEnd {
  const reason: unknown = signal.reason;
  if (reason === TURN_INTERRUPTED) return "interrupted";
  return (reason as { name?: unknown } | undefined)?.name === "TimeoutError"
    ? "timeout"
    : "cancelled";
}

function messageOf(error: HttpException): string {
  if (error instanceof ForbiddenException && !error.message)
    return "This person is not allowed to do that.";
  const response = error.getResponse();
  const message =
    typeof response === "object"
      ? (response as { message?: unknown }).message
      : response;
  return Array.isArray(message) ? message.join("; ") : String(message);
}
