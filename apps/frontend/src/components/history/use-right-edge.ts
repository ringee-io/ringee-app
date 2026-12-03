'use client';

import { useEffect, useRef } from 'react';
import { useVoiceAgentsRail } from '@/features/ai-voice-agents/automations/store';
import { useDialerStore } from '@/features/calls/store/dialer.store';

/**
 * The right edge holds one auxiliary surface at a time: a history drawer
 * opening closes the quick dialer and the AI rail, and either of them opening
 * closes the drawer. Closing the quick dialer only hides its keypad, so a call
 * never ends because a drawer opened. `close` must be stable.
 */
export function useRightEdge(open: boolean, close: () => void) {
  const quickDial = useDialerStore((state) => state.quickDial);
  const setQuickDial = useDialerStore((state) => state.setQuickDial);
  const railOpen = useVoiceAgentsRail((state) => state.open);
  const setRailOpen = useVoiceAgentsRail((state) => state.setOpen);

  useEffect(() => {
    if (!open) return;
    if (useDialerStore.getState().quickDial) setQuickDial(false);
    if (useVoiceAgentsRail.getState().open) setRailOpen(false);
  }, [open, setQuickDial, setRailOpen]);

  const edge = useRef({ quickDial, railOpen });
  useEffect(() => {
    const opened =
      (quickDial && !edge.current.quickDial) ||
      (railOpen && !edge.current.railOpen);
    edge.current = { quickDial, railOpen };
    if (opened) close();
  }, [quickDial, railOpen, close]);
}
