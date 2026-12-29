'use client';

import { usePathname } from 'next/navigation';
import { useCallStore } from '@/features/calls/store/call.store';
import { useTelnyxStore } from '@/features/calls/store/telnyx.store';
import {
  isLiveCallState,
  useDialerCallStore
} from '@/features/dialer/store/dialer-call.store';
import { useDialerSessionStore } from '@/features/dialer/store/dialer-session.store';
import { placeOf } from '../lib/page';

/**
 * Where the assistant goes on this page, and whether it steps aside now: a
 * call and its wrap-up have the screen to themselves, and so does a campaign
 * session.
 */
export function usePlace() {
  const pathname = usePathname();
  const onCall = useTelnyxStore((state) => !!state.activeCall);
  const wrappingUp = useCallStore((state) => state.postCallPhase);
  const campaignCall = useDialerCallStore((state) =>
    isLiveCallState(state.state)
  );
  const campaignSession = useDialerSessionStore((state) => !!state.sessionId);
  return {
    pathname,
    place: placeOf(pathname),
    aside: onCall || wrappingUp || campaignCall || campaignSession
  };
}
