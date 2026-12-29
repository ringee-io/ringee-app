/**
 * Provider-agnostic types for Ringee AI.
 *
 * The agent system never sees OpenAI-specific shapes — every provider
 * adapter translates these into its own SDK calls. To add a new provider,
 * implement `AiProvider` and register it.
 */

export type AiRole = "system" | "user" | "assistant" | "tool";

export interface AiTextMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AiToolResultMessage {
  role: "tool";
  toolCallId: string;
  toolName: string;
  /** JSON-serializable result returned to the model. */
  content: unknown;
  /** The tool failed, was refused or did not run: the model is told so. */
  isError?: boolean;
}

/**
 * A model reply as its provider wrote it, thinking included. Opaque: it goes
 * back unchanged in the same turn (`AiReplayMessage`) and is never read,
 * edited or stored — a thinking block is only valid behind the exact history
 * that produced it.
 */
export interface AiReplay {
  provider: string;
  content: readonly unknown[];
}

/** An earlier reply of the turn in progress, sent back as it arrived. */
export interface AiReplayMessage {
  role: "assistant";
  replay: AiReplay;
}

export interface AiAssistantToolCallMessage {
  role: "assistant";
  /** Optional accompanying text the assistant emitted alongside the tool call(s). */
  content?: string | null;
  toolCalls: Array<{
    id: string;
    name: string;
    arguments: Record<string, unknown>;
  }>;
}

export type AiMessageInput =
  | AiTextMessage
  | AiAssistantToolCallMessage
  | AiToolResultMessage
  | AiReplayMessage;

/** How much a model thinks and writes, for the models that let it be set. */
export type AiEffort = "low" | "medium" | "high" | "xhigh" | "max";

/**
 * A single tool exposed to the model. Arguments must be a JSON Schema
 * compatible with the underlying provider; the adapter is responsible
 * for any provider-specific reshaping.
 */
export interface AiToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AiCacheHint {
  /**
   * Stable key used to mark prefix segments (system prompt, tool schemas,
   * stable product context) as cacheable. Providers that support prompt
   * caching attach this hint; others ignore it.
   */
  prefixKey?: string;
  /** Mark the trailing system/user content above this index as cacheable. */
  cachePrefixThrough?: number;
}

export interface AiStreamRequest {
  system: string;
  messages: AiMessageInput[];
  tools?: AiToolDefinition[];
  /**
   * "required", with `tools`: the reply carries a tool call, or the stream
   * reports an `error` — a plain-text answer never stands in for the call.
   */
  toolChoice?: "auto" | "required" | "none";
  temperature?: number;
  maxOutputTokens?: number;
  /** `false` for a prompt nobody will send again: caching it only costs more. */
  cache?: AiCacheHint | false;
  /** Abort signal so the orchestrator can cancel a stream mid-flight. */
  signal?: AbortSignal;
  /**
   * The model for this request alone. Omitted, the provider's configured
   * default (`ANTHROPIC_DEFAULT_MODEL`, `OPENAI_DEFAULT_MODEL`).
   */
  model?: string;
  /** Omitted, nothing is sent and the model's own default applies. */
  effort?: AiEffort;
}

/** Why a model declined a request, when it did. */
export interface AiRefusal {
  /** The provider's category for the refusal; an open set, null when unnamed. */
  category: string | null;
  /**
   * Whether the provider charges for it. Some refusals before any output are
   * free even though their tokens are reported (BILL-024).
   */
  billed: boolean;
}

export type AiStreamEvent =
  | { type: "text_delta"; delta: string }
  | { type: "tool_call_started"; id: string; name: string }
  | {
      type: "tool_call_arguments_delta";
      id: string;
      name: string;
      argumentsDelta: string;
    }
  | {
      type: "tool_call_completed";
      id: string;
      name: string;
      arguments: Record<string, unknown>;
    }
  | {
      type: "completed";
      finishReason: "stop" | "tool_calls" | "length" | "error" | "cancelled";
      usage?: AiUsage;
      /**
       * What the provider had already reported when the reply was cut short
       * (`cancelled`, `error`). Apart from `usage` on purpose: consumers that
       * never billed an interrupted reply keep not billing it.
       */
      interruptedUsage?: AiUsage;
      /** Set when the model declined. `finishReason` stays `stop`. */
      refusal?: AiRefusal;
      /** The whole reply, to send back in the same turn. */
      replay?: AiReplay;
    }
  | { type: "error"; error: string };

export interface AiUsage {
  /** Fresh input tokens — excludes cache reads and writes. */
  inputTokens?: number;
  outputTokens?: number;
  /** Tokens served from the prompt cache (cache reads). */
  cachedInputTokens?: number;
  /** Tokens written to the prompt cache (cache creation). 0 when unsupported. */
  cacheWriteTokens?: number;
  model?: string;
}

export interface AiSummarizeRequest {
  system: string;
  messages: AiMessageInput[];
  signal?: AbortSignal;
}

export interface AiSummarizeResponse {
  summary: string;
  usage?: AiUsage;
}

export interface AiProvider {
  /** Stable identifier used in config (`openai`, `anthropic`, ...). */
  readonly name: string;

  /** Streamed chat with optional tool calling. */
  stream(req: AiStreamRequest): AsyncIterable<AiStreamEvent>;

  /** One-shot text generation used for conversation summarization. */
  summarize(req: AiSummarizeRequest): Promise<AiSummarizeResponse>;
}
