'use client';

import type { ReactNode } from 'react';
import type { DialerMode } from '@/features/campaigns/types/campaign.types';

import {
  useDialerSessionStore,
  type AgentSessionStatus
} from '../store/dialer-session.store';
import {
  isLiveCallState,
  useDialerCallStore
} from '../store/dialer-call.store';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Checkbox } from '@ringee/frontend-shared/components/ui/checkbox';
import { Label } from '@ringee/frontend-shared/components/ui/label';
import { Pause, Play, Square, ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';

const STATUS_COLORS: Record<AgentSessionStatus, string> = {
  ready: 'bg-green-500',
  reserved: 'bg-yellow-500',
  dialing: 'bg-orange-500',
  in_call: 'bg-emerald-500',
  wrap_up: 'bg-purple-500',
  paused: 'bg-gray-400',
  offline: 'bg-gray-300'
};

interface Props {
  campaignName?: string;
  campaignMode?: DialerMode;
  status: AgentSessionStatus;
  /** Leave the workspace; the workspace confirms and refuses over a live call. */
  onBack: () => void;
  onPause: () => void;
  onResume: () => void;
  onEnd: () => void;
  blocked?: boolean;
  pending?: boolean;
  sessionActive?: boolean;
  children?: ReactNode;
}

export function DialerStatusBar({
  campaignName,
  campaignMode,
  status,
  onBack,
  onPause,
  onResume,
  onEnd,
  blocked = false,
  pending = false,
  sessionActive = true,
  children
}: Props) {
  const t = useTranslations('dialer.statusBar');
  const tDialer = useTranslations('dialer');
  const tWorkspace = useTranslations('dialer.workspace');
  const sessionMode = useDialerSessionStore((s) => s.dialerMode);
  const dialerMode = sessionMode ?? campaignMode;
  const closeAfterLead = useDialerSessionStore((s) => s.closeAfterLead);
  const setCloseAfterLead = useDialerSessionStore((s) => s.setCloseAfterLead);
  // The leg itself, not only the session status: ending or pausing the
  // session under a call that is still up strands it without a hang-up button
  // and hands its lead to the queue while someone is on the line.
  const callLive = useDialerCallStore((s) => isLiveCallState(s.state));
  const onCall = callLive || status === 'in_call' || status === 'dialing';

  return (
    <footer className='bg-card flex min-h-[68px] shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t px-4 py-3'>
      <div className='flex min-w-0 flex-1 items-center gap-3'>
        <Button
          variant='outline'
          size='icon'
          className='size-11 shrink-0 cursor-pointer rounded-lg'
          disabled={onCall || blocked}
          onClick={onBack}
          aria-label={onCall ? t('backDisabled') : t('back')}
          title={onCall ? t('backDisabled') : t('back')}
        >
          <ArrowLeft className='size-4' />
        </Button>
        <div className='min-w-0'>
          <h1 className='truncate text-sm font-semibold'>
            {campaignName || tWorkspace('title')}
          </h1>
          <div className='text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs'>
            <span className='inline-flex items-center gap-1.5'>
              <span
                className={`size-1.5 shrink-0 rounded-full ${STATUS_COLORS[status]}`}
              />
              {!sessionActive
                ? tWorkspace('ready')
                : status === 'reserved' && dialerMode === 'preview'
                  ? tDialer('softphone.ready')
                  : t(`statuses.${status}`)}
            </span>
            {dialerMode ? (
              <>
                <span aria-hidden>·</span>
                <span>
                  {tDialer(
                    dialerMode === 'preview'
                      ? 'previewDialer'
                      : 'progressiveDialer'
                  )}
                </span>
              </>
            ) : null}
          </div>
        </div>
      </div>
      <div className='flex flex-wrap items-center justify-end gap-2 max-sm:w-full'>
        {sessionActive && dialerMode === 'progressive' ? (
          <Label
            htmlFor='close-after-lead'
            className='text-muted-foreground mr-2 flex min-h-11 cursor-pointer items-center gap-2 text-xs font-normal max-sm:mr-0 max-sm:w-full'
          >
            <Checkbox
              id='close-after-lead'
              checked={closeAfterLead}
              disabled={pending}
              onCheckedChange={(checked) => setCloseAfterLead(checked === true)}
            />
            {t('closeAfterLead')}
          </Label>
        ) : null}
        {sessionActive ? (
          <>
            <Button
              variant='outline'
              className='h-11 cursor-pointer text-xs'
              onClick={status === 'paused' ? onResume : onPause}
              disabled={onCall || blocked}
            >
              {status === 'paused' ? (
                <Play className='size-3.5' />
              ) : (
                <Pause className='size-3.5' />
              )}
              {status === 'paused' ? t('resume') : t('pause')}
            </Button>
            <Button
              variant='ghost'
              className='text-muted-foreground h-11 cursor-pointer text-xs'
              onClick={onEnd}
              disabled={onCall || blocked}
              title={onCall ? t('endDisabled') : undefined}
            >
              <Square className='size-3.5' />
              {t('endSession')}
            </Button>
          </>
        ) : null}
        {children}
      </div>
    </footer>
  );
}
