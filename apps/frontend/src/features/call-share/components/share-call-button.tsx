'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Share } from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { useCallShare } from '../hooks/use-call-share';
import { ShareCallDialog } from './share-call-dialog';

/**
 * «Share» in a call's detail — the Activities drawer, the call detail screen
 * (CALL-017). While a link is live it reads «Shared», with a green dot, and
 * opens the same dialog to manage it.
 */
export function ShareCallButton({
  callId,
  kicker,
  className
}: {
  callId: string;
  /** Whose call this is, for the dialog's header. */
  kicker: string;
  /** Sizes it to the toolbar it sits in; the drawer header's by default. */
  className?: string;
}) {
  const t = useTranslations('activities.share');
  const share = useCallShare(callId);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const live = !!share.state?.link;

  return (
    <>
      <Button
        ref={opener}
        type='button'
        variant='outline'
        className={cn(
          'mr-[5px] h-[30px] gap-1.5 px-2.5 text-[13px] has-[>svg]:px-2.5',
          className,
          live && 'border-emerald-400/45 dark:border-emerald-400/45'
        )}
        onClick={() => setOpen(true)}
        aria-label={live ? t('sharedAria') : t('buttonAria')}
      >
        {live ? (
          <span
            aria-hidden
            className='size-1.5 rounded-full bg-emerald-400 shadow-[0_0_0_3px_rgba(0,188,125,0.15)]'
          />
        ) : (
          <Share className='size-3.5' />
        )}
        {live ? t('shared') : t('button')}
      </Button>
      <ShareCallDialog
        open={open}
        onOpenChange={setOpen}
        callId={callId}
        kicker={kicker}
        share={share}
        returnFocusRef={opener}
      />
    </>
  );
}
