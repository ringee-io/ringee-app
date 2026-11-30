'use client';

import { create } from 'zustand';
import type { DialerMode } from '@/features/campaigns/types/campaign.types';

export type AgentSessionStatus =
  | 'ready'
  | 'reserved'
  | 'dialing'
  | 'in_call'
  | 'wrap_up'
  | 'paused'
  | 'offline';

interface SessionStats {
  callsAttempted: number;
  callsConnected: number;
  totalTalkSec: number;
}

interface DialerSessionState {
  sessionId: string | null;
  /**
   * When the server (re)started this session. An agent has one session row per
   * campaign, so a dialer opened again in another tab reuses the same id — this
   * is what tells this tab's session apart from that one.
   */
  startedAt: string | null;
  awaitingEvents: boolean;
  dialBlocked: { reason: string; message: string } | null;
  waitingReason:
    | 'outside_calling_window'
    | 'lead_local_schedule'
    | 'no_eligible_leads'
    | 'agent_busy'
    | null;
  campaignId: string | null;
  /** How the campaign dials — the backend returns it when the session starts. */
  dialerMode: DialerMode | null;
  status: AgentSessionStatus;
  stats: SessionStats;
  /**
   * The agent asked to stop after the lead in hand. Held here rather than sent
   * ahead: the server acts on it when the disposition arrives, so ticking and
   * un-ticking the box mid-call costs nothing.
   */
  closeAfterLead: boolean;

  setSession: (
    sessionId: string,
    campaignId: string,
    dialerMode: DialerMode | null,
    startedAt: string | null,
    awaitingEvents?: boolean
  ) => void;
  setStatus: (status: AgentSessionStatus) => void;
  setAwaitingEvents: (awaiting: boolean) => void;
  setDialBlocked: (blocked: DialerSessionState['dialBlocked']) => void;
  setWaitingReason: (reason: DialerSessionState['waitingReason']) => void;
  setStats: (stats: SessionStats) => void;
  setCloseAfterLead: (closeAfterLead: boolean) => void;
  clear: () => void;
}

const initialState = {
  sessionId: null as string | null,
  startedAt: null as string | null,
  awaitingEvents: false,
  dialBlocked: null as DialerSessionState['dialBlocked'],
  waitingReason: null as DialerSessionState['waitingReason'],
  campaignId: null as string | null,
  dialerMode: null as DialerMode | null,
  status: 'offline' as AgentSessionStatus,
  stats: { callsAttempted: 0, callsConnected: 0, totalTalkSec: 0 },
  closeAfterLead: false
};

export const useDialerSessionStore = create<DialerSessionState>((set) => ({
  ...initialState,

  setSession: (
    sessionId,
    campaignId,
    dialerMode,
    startedAt,
    awaitingEvents = false
  ) =>
    set({
      ...initialState,
      sessionId,
      campaignId,
      dialerMode,
      startedAt,
      awaitingEvents,
      status: awaitingEvents ? 'offline' : 'ready'
    }),

  setStatus: (status) =>
    set({
      status,
      ...(['reserved', 'dialing', 'in_call'].includes(status)
        ? { dialBlocked: null }
        : {})
    }),
  setAwaitingEvents: (awaitingEvents) => set({ awaitingEvents }),
  setDialBlocked: (dialBlocked) => set({ dialBlocked }),
  setWaitingReason: (waitingReason) => set({ waitingReason }),

  setStats: (stats) => set({ stats }),

  setCloseAfterLead: (closeAfterLead) => set({ closeAfterLead }),

  clear: () => set(initialState)
}));
