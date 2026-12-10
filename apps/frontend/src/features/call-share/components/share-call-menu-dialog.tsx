'use client';

import type { RefObject } from 'react';
import { useCallShare } from '../hooks/use-call-share';
import { ShareCallDialog } from './share-call-dialog';

/**
 * «Share call» from a call list's row menu (CALL-017). A list renders a menu
 * on every row, so nothing loads until one is chosen: mount this when the
 * item is picked, with a new `key` for each opening, and the dialog reads the
 * link afresh — the call's detail may have changed it since.
 */
export function ShareCallMenuDialog({
  callId,
  kicker,
  open,
  onOpenChange,
  returnFocusRef
}: {
  callId: string;
  /** Whose call this is, for the dialog's header. */
  kicker: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The row's menu button: it gets the focus back on close. */
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const share = useCallShare(callId);
  return (
    <ShareCallDialog
      open={open}
      onOpenChange={onOpenChange}
      callId={callId}
      kicker={kicker}
      share={share}
      returnFocusRef={returnFocusRef}
    />
  );
}
