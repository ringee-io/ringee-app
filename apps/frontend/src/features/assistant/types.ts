/**
 * What `/assistant` answers, as the browser reads it. The server's own types
 * are in `packages/services/src/services/assistant/assistant.types.ts`, which
 * this app cannot import (ARCH-003): keep the two in step.
 */

export type StepKind =
  | 'find_contacts'
  | 'read_contact'
  | 'save_contact'
  | 'save_note'
  | 'save_outcome'
  | 'read_calls'
  | 'read_call'
  | 'read_day'
  | 'read_analytics'
  | 'read_callbacks'
  | 'schedule_callback'
  | 'move_callback'
  | 'cancel_callback'
  | 'complete_callback'
  | 'read_meetings'
  | 'book_meeting'
  | 'change_meeting'
  | 'read_campaigns'
  | 'read_leads'
  | 'change_campaign'
  | 'check_dnc'
  | 'read_dnc'
  | 'add_dnc'
  | 'read_lists'
  | 'read_options'
  | 'read_sessions'
  | 'read_agents'
  | 'read_agent_calls'
  | 'change_agent'
  | 'read_insights'
  | 'read_account'
  | 'prepare_approval'
  | 'offer'
  | 'read'
  | 'write';

export interface StepFacts {
  contactId?: string;
  name?: string;
  company?: string;
  count?: number;
  at?: string;
  outcome?: string;
}

export type StepState = 'running' | 'done' | 'failed' | 'skipped';

export interface Step {
  id: string;
  kind: StepKind;
  state: StepState;
  facts: StepFacts;
}

export interface CardContact {
  id: string;
  name: string | null;
  company: string | null;
  phoneNumber: string | null;
  timezone: string | null;
}

export type AssistantPageId =
  | 'ai_agents'
  | 'call'
  | 'contacts'
  | 'lists'
  | 'activities'
  | 'callbacks'
  | 'meetings'
  | 'campaigns'
  | 'dnc'
  | 'ai_voice_agents'
  | 'integrations'
  | 'numbers'
  | 'billing'
  | 'settings';

export type DoneCard =
  | {
      type: 'callback_scheduled' | 'callback_moved';
      callbackId: string;
      contact: CardContact | null;
      at: string;
      note: string | null;
    }
  | {
      type: 'callback_cancelled' | 'callback_completed';
      callbackId: string;
      contact: CardContact | null;
      at: string | null;
    }
  | {
      type: 'outcome_saved';
      callId: string;
      contact: CardContact | null;
      outcome: string;
      disposition: string | null;
      note: string | null;
    }
  | { type: 'note_saved'; contact: CardContact | null; note: string }
  | { type: 'contact_created' | 'contact_updated'; contact: CardContact }
  | {
      type: 'meeting_booked' | 'meeting_updated';
      meetingId: string;
      contact: CardContact | null;
      title: string | null;
      at: string;
      durationMinutes: number | null;
      location: string | null;
      calendarFailed: boolean;
    }
  | { type: 'dnc_added'; phoneNumbers: string[]; count: number }
  | {
      type: 'campaign_status';
      campaignId: string;
      name: string | null;
      status: string;
    }
  | {
      type: 'campaign_leads_added';
      campaignId: string;
      name: string | null;
      count: number;
      duplicates: number;
    }
  | { type: 'agent_saved'; agentId: string; name: string | null }
  | { type: 'call_offer'; contact: CardContact | null; phoneNumber: string }
  | { type: 'page_offer'; page: AssistantPageId }
  | {
      type: 'numbers';
      calls: number;
      conversations: number;
      meetings: number;
      /** 0–100. */
      answerRate: number;
    }
  | { type: 'done'; title: string };

export interface ApprovalCard {
  type:
    | 'agent_call'
    | 'cancel_agent_call'
    | 'delete_contact'
    | 'cancel_meeting'
    | 'activate_campaign'
    | 'remove_lead'
    | 'release_dnc'
    | 'create_session'
    | 'update_session'
    | 'revoke_session'
    | 'other';
  title: string;
  contact: CardContact | null;
  phoneNumber: string | null;
  from: string | null;
  agent: { name: string; type: string; voice: string | null } | null;
  name: string | null;
  at: string | null;
  count: number | null;
  details: Array<{ label: string; value: string }>;
  spendsCredit: boolean;
}

export interface AgentCall {
  callId: string;
  status: string;
  live: boolean;
  outcome: string | null;
  summary: string | null;
}

export type ActionState =
  | 'pending'
  | 'running'
  | 'done'
  | 'failed'
  | 'declined'
  | 'expired'
  | 'undone';

export interface Action {
  id: string;
  stepId: string | null;
  createdAt: string;
  state: ActionState;
  card: DoneCard | null;
  approval: ApprovalCard | null;
  canUndo: boolean;
  expiresAt: string | null;
  error: string | null;
  errorCode: string | null;
  /** Only in the answer to its own approval: the server never stores it. */
  joinUrl?: string;
  agentCall?: AgentCall;
}

export type TurnEnd =
  | 'stop'
  | 'cancelled'
  | 'refusal'
  | 'length'
  | 'step_limit'
  | 'insufficient_credit'
  | 'timeout'
  | 'interrupted'
  | 'error';

export interface Reply {
  id: string;
  text: string;
  /** Still being written: its beginning was seen here, its end was not. */
  streaming?: boolean;
}

export interface Turn {
  id: string;
  text: string;
  createdAt: string;
  end: TurnEnd | null;
  steps: Step[];
  replies: Reply[];
  actions: Action[];
}

export type Topic =
  | 'call'
  | 'contact'
  | 'callback'
  | 'meeting'
  | 'campaign'
  | 'numbers'
  | 'other';

export interface Conversation {
  id: string;
  title: string | null;
  topic: Topic;
  lastMessageAt: string;
}

export interface Thread {
  conversation: Conversation;
  turns: Turn[];
  working: boolean;
}

export interface Access {
  available: boolean;
  outOfCredit: boolean;
  canAddCredit: boolean;
}

export type Suggestion =
  | {
      type: 'brief_callback' | 'brief_meeting';
      contactId: string;
      name: string;
      at: string;
    }
  | {
      type: 'brief_contact' | 'return_missed_call' | 'agent_call';
      contactId: string;
      name: string;
    }
  | { type: 'today' | 'week' | 'who_next' | 'interested' | 'abilities' };

/** Where the person is. The server checks every id before it uses one. */
export interface PageHint {
  path: string;
  contactId?: string;
  callId?: string;
  campaignId?: string;
}

/** Who the message is about, as the label over the field says it. */
export interface About {
  contactId: string;
  name: string;
  /** The contact whose page is open, rather than one just talked about. */
  onPage: boolean;
}

/** The events of the conversation's stream that change what is on screen. */
export type StreamEvent =
  | { type: 'turn_started'; turnId: string; text: string; createdAt: string }
  | { type: 'message_started'; messageId: string; role: string }
  | { type: 'text_delta'; messageId: string; delta: string }
  | { type: 'message_completed'; messageId: string; content: string | null }
  | { type: 'tool_started'; toolCallId: string; step?: StepKind }
  | {
      type: 'tool_completed';
      toolCallId: string;
      ok: boolean;
      step?: StepKind;
      state?: StepState;
      facts?: StepFacts;
    }
  | { type: 'tool_event'; kind: string; payload: unknown }
  | { type: 'confirmation_request'; action: string; payload: unknown }
  | { type: 'confirmation_resolved'; result?: unknown }
  | { type: 'usage'; costCredits: number }
  | { type: 'error'; code?: string }
  | { type: 'completed'; finishReason: string; turnId?: string }
  | { type: 'heartbeat' };
