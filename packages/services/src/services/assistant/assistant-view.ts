import type { AiConversation, AiMessage } from "@ringee/database";
import {
  groupTurns,
  toolCallsOf,
  toolPayload,
  userPayload,
} from "./assistant-history";
import type { StoredStep } from "./assistant-turn.service";
import type {
  AssistantActionView,
  AssistantConversationView,
  AssistantStepKind,
  AssistantTopic,
  AssistantTurnView,
} from "./assistant.types";

export function conversationView(
  conversation: AiConversation,
): AssistantConversationView {
  const state = conversation.agentState as { topic?: AssistantTopic } | null;
  return {
    id: conversation.id,
    title: conversation.title,
    topic: state?.topic ?? "other",
    lastMessageAt: (
      conversation.lastMessageAt ?? conversation.createdAt
    ).toISOString(),
  };
}

/** The stored rows as the person reads them: turns, steps, replies, cards. */
export function turnViews(input: {
  messages: readonly AiMessage[];
  actions: ReadonlyArray<AssistantActionView & { messageId: string | null }>;
  working: boolean;
  kindOf: (tool: string) => AssistantStepKind;
}): AssistantTurnView[] {
  const turns = groupTurns(input.messages);
  return turns.map((turn, index) => {
    const end = userPayload(turn.user).end ?? null;
    // A stored ending wins: `working` was read before it, and also holds while
    // the next message is on its way.
    const running = input.working && end === null && index === turns.length - 1;
    const steps = new Map(
      turn.replies.flatMap((reply) => {
        const payload = reply.role === "tool" ? toolPayload(reply) : null;
        const step = (payload as { step?: StoredStep } | null)?.step;
        return payload && step ? [[payload.toolCallId, step] as const] : [];
      }),
    );
    const replies = turn.replies.filter((reply) => reply.role === "assistant");
    const messageIds = new Set(replies.map((reply) => reply.id));
    return {
      id: turn.user.id,
      text: turn.user.content ?? "",
      createdAt: turn.user.createdAt.toISOString(),
      // Without an ending and without anybody running it, it was cut short.
      end: running ? null : (end ?? "interrupted"),
      steps: replies.flatMap((reply) =>
        toolCallsOf(reply).flatMap((call) => {
          const step = steps.get(call.id);
          if (step) return [{ id: call.id, ...step }];
          return running
            ? [
                {
                  id: call.id,
                  kind: input.kindOf(call.name),
                  state: "running" as const,
                  facts: {},
                },
              ]
            : [];
        }),
      ),
      replies: replies.flatMap((reply) =>
        reply.content?.trim() ? [{ id: reply.id, text: reply.content }] : [],
      ),
      actions: input.actions.flatMap(({ messageId, ...action }) =>
        messageId && messageIds.has(messageId) ? [action] : [],
      ),
    };
  });
}
