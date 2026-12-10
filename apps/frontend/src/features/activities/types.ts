/** A meeting, as the Activities detail names it. */
export interface ActivityMeeting {
  id: string;
  title: string | null;
  scheduledAt: string;
  duration: number;
  status: string;
}

/** A call, as `GET /telephony/calls?include=activity` lists it. */
export interface ActivityCall {
  id: string;
  fromNumber: string;
  toNumber: string;
  direction: string | null;
  status: string;
  durationSeconds: number | null;
  answeredAt: string | null;
  startedAt: string | null;
  createdAt: string;
  outcome: string | null;
  outcomeNote: string | null;
  dispositionName: string | null;
  contactId: string | null;
  contact: {
    id: string;
    name: string | null;
    firstName: string | null;
    lastName: string | null;
    phoneNumber: string;
    email: string | null;
    company: string | null;
    /** The meeting already booked with them, if any. */
    meetings?: ActivityMeeting[];
  } | null;
  user: {
    id: string;
    firstName: string | null;
    lastName: string | null;
  } | null;
  aiVoiceAgentCall?: {
    id: string;
    agent: { id: string; name: string } | null;
  } | null;
  /** The meeting this call booked. */
  meetings?: ActivityMeeting[];
  callAttempts?: { campaign: { id: string; name: string } | null }[];
  /** The callback this call scheduled. */
  callbacks?: {
    id: string;
    scheduledAt: string;
    note: string | null;
    status: string;
  }[];
  lists?: { id: string; name: string }[];
}

export interface ActivityPage {
  data: ActivityCall[];
  total: number;
  page: number;
  totalPages: number;
}

export interface ActivitySummary {
  tabs: { all: number; outbound: number; inbound: number };
  total: number;
  connected: number;
  talkSeconds: number;
  meetingsBooked: number;
}

export interface ActivityFilterOptions {
  users: { id: string; name: string }[];
  /** The AI voice agents that placed, answered or took over these calls. */
  agents: { id: string; name: string }[];
  lines: string[];
  campaigns: { id: string; name: string }[];
  lists: { id: string; name: string }[];
  companies: string[];
  outcomes: string[];
}
