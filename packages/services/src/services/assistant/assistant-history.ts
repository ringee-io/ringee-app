import type { AiMessage } from "@ringee/database";
import type { AiMessageInput } from "@ringee/platform";
import type { AssistantTurnEnd } from "./assistant.types";

/**
 * What the assistant's messages carry beside their text. `AiMessage` has one
 * tool per row; the assistant may call several at once, so its calls live in
 * the reply's payload and each result in a row of its own.
 */
export interface UserPayload {
  /** The context as it was sent, so an earlier turn is replayed word for word. */
  context: string;
  /** How the turn ended; absent while it runs. */
  end?: AssistantTurnEnd;
}

export interface StoredToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AssistantPayload {
  toolCalls?: StoredToolCall[];
}

export interface ToolPayload {
  toolCallId: string;
  result: Record<string, unknown>;
  isError?: boolean;
}

const objectOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export function userPayload(message: AiMessage): Partial<UserPayload> {
  return objectOf(message.toolPayload) as Partial<UserPayload>;
}

export function toolCallsOf(message: AiMessage): StoredToolCall[] {
  const calls = objectOf(message.toolPayload).toolCalls;
  return Array.isArray(calls) ? (calls as StoredToolCall[]) : [];
}

export function toolPayload(message: AiMessage): ToolPayload | null {
  const payload = objectOf(message.toolPayload);
  return typeof payload.toolCallId === "string"
    ? (payload as unknown as ToolPayload)
    : null;
}

/** A turn's rows: the person's message and everything that answered it. */
export interface StoredTurn {
  user: AiMessage;
  replies: AiMessage[];
}

export function groupTurns(messages: readonly AiMessage[]): StoredTurn[] {
  const turns: StoredTurn[] = [];
  for (const message of messages) {
    if (message.role === "user") turns.push({ user: message, replies: [] });
    // A row whose question fell out of the window belongs to no turn.
    else turns[turns.length - 1]?.replies.push(message);
  }
  return turns;
}

/** A step nobody got to write down: what was skipped on purpose says so. */
const UNKNOWN = {
  error:
    "This was cut short, so it is not known whether it ran. Check before trying it again.",
};

/** One earlier turn, as the model reads it: without its thinking. */
export function turnMessages(turn: StoredTurn): AiMessageInput[] {
  const { context, end } = userPayload(turn.user);
  // A conversation that still holds what Claude declined is declined again.
  if (end === "refusal") return [];

  const results = new Map(
    turn.replies.flatMap((reply) => {
      const payload = reply.role === "tool" ? toolPayload(reply) : null;
      return payload ? [[payload.toolCallId, payload] as const] : [];
    }),
  );
  const messages: AiMessageInput[] = questionMessages(
    context,
    turn.user.content ?? "",
  );
  for (const reply of turn.replies) {
    if (reply.role !== "assistant") continue;
    const calls = toolCallsOf(reply);
    if (calls.length === 0) {
      if (reply.content?.trim())
        messages.push({ role: "assistant", content: reply.content });
      continue;
    }
    messages.push({
      role: "assistant",
      content: reply.content,
      toolCalls: calls,
    });
    // Every call needs its answer, including one that never got to give it.
    for (const call of calls) {
      const answer = results.get(call.id);
      messages.push({
        role: "tool",
        toolCallId: call.id,
        toolName: call.name,
        content: answer?.result ?? UNKNOWN,
        ...(answer && !answer.isError ? {} : { isError: true }),
      });
    }
  }
  return messages;
}

/** The context and the person's words, apart: words last, never mixed. */
export function questionMessages(
  context: string | undefined,
  text: string,
): AiMessageInput[] {
  return [
    ...(context ? [{ role: "user" as const, content: context }] : []),
    { role: "user", content: text },
  ];
}

/** Claude's newer tokenizer writes about one token every three characters. */
export function estimateTokens(messages: readonly AiMessageInput[]): number {
  return Math.ceil(JSON.stringify(messages).length / 3);
}

/** The transcript a summary is written from. */
export function transcriptOf(turns: readonly StoredTurn[]): string {
  return turns
    .flatMap((turn) =>
      userPayload(turn.user).end === "refusal"
        ? []
        : [
            `Person: ${turn.user.content ?? ""}`,
            ...turn.replies.map((reply) => {
              const payload = reply.role === "tool" ? toolPayload(reply) : null;
              if (payload)
                return `[${reply.toolName}] ${JSON.stringify(payload.result).slice(0, 700)}`;
              return [
                reply.content ? `Ringee: ${reply.content}` : "",
                ...toolCallsOf(reply).map(
                  (call) =>
                    `[Ringee used ${call.name}] ${JSON.stringify(call.arguments).slice(0, 400)}`,
                ),
              ]
                .filter(Boolean)
                .join("\n");
            }),
          ],
    )
    .filter(Boolean)
    .join("\n");
}
