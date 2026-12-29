import type {
  AssistantStepFacts,
  AssistantStepKind,
  AssistantStepState,
} from "../assistant/assistant.types";

/**
 * Stream events the chat orchestrator emits over SSE to the frontend.
 * These are the *UI-facing* events — distinct from the lower-level
 * AiStreamEvent the provider adapter produces.
 *
 * Two chats send them: AI Agents and the floating assistant. What only the
 * assistant needs is optional or a type of its own, so AI Agents never sees a
 * difference.
 */

export type AiChatStreamEvent =
  | {
      /** Assistant only: a message was accepted and its turn is running. */
      type: "turn_started";
      turnId: string;
      text: string;
      createdAt: string;
    }
  | {
      type: "message_started";
      messageId: string;
      role: "assistant";
      createdAt: string;
    }
  | {
      type: "text_delta";
      messageId: string;
      delta: string;
    }
  | {
      type: "message_completed";
      messageId: string;
      content: string;
    }
  | {
      type: "tool_started";
      toolCallId: string;
      toolName: string;
      /** Assistant only: what the step is, for a person. */
      step?: AssistantStepKind;
    }
  | {
      type: "tool_completed";
      toolCallId: string;
      toolName: string;
      ok: boolean;
      summary?: string;
      /** Assistant only: how the step reads once it ended. */
      step?: AssistantStepKind;
      state?: AssistantStepState;
      facts?: AssistantStepFacts;
    }
  | {
      type: "tool_event";
      toolEventId: string;
      kind: string;
      payload: Record<string, unknown>;
    }
  | {
      type: "confirmation_request";
      confirmationId: string;
      /** `assistant`: the floating assistant's; `payload` is the whole card. */
      action: "reveal" | "save" | "list_create" | "assistant";
      summary: string;
      payload: Record<string, unknown>;
      estimatedCreditCost?: number | null;
    }
  | {
      type: "confirmation_resolved";
      confirmationId: string;
      accepted: boolean;
      result?: Record<string, unknown>;
    }
  | {
      type: "usage";
      messageId: string;
      model: string | null;
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
      cacheWriteTokens: number;
      /** Credits charged for this turn (USD-equivalent, margin applied). */
      costCredits: number;
      /** Running AI cost total for the whole conversation, when it is known. */
      conversationTotalCost?: number;
    }
  | {
      type: "error";
      message: string;
      /** Set to "insufficient_credit" when the run was blocked/stopped for credit. */
      code?: string;
    }
  | {
      type: "completed";
      finishReason: string;
      /** Assistant only: the turn that ended. */
      turnId?: string;
    };
