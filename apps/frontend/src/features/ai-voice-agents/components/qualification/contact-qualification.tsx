'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useOrgRole } from '@ringee/frontend-shared/hooks/use-org-role';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Textarea } from '@ringee/frontend-shared/components/ui/textarea';
import { useVoiceAgentApi } from '../../api';
import { describeApiError } from '../../lib/api-error';
import type { QualificationHistory } from '../../types';
import { SELECT_CLASS } from './question-editor';

export function ContactQualification({ contactId }: { contactId: string }) {
  const t = useTranslations('aiVoiceAgents.qualification');
  const api = useVoiceAgentApi();
  const { canAccessAdminFeatures } = useOrgRole();
  const [history, setHistory] = useState<QualificationHistory[]>([]),
    [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState(false),
    [classification, setClassification] = useState(''),
    [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    void api
      .contactQualifications(contactId)
      .then((rows) => {
        if (active) setHistory(rows);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api, contactId, refresh]);
  if (!history.length) return null;
  const latest = history[0]!;
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.overrideQualification(latest.callId, classification, reason);
      setEditing(false);
      setReason('');
      setRefresh((v) => v + 1);
    } catch (e) {
      setError(describeApiError(e, t('overrideError')));
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className='space-y-4 rounded-xl border p-5'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h2 className='font-semibold'>{t('title')}</h2>
        <span className='rounded-md border px-3 py-1 text-sm font-medium'>
          {latest.result.classification} · {latest.result.score ?? t('unknown')}
        </span>
      </div>
      <p className='text-muted-foreground text-sm'>
        {t('lastQualification')}:{' '}
        {new Date(latest.qualifiedAt).toLocaleString()}
      </p>
      <p className='text-sm'>{latest.result.summary || latest.result.reason}</p>
      {latest.result.recommendedNextAction ? (
        <p className='text-sm'>
          <strong>{t('nextAction')}: </strong>
          {latest.result.recommendedNextAction}
        </p>
      ) : null}
      <dl className='grid gap-3 sm:grid-cols-2'>
        {latest.result.answers.map((a) => (
          <div key={a.questionId} className='rounded-lg border p-3'>
            <dt className='text-muted-foreground text-xs'>
              {latest.questions.find((q) => q.id === a.questionId)?.text ??
                a.questionId}
            </dt>
            <dd className='mt-1 text-sm'>
              {a.value === null
                ? t('unknown')
                : Array.isArray(a.value)
                  ? a.value.join(', ')
                  : typeof a.value === 'boolean'
                    ? a.value
                      ? t('yes')
                      : t('no')
                    : String(a.value)}
            </dd>
            {a.evidence ? (
              <dd className='text-muted-foreground mt-1 text-xs'>
                {a.evidence}
              </dd>
            ) : null}
          </div>
        ))}
      </dl>
      <p className='text-sm'>{latest.result.reason}</p>
      {canAccessAdminFeatures ? (
        <Button
          variant='outline'
          onClick={() => {
            setClassification(latest.result.classificationId);
            setEditing((v) => !v);
          }}
        >
          {t('override')}
        </Button>
      ) : null}
      {editing ? (
        <div className='space-y-3 rounded-lg border p-4'>
          <label className='block space-y-1 text-sm'>
            <span>{t('classification')}</span>
            <select
              className={SELECT_CLASS}
              value={classification}
              onChange={(e) => setClassification(e.target.value)}
            >
              {latest.classifications.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value='incomplete'>Incomplete</option>
              <option value='disqualified'>Disqualified</option>
            </select>
          </label>
          <label className='block space-y-1 text-sm'>
            <span>{t('overrideReason')}</span>
            <Textarea
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {error ? (
            <p role='alert' className='text-destructive text-sm'>
              {error}
            </p>
          ) : null}
          <Button
            disabled={saving || !reason.trim()}
            onClick={() => void save()}
          >
            {t('saveOverride')}
          </Button>
        </div>
      ) : null}
      <details>
        <summary className='cursor-pointer text-sm font-medium'>
          {t('history')} ({history.length})
        </summary>
        <div className='mt-3 space-y-3'>
          {history.map((row) => (
            <article
              key={row.callId}
              className='space-y-1 rounded-lg border p-3 text-sm'
            >
              <p>
                {row.result.classification} · {row.result.score ?? t('unknown')}{' '}
                · {new Date(row.qualifiedAt).toLocaleString()}
              </p>
              <p className='text-muted-foreground text-xs'>
                {t('version')} {row.configurationVersion}
              </p>
              <p>{row.result.summary || row.result.reason}</p>
              {row.relatedCallId ? (
                <Link
                  className='text-primary hover:underline'
                  href={`/dashboard/call/${row.relatedCallId}`}
                >
                  {t('relatedCall')}
                </Link>
              ) : null}
              {row.meetingId ? (
                <p>
                  {t('meeting')}: {t('booked')}
                </p>
              ) : null}
              {row.overrides.map((o, i) => (
                <p key={i} className='text-muted-foreground text-xs'>
                  {t('audit')}: {new Date(o.at).toLocaleString()} ·{' '}
                  {o.classificationId} · {o.reason}
                </p>
              ))}
            </article>
          ))}
        </div>
      </details>
    </section>
  );
}
