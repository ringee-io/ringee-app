'use client';

import { useTranslations } from 'next-intl';
import { ArrowUpRight, CalendarPlus } from 'lucide-react';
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
import { ShareCallButton } from '@/features/call-share/components/share-call-button';
import {
  MEETING_WORTHY,
  isInbound,
  lineOf,
  meetingOf,
  personName,
  theirNumber,
  useActivityLabels
} from '../activity-format';
import type { ActivityCall } from '../types';

/**
 * One call, on the right, with the list behind it: when and between which
 * numbers, what came of it and the notes, who it was with, where it came
 * from, and what it led to — the meeting (or the way to book one) and the
 * callback.
 */
export function ActivityDrawer({
  call,
  fmt,
  position,
  onPrevious,
  onNext,
  onClose,
  onViewMeeting,
  onScheduleMeeting,
  onViewCallback
}: {
  call: ActivityCall;
  fmt: HistoryFormat;
  position: { index: number; total: number } | null;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
  onClose: () => void;
  onViewMeeting: (meetingId: string) => void;
  onScheduleMeeting: (call: ActivityCall) => void;
  onViewCallback: (callbackId: string) => void;
}) {
  const t = useTranslations('activities.history.detail');
  const label = useActivityLabels(fmt);
  const result = label.result(call);
  const at = new Date(call.createdAt);
  const inbound = isInbound(call);
  const meeting = meetingOf(call);
  const callback = call.callbacks?.[0] ?? null;
  const owner = personName(call.user);

  return (
    <HistoryDrawerShell
      id='activity-detail'
      eyebrow={t('eyebrow')}
      title={label.name(call)}
      subtitle={call.contact?.company}
      actions={
        <ShareCallButton
          callId={call.id}
          kicker={[label.name(call), call.contact?.company]
            .filter(Boolean)
            .join(' · ')}
        />
      }
      recordId={call.id}
      meta={
        <>
          <StatusChip tone={result.tone}>{result.label}</StatusChip>
          <span className='text-muted-foreground'>
            {`${label.direction(call)} · ${fmt.duration(call.durationSeconds)}`}
          </span>
        </>
      }
      position={position}
      onPrevious={onPrevious}
      onNext={onNext}
      onClose={onClose}
    >
      <DrawerSection label={t('call')}>
        <DrawerFacts
          items={[
            {
              label: t('when'),
              value: `${fmt.whenLong(at)} · ${fmt.zoneName}`
            },
            { label: t('status'), value: label.status(call) },
            {
              label: t('from'),
              value: fmt.phone(inbound ? theirNumber(call) : lineOf(call)),
              mono: true
            },
            {
              label: t('to'),
              value: fmt.phone(inbound ? lineOf(call) : theirNumber(call)),
              mono: true
            },
            { label: t('user'), value: owner }
          ]}
        />
      </DrawerSection>

      <DrawerSection label={t('outcomeAndNotes')}>
        <div>
          <StatusChip tone={result.tone}>{result.label}</StatusChip>
        </div>
        <DrawerNote>{call.outcomeNote?.trim() || t('noNotes')}</DrawerNote>
      </DrawerSection>

      <DrawerSection label={t('contact')}>
        <DrawerFacts
          items={[
            {
              label: t('phone'),
              value: fmt.phone(call.contact?.phoneNumber ?? theirNumber(call)),
              mono: true
            },
            {
              label: t('email'),
              value: call.contact?.email || t('noEmail')
            }
          ]}
        />
      </DrawerSection>

      <DrawerSection label={t('source')}>
        <DrawerFacts
          items={[
            { label: t('campaign'), value: label.source(call) },
            { label: t('list'), value: label.lists(call) }
          ]}
        />
      </DrawerSection>

      {meeting ? (
        <DrawerSection label={t('meeting')}>
          <DrawerRelated
            title={meeting.title || t('meetingUntitled')}
            text={t('meetingWhen', {
              when: fmt.when(new Date(meeting.scheduledAt)),
              minutes: meeting.duration
            })}
            action={
              <Button
                type='button'
                variant='outline'
                onClick={() => onViewMeeting(meeting.id)}
              >
                {t('viewMeeting')}
                <ArrowUpRight />
              </Button>
            }
          />
        </DrawerSection>
      ) : call.outcome && MEETING_WORTHY.has(call.outcome) && call.contact ? (
        <DrawerSection label={t('nextStep')}>
          <DrawerRelated
            title={t('noMeetingYet')}
            text={t('noMeetingHint')}
            action={
              <Button
                type='button'
                variant='outline'
                onClick={() => onScheduleMeeting(call)}
              >
                <CalendarPlus />
                {t('scheduleMeeting')}
              </Button>
            }
          />
        </DrawerSection>
      ) : null}

      {callback ? (
        <DrawerSection label={t('callback')}>
          <DrawerRelated
            title={fmt.whenLong(new Date(callback.scheduledAt))}
            text={callback.note}
            action={
              <Button
                type='button'
                variant='outline'
                onClick={() => onViewCallback(callback.id)}
              >
                {t('viewCallback')}
                <ArrowUpRight />
              </Button>
            }
          />
        </DrawerSection>
      ) : null}

      <DrawerSection label={t('recordId')}>
        <p className='text-muted-foreground font-mono text-xs [overflow-wrap:anywhere]'>
          {call.id}
        </p>
      </DrawerSection>
    </HistoryDrawerShell>
  );
}
