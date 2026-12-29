import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import {
  AiAgentType,
  AiConversationRepository,
  AiMessageRepository,
  type AiConversation,
} from "@ringee/database";
import { toOwnershipContext, type ExecutionContext } from "@ringee/platform";
import { AiConversationService } from "../ai-agents/ai-conversation.service";
import { AssistantActionsService } from "./assistant-actions.service";
import { AssistantBillingService } from "./assistant-billing.service";
import { AssistantContextService } from "./assistant-context.service";
import type { UserPayload } from "./assistant-history";
import { AssistantTurnLockService } from "./assistant-turn-lock.service";
import { AssistantTurnService } from "./assistant-turn.service";
import { conversationView, turnViews } from "./assistant-view";
import type {
  AssistantAccessView,
  AssistantActionView,
  AssistantConversationView,
  AssistantPageHint,
  AssistantThreadView,
  AssistantTurnView,
} from "./assistant.types";

export const MAX_QUESTION_LENGTH = 4_000;
const TITLE_LENGTH = 80;
const THREAD_MESSAGES = 300;
const THREAD_ACTIONS = 100;
const LISTED_CONVERSATIONS = 30;

/**
 * The floating assistant, as the dashboard uses it. A conversation belongs to
 * the person who started it, inside the workspace it was started in: every
 * method looks it up that way first, so nobody else — an administrator
 * included — can read it, write to it or decide its approvals (WRK-008).
 */
@Injectable()
export class AssistantService {
  constructor(
    private readonly conversations: AiConversationService,
    private readonly conversationRows: AiConversationRepository,
    private readonly messages: AiMessageRepository,
    private readonly turns: AssistantTurnService,
    private readonly locks: AssistantTurnLockService,
    private readonly contexts: AssistantContextService,
    private readonly actions: AssistantActionsService,
    private readonly billing: AssistantBillingService,
  ) {}

  // ── Whether it can be used ──────────────────────────────────────

  /** Never offered on a model that cannot be charged (BILL-024). */
  isAvailable(): boolean {
    return (
      apiConfiguration.AI_ASSISTANT_ENABLED &&
      !!apiConfiguration.ANTHROPIC_API_KEY &&
      this.billing.canCharge(apiConfiguration.AI_ASSISTANT_MODEL)
    );
  }

  async access(execution: ExecutionContext): Promise<AssistantAccessView> {
    const available = this.isAvailable();
    return {
      available,
      outOfCredit:
        available &&
        !(await this.billing.hasCredit(toOwnershipContext(execution))),
      canAddCredit: execution.authority !== "member",
    };
  }

  // ── Talking to it ───────────────────────────────────────────────

  /**
   * Takes a message and starts the turn that answers it. The answer arrives
   * over the conversation's stream; this returns once the turn is running.
   */
  async send(
    execution: ExecutionContext,
    input: {
      conversationId?: string | null;
      text: string;
      timeZone?: unknown;
      page?: AssistantPageHint | null;
    },
  ): Promise<{
    conversation: AssistantConversationView;
    turn: AssistantTurnView;
  }> {
    const text = input.text?.trim();
    if (!text) throw new BadRequestException("Write a message first.");
    if (text.length > MAX_QUESTION_LENGTH)
      throw new BadRequestException(
        `A message can have at most ${MAX_QUESTION_LENGTH} characters.`,
      );
    if (!this.isAvailable())
      throw new ServiceUnavailableException({
        code: "ASSISTANT_UNAVAILABLE",
        message: "The assistant is not available right now.",
      });
    const ctx = toOwnershipContext(execution);
    if (!(await this.billing.hasCredit(ctx)))
      throw new HttpException(
        {
          code: "INSUFFICIENT_CREDIT",
          message: "This workspace is out of credit.",
        },
        HttpStatus.PAYMENT_REQUIRED,
      );

    const conversation = input.conversationId
      ? await this.owned(execution, input.conversationId)
      : await this.conversations.create(ctx, {
          agent: AiAgentType.assistant,
          title: titleOf(text),
        });
    const held = await this.locks.acquire(conversation.id, randomUUID());
    if (!held)
      throw new ConflictException({
        code: "TURN_IN_PROGRESS",
        message: "The assistant is still working on your last message.",
      });

    try {
      // Before the context is read: what is decided from here on is told with
      // the next message, so nothing falls between the two.
      const askedAt = new Date();
      const context = await this.contexts.render(execution, {
        conversationId: conversation.id,
        lastTurnAt: conversation.lastMessageAt,
        timeZone: input.timeZone,
        page: input.page,
      });
      const question = await this.messages.create({
        conversationId: conversation.id,
        userId: ctx.userId,
        role: "user",
        content: text,
        toolPayload: { context } satisfies UserPayload,
      });
      const latest = await this.conversationRows.touchLastMessageAt(
        conversation.id,
        askedAt,
      );
      const createdAt = question.createdAt.toISOString();
      this.turns.emit(conversation.id, {
        type: "turn_started",
        turnId: question.id,
        text,
        createdAt,
      });
      void this.turns.run({
        execution,
        conversation: latest,
        question,
        held,
      });
      return {
        conversation: conversationView(latest),
        turn: {
          id: question.id,
          text,
          createdAt,
          end: null,
          steps: [],
          replies: [],
          actions: [],
        },
      };
    } catch (error) {
      await held.release();
      throw error;
    }
  }

  /** Stops the turn; what it already did stays done and stays on screen. */
  async stop(
    execution: ExecutionContext,
    conversationId: string,
  ): Promise<{ stopped: boolean }> {
    await this.owned(execution, conversationId);
    return { stopped: await this.locks.stop(conversationId) };
  }

  // ── Reading it back ─────────────────────────────────────────────

  async list(
    execution: ExecutionContext,
  ): Promise<AssistantConversationView[]> {
    const ctx = toOwnershipContext(execution);
    const conversations = await this.conversationRows.listForOwner({
      userId: ctx.userId,
      organizationId: ctx.organizationId ?? null,
      agent: AiAgentType.assistant,
      limit: LISTED_CONVERSATIONS,
    });
    // One whose first message never got written has nothing to go back to.
    return conversations
      .filter((conversation) => conversation.lastMessageAt)
      .map(conversationView);
  }

  async thread(
    execution: ExecutionContext,
    conversationId: string,
  ): Promise<AssistantThreadView> {
    const conversation = await this.owned(execution, conversationId);
    // Whether it works is read first: a turn that ends in between has its
    // ending stored by then, and is shown finished, never as cut short.
    const held = await this.locks.isWorking(conversationId);
    const [messages, actions] = await Promise.all([
      this.messages.listSince(conversationId, null, THREAD_MESSAGES),
      this.actions.list(execution, conversationId, THREAD_ACTIONS),
    ]);
    const turns = turnViews({
      messages,
      actions,
      working: held,
      kindOf: (tool) => this.turns.kindOf(tool),
    });
    return {
      conversation: conversationView(conversation),
      turns,
      working: turns.at(-1)?.end === null,
    };
  }

  async rename(
    execution: ExecutionContext,
    conversationId: string,
    title: string,
  ): Promise<AssistantConversationView> {
    if (!title?.trim()) throw new BadRequestException("Write a title first.");
    await this.owned(execution, conversationId);
    return conversationView(
      await this.conversations.rename(
        toOwnershipContext(execution),
        conversationId,
        title.trim(),
      ),
    );
  }

  async archive(
    execution: ExecutionContext,
    conversationId: string,
  ): Promise<void> {
    await this.owned(execution, conversationId);
    await this.conversations.archive(
      toOwnershipContext(execution),
      conversationId,
    );
  }

  // ── Deciding ────────────────────────────────────────────────────

  async decide(
    execution: ExecutionContext,
    conversationId: string,
    actionId: string,
    accepted: boolean,
  ): Promise<AssistantActionView> {
    await this.owned(execution, conversationId);
    const view = await this.actions.decide(
      execution,
      conversationId,
      actionId,
      accepted,
    );
    // The person's other tabs learn the outcome, but never the session link.
    const { joinUrl: _joinUrl, ...shared } = view;
    this.turns.emit(conversationId, {
      type: "confirmation_resolved",
      confirmationId: actionId,
      accepted: view.state !== "declined" && view.state !== "expired",
      result: shared as unknown as Record<string, unknown>,
    });
    return view;
  }

  async undo(
    execution: ExecutionContext,
    conversationId: string,
    actionId: string,
  ): Promise<AssistantActionView> {
    await this.owned(execution, conversationId);
    const view = await this.actions.undo(execution, conversationId, actionId);
    this.turns.emit(conversationId, {
      type: "tool_event",
      toolEventId: actionId,
      kind: "assistant_action",
      payload: view as unknown as Record<string, unknown>,
    });
    return view;
  }

  async action(
    execution: ExecutionContext,
    conversationId: string,
    actionId: string,
  ): Promise<AssistantActionView> {
    await this.owned(execution, conversationId);
    return this.actions.view(execution, conversationId, actionId);
  }

  private async owned(
    execution: ExecutionContext,
    conversationId: string,
  ): Promise<AiConversation> {
    const conversation = await this.conversations.getByIdScoped(
      toOwnershipContext(execution),
      conversationId,
    );
    if (conversation.agent !== AiAgentType.assistant || conversation.archivedAt)
      throw new NotFoundException("Conversation not found");
    return conversation;
  }
}

function titleOf(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > TITLE_LENGTH
    ? `${line.slice(0, TITLE_LENGTH - 1)}…`
    : line;
}
