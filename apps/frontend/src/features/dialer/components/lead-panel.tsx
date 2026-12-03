'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useDialerLeadStore } from '../store/dialer-lead.store';
import { useDialerAttemptStore } from '../store/dialer-attempt.store';
import { useDialerSessionStore } from '../store/dialer-session.store';
import { Separator } from '@ringee/frontend-shared/components/ui/separator';
import { Clock, Users, Network, History } from 'lucide-react';
import { InCallContactInfo } from '@/features/calls/components/in-call-contact-info';
import { useTranslations } from 'next-intl';

/** `not_interested` → `Not interested`, for a code with no configured label. */
function humanize(code: string): string {
  const spaced = code.replace(/[_-]+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * Who the agent is calling: the facts that decide how to open, the company,
 * and every earlier attempt. The script has the middle column to itself.
 */
export function LeadPanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const t = useTranslations('dialer.lead');
  const currentLead = useDialerLeadStore((s) => s.currentLead);
  const status = useDialerSessionStore((s) => s.status);
  const awaitingEvents = useDialerSessionStore((s) => s.awaitingEvents);
  const waitingReason = useDialerSessionStore((s) => s.waitingReason);
  const dialBlocked = useDialerSessionStore((s) => s.dialBlocked);
  const dispositions = useDialerAttemptStore((s) => s.availableDispositions);
  const outcomeLabel = (code: string) =>
    dispositions.find((d) => d.code === code)?.label ?? humanize(code);

  if (!currentLead) {
    return (
      <div className='flex h-full flex-col items-center justify-center p-6 text-center'>
        <Users className='text-muted-foreground mb-3 h-10 w-10' />
        <h3 className='font-semibold'>
          {t(
            awaitingEvents
              ? 'connecting'
              : dialBlocked
                ? 'dialBlocked'
                : status === 'paused'
                  ? 'paused'
                  : (waitingReason ?? 'waiting')
          )}
        </h3>
        <p className='text-muted-foreground mt-1 text-sm'>
          {dialBlocked && !awaitingEvents
            ? dialBlocked.message
            : t(
                awaitingEvents
                  ? 'connectingDescription'
                  : status === 'paused'
                    ? 'pausedDescription'
                    : waitingReason
                      ? `${waitingReason}Description`
                      : 'waitingDescription'
              )}
        </p>
      </div>
    );
  }

  const { contact, history, attempts, metadata } = currentLead;
  const custom = toRecord(metadata);
  const lastAttempt = history.reduce<(typeof history)[number] | null>(
    (latest, h) =>
      !latest || h.attemptNumber > latest.attemptNumber ? h : latest,
    null
  );

  return (
    <div className='flex min-h-0 flex-col'>
      <div className='flex flex-wrap gap-1.5 px-4 pt-4'>
        <LocalTimeChip timezone={contact.timezone} />
        <span className='bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs'>
          <Clock className='size-3' />
          {t('attempt', { number: attempts + 1 })}
        </span>
        {lastAttempt ? (
          <span className='bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs'>
            <History className='size-3' />
            {t('lastOutcome', {
              outcome: lastAttempt.dispositionCode
                ? outcomeLabel(lastAttempt.dispositionCode)
                : t('noDisposition')
            })}
          </span>
        ) : null}
      </div>
      <InCallContactInfo
        key={contact.id}
        contactId={contact.id}
        refreshKey={refreshKey}
        showActivities
      />
      <div className='px-4 pb-4'>
        {/* Whatever the enrichment or the import brought that has no column. */}
        {Object.keys(custom).length > 0 && (
          <LeadSection title={t('sections.custom')} show>
            <dl className='space-y-1.5 text-sm'>
              {Object.entries(custom).map(([key, value]) => (
                <div key={key} className='flex items-start gap-2'>
                  <Network className='text-muted-foreground mt-0.5 h-4 w-4 shrink-0' />
                  <dt className='text-muted-foreground shrink-0'>{key}:</dt>
                  <dd className='min-w-0 break-words'>{formatValue(value)}</dd>
                </div>
              ))}
            </dl>
          </LeadSection>
        )}

        {/* Call History */}
        <Separator className='my-4' />
        <div>
          <h3 className='mb-2 text-sm font-semibold'>
            {t('previousAttempts')}
          </h3>
          {history.length === 0 ? (
            <p className='text-muted-foreground text-sm'>{t('noAttempts')}</p>
          ) : (
            <div className='space-y-2'>
              {history.map((h, i) => (
                <div key={i} className='rounded-md border px-3 py-2 text-sm'>
                  <div className='flex items-center justify-between'>
                    <span className='font-medium'>
                      {t('attempt', { number: h.attemptNumber })}
                    </span>
                    {h.durationSec != null && (
                      <span className='text-muted-foreground text-xs'>
                        {h.durationSec}s
                      </span>
                    )}
                  </div>
                  <div className='text-muted-foreground mt-1 text-xs'>
                    {h.dispositionCode
                      ? outcomeLabel(h.dispositionCode)
                      : t('noDisposition')}
                    {h.endedAt && (
                      <> &middot; {new Date(h.endedAt).toLocaleDateString()}</>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A titled block of lead facts. `show` is passed rather than inferred from the
 * children: every row is a React element by the time it gets here, so "is this
 * section empty" can only be answered from the values themselves.
 */
function LeadSection({
  title,
  show,
  children
}: {
  title: string;
  show: boolean;
  children: ReactNode;
}) {
  if (!show) return null;

  return (
    <>
      <Separator className='my-4' />
      <div className='space-y-2'>
        <h3 className='text-muted-foreground text-xs font-semibold tracking-wide uppercase'>
          {title}
        </h3>
        {children}
      </div>
    </>
  );
}

/** The lead's local time as a compact chip for the header row. */
function LocalTimeChip({ timezone }: { timezone: string | null }) {
  const t = useTranslations('dialer.lead');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!timezone) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [timezone]);

  if (!timezone) return null;

  let time: string;
  try {
    time = new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: timezone
    }).format(now);
  } catch {
    return null;
  }

  return (
    <span
      className='inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-300'
      title={timezone}
    >
      <Clock className='h-3 w-3' />
      {t('localTimeShort', { time })}
    </span>
  );
}

/** Only a flat object is renderable as key/value rows; anything else is noise. */
function toRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      ([, v]) => v !== null && v !== undefined && v !== ''
    )
  );
}

function formatValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}
