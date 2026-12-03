'use client';

import type { ReactNode } from 'react';
import type { DialerMode } from '@/features/campaigns/types/campaign.types';
import { useTranslations } from 'next-intl';
import { Headphones, Loader2, Play } from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Card, CardContent } from '@ringee/frontend-shared/components/ui/card';
import { cn } from '@ringee/frontend-shared/lib/utils';

/**
 * "Ready to start dialing?" — the one step between a campaign and its calling
 * session. The workspace shows it before a session runs; the Call page shows
 * it under the campaign it is about to call. The button waits for the phone
 * line: a session started before the line registers would be handed a lead it
 * cannot dial, and pause on the spot.
 */
export function SessionStartCard({
  onStart,
  starting = false,
  lineReady,
  error,
  shortcut,
  className,
  campaignName,
  dialerMode
}: {
  onStart: () => void;
  starting?: boolean;
  lineReady: boolean;
  error?: string | null;
  /** The key that presses the button, and how it is shown on it. */
  shortcut?: { key: string; hint: ReactNode };
  className?: string;
  campaignName?: string;
  dialerMode?: DialerMode;
}) {
  const t = useTranslations('dialer.workspace');
  const tWorkspace = useTranslations('calls.workspace');
  const tModes = useTranslations('campaigns.modes');
  const tCallStatus = useTranslations('calls.activeCallStatus');
  const waiting = starting || !lineReady;

  return (
    <Card className={cn('w-full max-w-2xl gap-0 py-0 shadow-sm', className)}>
      <CardContent className='flex flex-col items-start p-6 sm:p-8'>
        <div className='mb-4 flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400'>
          <Headphones className='size-4' />
          {campaignName || t('title')}
        </div>
        <h2 className='text-2xl font-semibold tracking-tight'>{t('ready')}</h2>
        <p className='text-muted-foreground mt-2 max-w-lg text-sm leading-relaxed'>
          {tWorkspace('keepContext')}
        </p>
        <p className='text-muted-foreground mt-3 max-w-lg text-sm leading-relaxed'>
          {t('description')}
        </p>
        {dialerMode ? (
          <div className='mt-6 w-full border-y py-4'>
            <p className='text-sm font-medium'>{tModes(dialerMode)}</p>
            <p className='text-muted-foreground mt-1 text-xs'>
              {tModes(`${dialerMode}Hint`)}
            </p>
          </div>
        ) : null}
        {error && (
          <p className='text-destructive mt-4 max-w-sm text-center text-sm'>
            {error}
          </p>
        )}
        <Button
          className='mt-6 ml-auto min-h-11 cursor-pointer bg-emerald-700 text-white hover:bg-emerald-800'
          size='lg'
          onClick={onStart}
          disabled={waiting}
          aria-keyshortcuts={shortcut?.key}
        >
          {waiting ? (
            <Loader2 className='mr-2 h-5 w-5 animate-spin' />
          ) : (
            <Play className='mr-2 h-5 w-5' />
          )}
          {starting
            ? t('starting')
            : lineReady
              ? t('start')
              : tCallStatus('connecting')}
          {shortcut && !waiting ? shortcut.hint : null}
        </Button>
      </CardContent>
    </Card>
  );
}
