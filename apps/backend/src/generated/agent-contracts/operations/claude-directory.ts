// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/claude-directory.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
/**
 * What the endpoint submitted to Claude's Connectors Directory and to ChatGPT's
 * plugin directory serves (MCP-011):
 * `POST /api/mcp/directory`, next to the canonical endpoint and with the same
 * sign-in, workspace and tool rules.
 *
 * Anthropic lists a connector only when the other person on a call is told that
 * an AI is speaking and that the call is recorded. This endpoint therefore
 * starts AI voice agent calls that say so (AGENT-027), and never returns the
 * content of any other call. The canonical endpoint keeps every tool as it is.
 */

/**
 * The tools it serves. A list, not a filter: a tool added to the catalog joins
 * only when somebody decides that it meets the rule above.
 */
export const CLAUDE_DIRECTORY_TOOLS: readonly string[] = [
  "who_am_i",
  "list_workspaces",
  "switch_workspace",
  "search_contacts",
  "get_contact",
  "find_contacts_by_outcome",
  "create_contact",
  "upsert_contact",
  "update_contact",
  "add_contact_note",
  "delete_contact",
  "list_tags",
  "list_contact_lists",
  "get_contact_list",
  "list_contact_list_entries",
  "list_calls",
  "search_calls",
  "get_call",
  "list_dispositions",
  "log_call_outcome",
  "create_callback",
  "list_callbacks",
  "reschedule_callback",
  "complete_callback",
  "cancel_callback",
  "schedule_meeting",
  "list_meetings",
  "get_meeting",
  "update_meeting",
  "cancel_meeting",
  "create_call_session",
  "list_call_sessions",
  "get_call_session",
  "update_call_session",
  "delete_call_session",
  "search_leads",
  "reveal_lead",
  "import_leads_as_contacts",
  "list_campaigns",
  "get_campaign",
  "update_campaign_status",
  "list_campaign_leads",
  "add_campaign_leads",
  "delete_campaign_lead",
  "get_campaign_analytics",
  "get_call_analytics",
  "query_call_analytics",
  "get_day_activity",
  "list_dnc",
  "check_dnc",
  "add_to_dnc",
  "remove_from_dnc",
  "list_ai_voice_agents",
  "search_ai_voice_agents",
  "get_ai_voice_agent",
  "start_ai_voice_agent_call",
  "cancel_ai_voice_agent_call",
  "get_ai_voice_agent_call",
];

/**
 * The tools it leaves out, and why. Together with the list above they are the
 * whole catalog, so a new tool cannot be forgotten.
 */
export const CLAUDE_DIRECTORY_EXCLUSIONS: Readonly<Record<string, string>> = {
  list_ai_voice_agent_calls:
    "Summarizes calls whose person was not told that they were recorded",
  list_lead_qualifications:
    "Reports answers given on calls whose person was not told that they were recorded",
  list_ai_pipelines: "Leads to analyses of recorded conversations",
  get_ai_pipeline_results: "Returns analyses of recorded conversations",
  list_qualification_templates:
    "Configures agents that call from outside this connector",
  create_lead_qualification_agent:
    "Configures agents that call from outside this connector",
  update_lead_qualification_agent:
    "Configures agents that call from outside this connector",
};

/**
 * Tools that declare `destructiveHint` here and not on the canonical endpoint.
 * Both directories want it on writes that overwrite, cancel or close something,
 * and OpenAI also on sends and purchases that cannot be undone. Its scan named
 * the first ten on 2026-12-22 — not the same ones on each run — and its rule
 * covers the last two: a real phone call, and an enrichment credit spent. The
 * canonical endpoint keeps the hints it has: its clients have cached them, and
 * raising one there is a breaking change.
 */
export const CLAUDE_DIRECTORY_DESTRUCTIVE_TOOLS: readonly string[] = [
  "upsert_contact",
  "update_contact",
  "reschedule_callback",
  "complete_callback",
  "cancel_callback",
  "update_meeting",
  "update_call_session",
  "update_campaign_status",
  "log_call_outcome",
  "schedule_meeting",
  "start_ai_voice_agent_call",
  "reveal_lead",
];

/** Descriptions of the tools that behave differently on this endpoint. */
export const CLAUDE_DIRECTORY_DESCRIPTIONS: Readonly<Record<string, string>> = {
  start_ai_voice_agent_call:
    "Have an AI voice agent call a phone number and hold the conversation it " +
    "was built for — booking a meeting, or delivering a reminder and finding " +
    "out where the person stands. Every call opens with the agent saying that " +
    "it is an AI assistant on a recorded line, calling for the user's " +
    "company. Places a real billed phone call and requires the user's " +
    "explicit approval. Returns immediately with a call id; the conversation " +
    "happens asynchronously, and its summary, outcome and extracted data are " +
    "available after it ends.",
  get_ai_voice_agent_call:
    "Read the result of an AI voice agent call started from this connector: " +
    "its telephony status, the outcome the conversation reached, a summary, " +
    "and any custom data the agent was configured to extract. The person " +
    "called was told at the start that an AI was calling and that the call " +
    "was recorded. The analysis is available shortly after the call ends.",
  list_calls:
    "List the user's (or organization's) calls: who was called, direction, " +
    "status, when it happened, how long it lasted, and the logged outcome and " +
    "note. Filter by contactId, outcome, status, campaign (campaignId='none' " +
    "isolates calls made outside any campaign), or a created-at date range. " +
    "Newest first. Read-only and spends no credits. Does not return " +
    "recordings or transcripts.",
  search_calls:
    "List calls by who made them: agentId keeps the calls of one AI voice " +
    "agent, of any AI voice agent, or only people's calls. Also filters by " +
    "contact, outcome, status, campaign and date. Returns each call's outcome " +
    "and timing. Read-only and spends no credits. Does not return recordings " +
    "or transcripts.",
  get_call:
    "Read one call by id: its status, timing, outcome and contact, and the " +
    "meetings and callbacks that came from it. Does not return its recording " +
    "or transcript.",
};
