'use client';

import { useTranslations } from 'next-intl';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import {
  DrawerFacts,
  DrawerNote,
  DrawerRelated,
  DrawerSection,
  HistoryDrawerShell
} from '@/components/history/history-drawer';
import type { HistoryFormat } from '@/components/history/history-format';
import { StatusChip } from '@/components/history/history-ui';
import { personName } from '@/features/activities/activity-format';
import {
  callbackLine,
  isCancellable,
  useCallbackLabels
} from '../callback-format';
import type { CallbackRecord } from '../types';

/**
 * One callback, on the right, with the list behind it: when, who answers for
 * it and from which number, the note, who it is with, where it came from,
 * the conversation that led to it, and — while it is still waiting — the
 * way to cancel it.
 */
export function CallbackDrawer({
  callback,
  fmt,
  now,
  position,
  onPrevious,
  onNext,
  onClose,
  onViewActivity,
  onCancel
}: {
  callback: CallbackRecord;
  fmt: HistoryFormat;
  now: Date;
  position: { index: number; total: number } | null;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
  onClose: () => void;
  onViewActivity: (callId: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('calls.callbacks.page.detail');
  const label = useCallbackLabels(fmt);
  const status = label.status(callback, now);
  const at = new Date(callback.scheduledAt);
  const line = callbackLine(callback);

  return (
    <HistoryDrawerShell
      id='callback-detail'
      eyebrow={t('eyebrow')}
      title={label.name(callback)}
      subtitle={callback.contact.company}
      recordId={callback.id}
      meta={
        <>
          <StatusChip tone={status.tone}>{status.label}</StatusChip>
          <span className='text-muted-foreground'>{fmt.whenLong(at)}</span>
        </>
      }
      position={position}
      onPrevious={onPrevious}
      onNext={onNext}
      onClose={onClose}
    >
      <DrawerSection label={t('schedule')}>
        <DrawerFacts
          items={[
            { label: t('when'), value: fmt.whenLong(at) },
            { label: t('timeZone'), value: fmt.zone },
            { label: t('responsible'), value: personName(callback.user) },
            {
              label: t('line'),
              value: line ? fmt.phone(line) : '',
              mono: true
            }
          ]}
        />
      </DrawerSection>

      <DrawerSection label={t('note')}>
        <DrawerNote>{callback.note?.trim() || t('noNote')}</DrawerNote>
      </DrawerSection>

      <DrawerSection label={t('contact')}>
        <DrawerFacts
          items={[
            {
              label: t('phone'),
              value: fmt.phone(callback.contact.phoneNumber),
              mono: true
            },
            {
              label: t('email'),
              value: callback.contact.email || t('noEmail')
            }
          ]}
        />
      </DrawerSection>

      <DrawerSection label={t('source')}>
        <DrawerFacts
          items={[
            { label: t('campaign'), value: label.source(callback) },
            { label: t('list'), value: label.lists(callback) }
          ]}
        />
      </DrawerSection>

      {callback.call ? (
        <DrawerSection label={t('originalActivity')}>
          <DrawerRelated
            title={t('originalActivityHint')}
            action={
              <Button
                type='button'
                variant='outline'
                onClick={() => onViewActivity(callback.call!.id)}
              >
                {t('viewActivity')}
                <ArrowUpRight />
              </Button>
            }
          />
        </DrawerSection>
      ) : null}

      {isCancellable(callback) ? (
        <DrawerSection label={t('manage')}>
          <div>
            <Button type='button' variant='outline' onClick={onCancel}>
              {t('cancel')}
            </Button>
          </div>
        </DrawerSection>
      ) : null}

      <DrawerSection label={t('recordId')}>
        <p className='text-muted-foreground font-mono text-xs [overflow-wrap:anywhere]'>
          {callback.id}
        </p>
      </DrawerSection>
    </HistoryDrawerShell>
  );
}
