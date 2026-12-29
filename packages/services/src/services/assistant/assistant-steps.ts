import type {
  AssistantStepFacts,
  AssistantStepKind,
  AssistantTool,
  AssistantTopic,
} from "./assistant.types";

/**
 * What each operation looks like to a person while it runs. An operation the
 * catalog gains later still shows as a plain "looking" or "saving" step.
 */
const STEP_KINDS: Readonly<Record<string, AssistantStepKind>> = {
  search_contacts: "find_contacts",
  find_contacts_by_outcome: "find_contacts",
  get_contact: "read_contact",
  create_contact: "save_contact",
  update_contact: "save_contact",
  upsert_contact: "save_contact",
  add_contact_note: "save_note",
  log_call_outcome: "save_outcome",
  list_calls: "read_calls",
  search_calls: "read_calls",
  get_call: "read_call",
  get_day_activity: "read_day",
  get_call_analytics: "read_analytics",
  query_call_analytics: "read_analytics",
  get_campaign_analytics: "read_analytics",
  list_callbacks: "read_callbacks",
  create_callback: "schedule_callback",
  reschedule_callback: "move_callback",
  cancel_callback: "cancel_callback",
  complete_callback: "complete_callback",
  list_meetings: "read_meetings",
  get_meeting: "read_meetings",
  schedule_meeting: "book_meeting",
  update_meeting: "change_meeting",
  list_campaigns: "read_campaigns",
  get_campaign: "read_campaigns",
  list_campaign_leads: "read_leads",
  add_campaign_leads: "change_campaign",
  update_campaign_status: "change_campaign",
  check_dnc: "check_dnc",
  list_dnc: "read_dnc",
  add_to_dnc: "add_dnc",
  list_contact_lists: "read_lists",
  get_contact_list: "read_lists",
  list_contact_list_entries: "read_lists",
  list_dispositions: "read_options",
  list_tags: "read_options",
  list_qualification_templates: "read_options",
  list_call_sessions: "read_sessions",
  get_call_session: "read_sessions",
  list_ai_voice_agents: "read_agents",
  search_ai_voice_agents: "read_agents",
  get_ai_voice_agent: "read_agents",
  list_ai_voice_agent_calls: "read_agent_calls",
  get_ai_voice_agent_call: "read_agent_calls",
  create_lead_qualification_agent: "change_agent",
  update_lead_qualification_agent: "change_agent",
  list_lead_qualifications: "read_insights",
  list_ai_pipelines: "read_insights",
  get_ai_pipeline_results: "read_insights",
  who_am_i: "read_account",
};

export function stepKindOf(
  name: string,
  tool: Pick<AssistantTool, "readOnly"> | undefined,
): AssistantStepKind {
  return STEP_KINDS[name] ?? (tool && !tool.readOnly ? "write" : "read");
}

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : null;
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim()
    ? value.trim().slice(0, 120)
    : undefined;

function person(value: unknown): AssistantStepFacts {
  const contact = asObject(value);
  if (!contact) return {};
  return {
    ...(text(contact.id) ? { contactId: text(contact.id) } : {}),
    ...(text(contact.name) || text(contact.fullName)
      ? { name: text(contact.name) ?? text(contact.fullName) }
      : text(contact.phoneNumber)
        ? { name: text(contact.phoneNumber) }
        : {}),
    ...(text(contact.company) ? { company: text(contact.company) } : {}),
  };
}

const LISTS = [
  "contacts",
  "calls",
  "callbacks",
  "meetings",
  "campaigns",
  "leads",
  "entries",
  "lists",
  "agents",
  "sessions",
  "data",
] as const;

/** The facts worth a word in the step's line, from the tool's own answer. */
export function stepFactsOf(name: string, result: Json): AssistantStepFacts {
  const facts: AssistantStepFacts = {};
  if (name === "get_contact") return { ...facts, ...person(result) };
  if (name === "get_day_activity") {
    const calls = asObject(result.calls);
    return typeof calls?.total === "number" ? { count: calls.total } : facts;
  }
  const list = LISTS.map((key) => result[key]).find(Array.isArray) as
    | unknown[]
    | undefined;
  if (list) {
    facts.count = typeof result.total === "number" ? result.total : list.length;
    // Only a contact search names somebody: one result is who was meant.
    if (list.length === 1 && Array.isArray(result.contacts))
      Object.assign(facts, person(list[0]));
    return facts;
  }
  Object.assign(facts, person(result.contact));
  const at = text(result.scheduledAt) ?? text(result.startedAt);
  if (at) facts.at = at;
  const disposition = asObject(result.disposition);
  const outcome = text(disposition?.name) ?? text(result.outcome);
  if (outcome) facts.outcome = outcome;
  return facts;
}

const TOPICS: Partial<Record<AssistantStepKind, AssistantTopic>> = {
  save_outcome: "call",
  read_call: "call",
  schedule_callback: "callback",
  move_callback: "callback",
  cancel_callback: "callback",
  complete_callback: "callback",
  read_callbacks: "callback",
  book_meeting: "meeting",
  change_meeting: "meeting",
  read_meetings: "meeting",
  change_campaign: "campaign",
  read_campaigns: "campaign",
  read_leads: "campaign",
  read_day: "numbers",
  read_analytics: "numbers",
  save_contact: "contact",
  save_note: "contact",
  read_contact: "contact",
  find_contacts: "contact",
};
/** What was done says more about a conversation than what was looked up. */
const TOPIC_ORDER: readonly AssistantStepKind[] = [
  "save_outcome",
  "book_meeting",
  "change_meeting",
  "schedule_callback",
  "move_callback",
  "cancel_callback",
  "complete_callback",
  "change_campaign",
  "save_note",
  "save_contact",
  "read_day",
  "read_analytics",
  "read_campaigns",
  "read_leads",
  "read_meetings",
  "read_callbacks",
  "read_call",
  "read_contact",
  "find_contacts",
];

export function topicOf(kinds: readonly AssistantStepKind[]): AssistantTopic {
  const lead = TOPIC_ORDER.find((kind) => kinds.includes(kind));
  return (lead && TOPICS[lead]) ?? "other";
}
