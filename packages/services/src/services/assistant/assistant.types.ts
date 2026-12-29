import type { ExecutionContext } from "@ringee/platform";

/**
 * The floating assistant: a chat on every dashboard page that answers about the
 * person's own workspace and acts in it. Not AI Agents (`../ai-agents`), which
 * finds new leads: the two share the conversation tables, the event stream and
 * the Claude adapter, and nothing else.
 */

// ── Tools ───────────────────────────────────────────────────────────────────

/** One Ringee operation, as the operation catalog declares it. */
export interface AssistantTool {
  name: string;
  /** Short human title, never the technical name. */
  title: string;
  description: string;
  /** JSON Schema of its input, for the model. */
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  destructive: boolean;
  /** Its input has a `confirm` flag that stands for a person's approval. */
  takesConfirmFlag: boolean;
  /** Belongs to AI Voice Agents, which not every workspace has (AGENT-011). */
  voiceAgents: boolean;
  policy: {
    workspace: "any" | "organization";
    authority: "member" | "admin";
    confirmation: "none" | "human" | "flag" | "double";
    billing:
      | "none"
      | "ringee_credits"
      | "provider_credits"
      | "provider_allowance";
  };
}

export type AssistantToolInput = Record<string, unknown>;

export type AssistantToolValidation =
  | { ok: true; input: AssistantToolInput }
  | { ok: false; error: string };

export interface AssistantToolOutcome {
  ok: boolean;
  /** What the tool answered; on a refusal, `{ error, code? }`. */
  result: Record<string, unknown>;
}

/**
 * The operations the assistant runs: the ones the MCP server registers, with
 * one implementation for both (MCP-012). They live in `apps/backend`, which
 * this package cannot import, so the backend provides this port.
 */
export interface AssistantToolsPort {
  /** Every operation the assistant may be offered, always in the same order. */
  list(): readonly AssistantTool[];
  /** Checks an input against the tool's own schema. Never skipped. */
  validate(name: string, input: unknown): AssistantToolValidation;
  /** Validates again and runs it as `execution`. Never throws a refusal. */
  run(
    execution: ExecutionContext,
    name: string,
    input: unknown,
  ): Promise<AssistantToolOutcome>;
}

/** Provided by the backend's AssistantModule. */
export const ASSISTANT_TOOLS = Symbol("ASSISTANT_TOOLS");

// ── What a person sees of a step ────────────────────────────────────────────

/** What a step is about, for the interface to say in plain words. */
export type AssistantStepKind =
  | "find_contacts"
  | "read_contact"
  | "save_contact"
  | "save_note"
  | "save_outcome"
  | "read_calls"
  | "read_call"
  | "read_day"
  | "read_analytics"
  | "read_callbacks"
  | "schedule_callback"
  | "move_callback"
  | "cancel_callback"
  | "complete_callback"
  | "read_meetings"
  | "book_meeting"
  | "change_meeting"
  | "read_campaigns"
  | "read_leads"
  | "change_campaign"
  | "check_dnc"
  | "read_dnc"
  | "add_dnc"
  | "read_lists"
  | "read_options"
  | "read_sessions"
  | "read_agents"
  | "read_agent_calls"
  | "change_agent"
  | "read_insights"
  | "read_account"
  | "prepare_approval"
  | "offer"
  | "read"
  | "write";

/** The few facts of a step worth naming, taken from the tool's result. */
export interface AssistantStepFacts {
  contactId?: string;
  name?: string;
  company?: string;
  count?: number;
  /** ISO time the step is about. */
  at?: string;
  outcome?: string;
}

export type AssistantStepState = "running" | "done" | "failed" | "skipped";

export interface AssistantStepView {
  id: string;
  kind: AssistantStepKind;
  state: AssistantStepState;
  facts: AssistantStepFacts;
}

// ── Cards ───────────────────────────────────────────────────────────────────

export interface AssistantCardContact {
  id: string;
  name: string | null;
  company: string | null;
  phoneNumber: string | null;
  /** IANA zone, only when the contact has one: never guessed. */
  timezone: string | null;
}

/** Something the assistant did, or offers, as the card shows it. */
export type AssistantDoneCard =
  | {
      type: "callback_scheduled" | "callback_moved";
      callbackId: string;
      contact: AssistantCardContact | null;
      at: string;
      note: string | null;
    }
  | {
      type: "callback_cancelled" | "callback_completed";
      callbackId: string;
      contact: AssistantCardContact | null;
      at: string | null;
    }
  | {
      type: "outcome_saved";
      callId: string;
      contact: AssistantCardContact | null;
      /** Canonical outcome; `disposition` is the workspace's own name for it. */
      outcome: string;
      disposition: string | null;
      note: string | null;
    }
  | {
      type: "note_saved";
      contact: AssistantCardContact | null;
      note: string;
    }
  | {
      type: "contact_created" | "contact_updated";
      contact: AssistantCardContact;
    }
  | {
      type: "meeting_booked" | "meeting_updated";
      meetingId: string;
      contact: AssistantCardContact | null;
      title: string | null;
      at: string;
      durationMinutes: number | null;
      location: string | null;
      /** The booking stands in Ringee, but not on the connected calendar. */
      calendarFailed: boolean;
    }
  | { type: "dnc_added"; phoneNumbers: string[]; count: number }
  | {
      type: "campaign_status";
      campaignId: string;
      name: string | null;
      status: string;
    }
  | {
      type: "campaign_leads_added";
      campaignId: string;
      name: string | null;
      count: number;
      duplicates: number;
    }
  | {
      type: "agent_saved";
      agentId: string;
      name: string | null;
    }
  | {
      type: "call_offer";
      contact: AssistantCardContact | null;
      phoneNumber: string;
    }
  | { type: "page_offer"; page: AssistantPage }
  | {
      /** The figures the answer is about, as the dashboard counts them. */
      type: "numbers";
      calls: number;
      conversations: number;
      meetings: number;
      /** 0–100. */
      answerRate: number;
    }
  | { type: "done"; title: string };

/** Something that waits for the person's approval. */
export interface AssistantApprovalCard {
  type:
    | "agent_call"
    | "cancel_agent_call"
    | "delete_contact"
    | "cancel_meeting"
    | "activate_campaign"
    | "remove_lead"
    | "release_dnc"
    | "create_session"
    | "update_session"
    | "revoke_session"
    | "other";
  title: string;
  contact: AssistantCardContact | null;
  phoneNumber: string | null;
  /** The number an AI call goes out from, when it is already decided. */
  from: string | null;
  agent: { name: string; type: string; voice: string | null } | null;
  name: string | null;
  at: string | null;
  count: number | null;
  /** What the agent is told, in the words of its own settings. */
  details: Array<{ label: string; value: string }>;
  spendsCredit: boolean;
}

/** Where the assistant can send somebody. A closed list: never a free URL. */
export const ASSISTANT_PAGES = [
  "ai_agents",
  "call",
  "contacts",
  "lists",
  "activities",
  "callbacks",
  "meetings",
  "campaigns",
  "dnc",
  "ai_voice_agents",
  "integrations",
  "numbers",
  "billing",
  "settings",
] as const;
export type AssistantPage = (typeof ASSISTANT_PAGES)[number];

/** What an AI call approved here is doing now. */
export interface AssistantAgentCallView {
  callId: string;
  status: string;
  live: boolean;
  outcome: string | null;
  summary: string | null;
}

export type AssistantActionState =
  /** Waits for the person. */
  | "pending"
  /** Approved, and running right now. */
  | "running"
  | "done"
  | "failed"
  | "declined"
  | "expired"
  | "undone";

export interface AssistantActionView {
  id: string;
  /** The step it came from, to keep them together. */
  stepId: string | null;
  createdAt: string;
  state: AssistantActionState;
  card: AssistantDoneCard | null;
  approval: AssistantApprovalCard | null;
  /** Only when a real inverse exists and still can be run. */
  canUndo: boolean;
  expiresAt: string | null;
  /** Why it failed, in the service's own words. */
  error: string | null;
  errorCode: string | null;
  /** Shown once, when it is created: never stored (SESS-001). */
  joinUrl?: string;
  agentCall?: AssistantAgentCallView;
}

// ── Turns ───────────────────────────────────────────────────────────────────

/** How a turn ended. */
export type AssistantTurnEnd =
  | "stop"
  | "cancelled"
  | "refusal"
  | "length"
  | "step_limit"
  | "insufficient_credit"
  | "timeout"
  | "interrupted"
  | "error";

export interface AssistantTurnView {
  /** The id of the person's message. */
  id: string;
  text: string;
  createdAt: string;
  /** Null while it is working. */
  end: AssistantTurnEnd | null;
  steps: AssistantStepView[];
  /** What the assistant wrote, in order. */
  replies: Array<{ id: string; text: string }>;
  actions: AssistantActionView[];
}

export type AssistantTopic =
  | "call"
  | "contact"
  | "callback"
  | "meeting"
  | "campaign"
  | "numbers"
  | "other";

export interface AssistantConversationView {
  id: string;
  title: string | null;
  topic: AssistantTopic;
  lastMessageAt: string;
}

export interface AssistantThreadView {
  conversation: AssistantConversationView;
  turns: AssistantTurnView[];
  /** Whether a turn is running now, on any API instance. */
  working: boolean;
}

export interface AssistantAccessView {
  /** False hides the bar: no key, no price for the model, or switched off. */
  available: boolean;
  /** Out of credit: no turn can start. Never says how much there is. */
  outOfCredit: boolean;
  /** Whether this person can add credit, or has to ask an administrator. */
  canAddCredit: boolean;
}

// ── Context ─────────────────────────────────────────────────────────────────

/** What the browser says about where the person is. A hint, never a claim. */
export interface AssistantPageHint {
  path?: string;
  contactId?: string;
  callId?: string;
  campaignId?: string;
}

/** Statuses of an AI call that has not ended yet. */
export const LIVE_AGENT_CALL_STATUSES: readonly string[] = [
  "created",
  "queued",
  "initiating",
  "ringing",
  "in_progress",
];
