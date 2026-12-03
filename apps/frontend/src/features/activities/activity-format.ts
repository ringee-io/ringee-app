'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useEnumLabels } from '@/features/call-detail/lib/labels';
import type { ChipTone } from '@/components/history/history-ui';
import type { HistoryFormat } from '@/components/history/history-format';
import type { ActivityCall, ActivityMeeting } from './types';

const OUTCOME_TONES: Record<string, ChipTone> = {
  meeting_booked: 'success',
  sale: 'success',
  interested: 'info',
  follow_up: 'info',
  callback_scheduled: 'warning',
  voicemail: 'danger',
  wrong_number: 'danger'
};

/** Outcomes that call for a meeting when none is booked yet. */
export const MEETING_WORTHY = new Set([
  'interested',
  'follow_up',
  'sale',
  'meeting_booked'
]);

export function isInbound(call: Pick<ActivityCall, 'direction'>): boolean {
  return call.direction === 'inbound' || call.direction === 'incoming';
}

/** The workspace number the call went through. */
export function lineOf(call: ActivityCall): string {
  return isInbound(call) ? call.toNumber : call.fromNumber;
}

/** The other side's number. */
export function theirNumber(call: ActivityCall): string {
  return isInbound(call) ? call.fromNumber : call.toNumber;
}

export function personName(
  person: {
    name?: string | null;
    firstName?: string | null;
    lastName?: string | null;
  } | null
): string {
  if (!person) return '';
  return (
    person.name?.trim() ||
    [person.firstName, person.lastName].filter(Boolean).join(' ').trim()
  );
}

/** The meeting the call booked, else the one already booked with them. */
export function meetingOf(call: ActivityCall): ActivityMeeting | null {
  return call.meetings?.[0] ?? call.contact?.meetings?.[0] ?? null;
}

/**
 * What a row and its detail say about a call: the disposition picked, else
 * the outcome; a call nobody recorded anything for says what happened to it.
 */
export function useActivityLabels(fmt: HistoryFormat) {
  const t = useTranslations('activities.history');
  const labels = useEnumLabels();

  return useMemo(() => {
    const status = (call: ActivityCall) => {
      if (isInbound(call) && !call.answeredAt && call.status !== 'ringing')
        return t('status.missed');
      return t.has(`status.${call.status}`)
        ? t(`status.${call.status}`)
        : call.status;
    };
    return {
      name: (call: ActivityCall) =>
        personName(call.contact) || fmt.phone(theirNumber(call)),
      result: (call: ActivityCall): { label: string; tone: ChipTone } => {
        if (call.outcome)
          return {
            label:
              call.dispositionName ||
              labels.outcome(call.outcome) ||
              call.outcome,
            tone: OUTCOME_TONES[call.outcome] ?? 'neutral'
          };
        if (isInbound(call) && !call.answeredAt && call.status !== 'ringing')
          return { label: t('status.missed'), tone: 'danger' };
        if (call.status === 'failed')
          return { label: t('status.failed'), tone: 'danger' };
        return { label: t('noOutcome'), tone: 'neutral' };
      },
      status,
      direction: (call: ActivityCall) =>
        isInbound(call) ? t('direction.inbound') : t('direction.outbound'),
      /** The campaign, the agent that placed it, or "Manual call". */
      source: (call: ActivityCall) =>
        call.callAttempts?.[0]?.campaign?.name ??
        (call.aiVoiceAgentCall?.agent?.name
          ? t('agentCall', { agent: call.aiVoiceAgentCall.agent.name })
          : t('manualCall')),
      lists: (call: ActivityCall) =>
        (call.lists ?? []).map((list) => list.name).join(', '),
      outcomeLabel: (value: string) => labels.outcome(value) ?? value
    };
  }, [fmt, labels, t]);
}
