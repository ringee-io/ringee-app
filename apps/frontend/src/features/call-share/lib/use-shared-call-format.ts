'use client';

import { useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatForDisplay } from '@ringee/dialer-core/phone';
import { useEnumLabels } from '@/features/call-detail/lib/labels';
import type { SharedCallView, SharedNextStep } from '../types';

export type OutcomeTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

const OUTCOME_TONES: Record<string, OutcomeTone> = {
  meeting_booked: 'success',
  sale: 'success',
  interested: 'info',
  follow_up: 'info',
  callback_scheduled: 'warning',
  voicemail: 'danger',
  wrong_number: 'danger'
};

/**
 * How a shared call reads: in the viewer's language and time zone — the
 * person who opens a link is often somewhere else than the one who shared it.
 * Formatting runs in the browser (`next-intl` itself formats in UTC).
 */
export function useSharedCallFormat() {
  const locale = useLocale();
  const t = useTranslations('activities.sharedCall');
  const labels = useEnumLabels();

  return useMemo(() => {
    const now = new Date();
    const dayFormat = (withYear: boolean) =>
      new Intl.DateTimeFormat(locale, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        ...(withYear ? { year: 'numeric' } : {})
      });
    const stepFormat = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });

    return {
      /** "Tuesday, November 3" — the year only when it is not this one. */
      day: (iso: string) => {
        const date = new Date(iso);
        return dayFormat(date.getFullYear() !== now.getFullYear()).format(date);
      },
      /** "Pricing walkthrough · Fri, Nov 6, 1:00 PM". */
      nextStep: (step: SharedNextStep) => {
        const when = stepFormat.format(new Date(step.at));
        return step.kind === 'callback'
          ? t('callbackStep', { when })
          : t('meetingStep', {
              title: step.title || t('meetingFallback'),
              when
            });
      },
      outcomeLabel: (outcome: NonNullable<SharedCallView['outcome']>) =>
        outcome.label || labels.outcome(outcome.code) || outcome.code,
      outcomeTone: (code: string): OutcomeTone =>
        OUTCOME_TONES[code] ?? 'neutral',
      phone: (value: string | null | undefined) =>
        value ? formatForDisplay(value) : '',
      /** "English" for "en"; null when the browser cannot name it. */
      language: (code: string | null) => {
        if (!code) return null;
        try {
          return (
            new Intl.DisplayNames([locale], { type: 'language' }).of(code) ??
            null
          );
        } catch {
          return null;
        }
      }
    };
  }, [labels, locale, t]);
}

export type SharedCallFormat = ReturnType<typeof useSharedCallFormat>;
