import type { ExecutionContext, OwnershipContext } from "@ringee/platform";
import {
  CLAUDE_DIRECTORY_DESCRIPTIONS,
  CLAUDE_DIRECTORY_DESTRUCTIVE_TOOLS,
  CLAUDE_DIRECTORY_TOOLS,
} from "../generated/agent-contracts/operations";
import type {
  GetAiVoiceAgentCallInput,
  StartAiVoiceAgentCallInput,
} from "../generated/agent-contracts/schemas";
import type { McpFunc } from "./mcp.func";

type ToolContent = Array<{ type: "text"; text: string }>;
type Json = Record<string, unknown>;

/** What an endpoint serves when it is not the whole catalog as it is. */
export interface McpSurface {
  tools: ReadonlySet<string>;
  /** The description of a tool that behaves differently here. */
  descriptions: Readonly<Record<string, string>>;
  /** Tools that declare `destructiveHint` here, whatever the catalog says. */
  destructive: ReadonlySet<string>;
  /** The server instructions, before the catalog policies. */
  instructions: string;
  /** Tools this endpoint runs its own way; the rest run as registered. */
  runs: Readonly<
    Record<
      string,
      (
        func: McpFunc,
        ctx: OwnershipContext,
        input: Json,
        execution?: ExecutionContext,
      ) => Promise<ToolContent>
    >
  >;
  /** What a tool's JSON result becomes before it leaves this endpoint. */
  results: Readonly<Record<string, (result: Json) => Json>>;
}

const pick = (value: unknown, fields: readonly string[]): Json =>
  Object.fromEntries(
    fields.flatMap((field) =>
      value && typeof value === "object" && field in value
        ? [[field, (value as Json)[field]]]
        : [],
    ),
  );
const each = (value: unknown, change: (item: unknown) => unknown): unknown =>
  Array.isArray(value) ? value.map(change) : [];

/**
 * A call without what was said on it. Written as the fields that stay, so a
 * field added to a call later does not reach this endpoint by itself.
 */
const LISTED_CALL_FIELDS = [
  "id",
  "direction",
  "status",
  "fromNumber",
  "toNumber",
  "startedAt",
  "answeredAt",
  "endedAt",
  "createdAt",
  "durationSeconds",
  "duration",
  "outcome",
  "outcomeNote",
  "dispositionName",
  "contact",
] as const;
const CALL_DETAIL_FIELDS = [
  "callId",
  "fromNumber",
  "toNumber",
  "status",
  "direction",
  "startedAt",
  "answeredAt",
  "endedAt",
  "durationSeconds",
  "source",
  "createdAt",
  "outcome",
  "outcomeNote",
  "disposition",
  "contact",
  "user",
  "meetings",
  "callbacks",
  "campaignAttempts",
] as const;
const listedCall = (call: unknown) => pick(call, LISTED_CALL_FIELDS);

const INSTRUCTIONS = `
You are connected to Ringee — a VoIP platform for international calling, contact
management, outbound campaigns, callbacks, meetings and call analytics. Use the
available tools to read and act on the authenticated user's data.

Guidelines
- Resolve contacts with search_contacts before creating a callback or scheduling
  a meeting. Use IDs returned by Ringee tools.
- Supply phone numbers in E.164 format (e.g. +14155552671).
- Dates and times must be ISO-8601 with timezone offset (e.g.
  2026-05-23T14:30:00-04:00). All datetimes are interpreted as absolute.
- Start a call only when the user clearly asks for it in the current turn. Look
  up the configured AI voice agent before asking for confirmation. The agent
  opens every call by saying that it is an AI assistant on a recorded line.
- Recordings and transcripts are not available through this connector. The
  result of a call it started is read with get_ai_voice_agent_call.
- log_call_outcome requires the callId of an existing call. A disposition of the
  workspace is recorded with its id from list_dispositions as dispositionId.
- create_call_session returns a joinUrl. Share that URL exactly as given. The
  link carries a token shown once.
- update_call_session can replace the contact queue only before the first call.
- Before updating or deleting a contact, resolve the target with search_contacts
  or get_contact and ask the user to identify or approve the target.
- search_leads returns a jobId. Pass it and the selected candidate IDs to
  reveal_lead or import_leads_as_contacts.
- Every read and write is scoped to the active workspace (personal or one
  organization). list_workspaces shows the options and switch_workspace changes
  it. Campaign tools need an organization workspace.
- Report rates as the percentages returned (0–100). Pass utcOffset to
  get_day_activity so relative dates match the user's local day.
- Use add_to_dnc as soon as someone asks not to be contacted. Before
  remove_from_dnc, explain that the number becomes callable again.
`.trim();

/**
 * The endpoint submitted to the Claude and ChatGPT directories (MCP-011). Same
 * sign-in, workspace rules and services as the canonical one, with three
 * differences: the AI voice agent calls it starts introduce themselves as such
 * on a recorded line (AGENT-027), what was said on any other call never leaves
 * it, and more of its writes are declared destructive.
 */
export const CLAUDE_DIRECTORY_SURFACE: McpSurface = {
  tools: new Set(CLAUDE_DIRECTORY_TOOLS),
  descriptions: CLAUDE_DIRECTORY_DESCRIPTIONS,
  destructive: new Set(CLAUDE_DIRECTORY_DESTRUCTIVE_TOOLS),
  instructions: INSTRUCTIONS,
  runs: {
    start_ai_voice_agent_call: (func, ctx, input, execution) =>
      func.startAiVoiceAgentCall(
        ctx,
        input as unknown as StartAiVoiceAgentCallInput,
        execution,
        { introduceAsAi: true },
      ),
    get_ai_voice_agent_call: (func, ctx, input, execution) =>
      func.getAiVoiceAgentCall(
        ctx,
        input as unknown as GetAiVoiceAgentCallInput,
        execution,
        { onlyIntroducedAsAi: true },
      ),
  },
  results: {
    list_calls: (result) => ({
      ...result,
      calls: each(result.calls, listedCall),
    }),
    search_calls: (result) => ({
      ...result,
      calls: each(result.calls, listedCall),
    }),
    get_day_activity: (result) => ({
      ...result,
      calls: {
        ...(result.calls as Json),
        items: each((result.calls as Json | undefined)?.items, listedCall),
      },
    }),
    get_call: (result) => pick(result, CALL_DETAIL_FIELDS),
    get_contact: (result) => ({
      ...result,
      calls: each(result.calls, listedCall),
      // An AI voice agent's note is a summary of a call it held.
      notes: Array.isArray(result.notes)
        ? result.notes.filter(
            (note) => (note as Json | null)?.actorType === "human",
          )
        : [],
    }),
  },
};

/** A tool's content as this surface may return it; refusals pass unchanged. */
export function surfaceContent(
  surface: McpSurface,
  toolName: string,
  content: ToolContent,
): ToolContent {
  const change = surface.results[toolName];
  if (!change) return content;
  return content.map((block) => {
    const value: unknown = JSON.parse(block.text);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error(`Unexpected ${toolName} result`);
    if ((value as Json).ok === false) return block;
    return { ...block, text: JSON.stringify(change(value as Json), null, 2) };
  });
}
