export type CallbackStatus =
  | 'scheduled'
  | 'due'
  | 'in_progress'
  | 'completed'
  | 'missed'
  | 'cancelled';

/** A callback, as `GET /callbacks?include=context` lists it. */
export interface CallbackRecord {
  id: string;
  userId: string;
  contactId: string;
  callId: string | null;
  scheduledAt: string;
  note: string | null;
  status: CallbackStatus;
  completedAt: string | null;
  contact: {
    id: string;
    name: string | null;
    firstName?: string | null;
    lastName?: string | null;
    phoneNumber: string;
    company: string | null;
    email?: string | null;
  };
  campaignLead: {
    id: string;
    campaignId: string;
    campaign: { id: string; name: string };
  } | null;
  user: {
    id: string;
    firstName: string | null;
    lastName: string | null;
  } | null;
  /** The call it was scheduled from, when the viewer may open that call. */
  call?: {
    id: string;
    direction: string | null;
    fromNumber: string;
    toNumber: string;
  } | null;
  lists?: { id: string; name: string }[];
  /**
   * Still to call and past its time on the server's clock when it was
   * listed: the overdue tab's own test (CALL-016).
   */
  overdue?: boolean;
}

export interface CallbackPage {
  data: CallbackRecord[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

export interface CallbackSummary {
  tabs: {
    all: number;
    overdue: number;
    today: number;
    upcoming: number;
    completed: number;
  };
  total: number;
  overdue: number;
  today: number;
  upcoming: number;
}

export interface CallbackFilterOptions {
  users: { id: string; name: string }[];
  /** The AI voice agents that place these callbacks. */
  agents: { id: string; name: string }[];
  lines: string[];
  campaigns: { id: string; name: string }[];
  lists: { id: string; name: string }[];
  companies: string[];
  statuses: CallbackStatus[];
}
