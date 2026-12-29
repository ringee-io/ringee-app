'use client';

import { createElement, useMemo, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { formatForDisplay } from '@ringee/dialer-core/phone';
import { useEnumLabels } from '@/features/call-detail/lib/labels';
import { dateText, isSameDay, theirTime, timeText } from '../lib/format';
import { stepKey } from '../lib/steps';
import type { CardContact, Step } from '../types';

const bold = (chunks: ReactNode) =>
  createElement('b', { className: 'text-foreground font-medium' }, chunks);

/** A name the workspace gave an outcome is said as it was written. */
const isCode = (value: string) => /^[a-z]+(_[a-z]+)*$/.test(value);

/**
 * How the assistant says things: moments in the person's own time zone, people
 * by their name or their number, and steps in plain words.
 */
export function useWords() {
  const t = useTranslations('assistant');
  const labels = useEnumLabels();

  return useMemo(() => {
    // Dates go in the language of the texts beside them.
    const zone = { locale: t('locale') };
    const time = (at: string) => timeText(new Date(at), zone);
    const date = (at: string) => dateText(new Date(at), new Date(), zone);
    const isToday = (at: string) => isSameDay(new Date(at), new Date(), zone);
    const when = (at: string) => t('when', { date: date(at), time: time(at) });
    /** Only the time when it is today, as people say it. */
    const moment = (at: string) => (isToday(at) ? time(at) : when(at));

    /** A contact without a name is known by its number. */
    const named = (name: string) =>
      /^\+\d{6,}$/.test(name) ? formatForDisplay(name) : name;
    const who = (
      contact: CardContact | null,
      phoneNumber: string | null = null
    ) =>
      named(contact?.name ?? contact?.phoneNumber ?? phoneNumber ?? '') ||
      t('cards.someone');

    const outcome = (value: string) =>
      (isCode(value) && labels.outcome(value)) || value;

    const stepValues = (step: Step) => ({
      name: named(step.facts.name ?? ''),
      company: step.facts.company ?? '',
      count: step.facts.count ?? 0,
      at: step.facts.at ? moment(step.facts.at) : '',
      outcome: outcome(step.facts.outcome ?? '')
    });

    return {
      time,
      date,
      when,
      moment,
      isToday,
      who,
      named,
      /** Their clock at that moment, when it does not read like ours. */
      there: (at: string, timeZone: string | null | undefined) => {
        const theirs = theirTime(new Date(at), timeZone, zone);
        return theirs ? t('theirTime', theirs) : null;
      },
      outcome,
      agentOutcome: (value: string) => labels.agentOutcome(value) ?? value,
      step: (step: Step): ReactNode =>
        t.rich(
          stepKey(step, (key) => t.has(key)),
          { ...stepValues(step), b: (chunks) => bold(chunks) }
        ),
      plainStep: (step: Step): string =>
        t.markup(
          stepKey(step, (key) => t.has(key)),
          { ...stepValues(step), b: (chunks) => chunks }
        )
    };
  }, [labels, t]);
}
