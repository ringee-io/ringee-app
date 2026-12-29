import { Injectable, Logger } from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import {
  AiConversationRepository,
  type AiConversation,
} from "@ringee/database";
import {
  AiProviderRegistry,
  type AiMessageInput,
  type AiStreamEvent,
  type OwnershipContext,
} from "@ringee/platform";
import { errorKind } from "../error-kind.util";
import { AssistantBillingService } from "./assistant-billing.service";
import {
  estimateTokens,
  transcriptOf,
  type StoredTurn,
} from "./assistant-history";
import { ASSISTANT_SUMMARY_PROMPT } from "./assistant-prompt";

/**
 * Past this much history a conversation is compacted. Far below the 100,000
 * tokens where Haiku 5.5 costs five times more.
 */
const COMPACT_ABOVE_TOKENS = 24_000;
/** The latest turns stay word for word. */
const KEEP_TURNS = 4;
/** Room for the thinking before a summary of a couple of hundred words. */
const SUMMARY_MAX_TOKENS = 4_000;
const SUMMARY_TIMEOUT_MS = 60_000;

@Injectable()
export class AssistantSummaryService {
  private readonly logger = new Logger(AssistantSummaryService.name);

  constructor(
    private readonly providers: AiProviderRegistry,
    private readonly conversations: AiConversationRepository,
    private readonly billing: AssistantBillingService,
  ) {}

  /** Where the stored summary ends; only what came after is sent again. */
  summarizedThrough(conversation: AiConversation): Date | null {
    const at = boundaryOf(conversation);
    return conversation.summary && at ? new Date(at) : null;
  }

  /**
   * Folds the older turns of a long conversation into its summary. Another
   * reply of the model, so the person pays for it like the rest (BILL-024).
   */
  async compactIfLong(
    ctx: OwnershipContext,
    conversation: AiConversation,
    turns: readonly StoredTurn[],
    messages: readonly AiMessageInput[],
  ): Promise<void> {
    const older = turns.slice(0, -KEEP_TURNS);
    if (!older.length || estimateTokens(messages) < COMPACT_ABOVE_TOKENS)
      return;
    try {
      // The conversation is free again by now: a later turn may have written a
      // newer summary, and this one would be paid for and thrown away.
      const from = boundaryOf(conversation);
      const current = await this.conversations.findById(conversation.id);
      if (!current || boundaryOf(current) !== from) return;
      if (!(await this.billing.hasCredit(ctx))) return;
      const summary = await this.write(ctx, conversation, older);
      if (!summary) return;

      const last = older[older.length - 1]!;
      const end = (last.replies[last.replies.length - 1] ?? last.user)
        .createdAt;
      await this.conversations.saveSummary(
        conversation.id,
        { ...summary, through: end.toISOString() },
        from,
      );
    } catch (error) {
      // The conversation goes on with its whole history; the next turn retries.
      this.logger.warn(
        `Could not compact assistant conversation ${conversation.id} (${errorKind(error)})`,
      );
    }
  }

  /**
   * The summary, paid for whatever comes of it. Read as Claude writes it: that
   * is what tells how much one that was cut short had used. Null without one.
   */
  private async write(
    ctx: OwnershipContext,
    conversation: AiConversation,
    older: readonly StoredTurn[],
  ): Promise<{ text: string; tokens: number | null } | null> {
    let text = "";
    let reply: Extract<AiStreamEvent, { type: "completed" }> | undefined;
    for await (const event of this.providers.get("anthropic").stream({
      model: apiConfiguration.AI_ASSISTANT_MODEL,
      effort: "low",
      maxOutputTokens: SUMMARY_MAX_TOKENS,
      system: ASSISTANT_SUMMARY_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            conversation.summary
              ? `Summary so far:\n${conversation.summary}\n`
              : "",
            `Transcript:\n${transcriptOf(older)}`,
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ],
      // Asked once: writing it to Claude's cache would only make it dearer.
      cache: false,
      signal: AbortSignal.timeout(SUMMARY_TIMEOUT_MS),
    })) {
      if (event.type === "text_delta") text += event.delta;
      else if (event.type === "completed") reply = event;
      else if (event.type === "error")
        this.logger.warn(
          `Claude failed on a summary of assistant conversation ${conversation.id}: ${event.error.slice(0, 200)}`,
        );
    }
    if (!reply) return null;
    await this.billing.charge(
      ctx,
      conversation.id,
      reply.usage ?? reply.interruptedUsage,
      { source: "ai.assistant.summary", refusal: reply.refusal },
    );
    const finished =
      reply.finishReason === "stop" || reply.finishReason === "length";
    return finished && !reply.refusal && text.trim()
      ? { text: text.trim(), tokens: reply.usage?.outputTokens ?? null }
      : null;
  }
}

/** Where the last summary ended, as it was written. */
function boundaryOf({ agentState }: AiConversation): string | null {
  const at = (agentState as { summarizedThrough?: unknown } | null)
    ?.summarizedThrough;
  return typeof at === "string" ? at : null;
}
