'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type { ChipTone } from '@/components/history/history-ui';
import type { HistoryFormat } from '@/components/history/history-format';
import { personName } from '@/features/activities/activity-format';
import type { CallbackRecord, CallbackStatus } from './types';

/** A person may cancel it: it is still waiting, and no agent is placing it. */
export function isCancellable(callback: Pick<CallbackRecord, 'status'>) {
  return callback.status === 'scheduled' || callback.status === 'due';
}

/** The workspace number of the call it came from. */
export function callbackLine(callback: CallbackRecord): string | null {
  const call = callback.call;
  if (!call) return null;
  return call.direction === 'inbound' || call.direction === 'incoming'
    ? call.toNumber
    : call.fromNumber;
}

/**
 * What a callback's row and detail say. A callback the server listed as
 * overdue — still to call and past its time on the server's clock, as the
 * overdue tab counts it (CALL-016) — reads "Overdue" (amber) whatever the
 * worker has marked yet; the rest say their status.
 */
export function useCallbackLabels(fmt: HistoryFormat) {
  const t = useTranslations('calls.callbacks.page');

  return useMemo(() => {
    const statusLabel = (status: CallbackStatus | string) =>
      t.has(`statuses.${status}`) ? t(`statuses.${status}`) : status;
    return {
      name: (callback: CallbackRecord) =>
        personName(callback.contact) || fmt.phone(callback.contact.phoneNumber),
      status: (callback: CallbackRecord): { label: string; tone: ChipTone } => {
        if (callback.overdue && callback.status !== 'in_progress')
          return { label: statusLabel('due'), tone: 'warning' };
        const tone: ChipTone =
          callback.status === 'due' || callback.status === 'in_progress'
            ? 'warning'
            : callback.status === 'completed'
              ? 'success'
              : callback.status === 'missed'
                ? 'danger'
                : 'neutral';
        return { label: statusLabel(callback.status), tone };
      },
      statusLabel,
      source: (callback: CallbackRecord) =>
        callback.campaignLead?.campaign.name ?? t('manualCallback'),
      lists: (callback: CallbackRecord) =>
        (callback.lists ?? []).map((list) => list.name).join(', ')
    };
  }, [fmt, t]);
}
