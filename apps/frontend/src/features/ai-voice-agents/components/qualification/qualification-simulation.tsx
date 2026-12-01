'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Input } from '@ringee/frontend-shared/components/ui/input';
import { Textarea } from '@ringee/frontend-shared/components/ui/textarea';
import { useVoiceAgentApi } from '../../api';
import { describeApiError } from '../../lib/api-error';
import type {
  LeadQualificationConfig,
  QualificationSimulation as SimulationResult
} from '../../types';
import { SELECT_CLASS } from './question-editor';

/** Uses the backend scorer. A sample never touches calls, contacts or calendars. */
export function QualificationSimulation({
  config
}: {
  config: LeadQualificationConfig;
}) {
  const t = useTranslations('aiVoiceAgents.qualification');
  const api = useVoiceAgentApi();
  const [values, setValues] = useState<Record<string, string | string[]>>({});
  const [semantic, setSemantic] = useState<Record<string, string>>({});
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let active = true;
    setResult(null);
    setError(null);
    setLoading(true);
    const timer = setTimeout(() => {
      const answers = config.questions
        .filter((q) => q.enabled)
        .map((q) => {
          const raw = values[q.id];
          const value =
            raw === undefined || raw === ''
              ? null
              : q.answerType === 'yes_no'
                ? raw === 'true'
                  ? true
                  : raw === 'false'
                    ? false
                    : null
                : ['number', 'currency'].includes(q.answerType)
                  ? typeof raw === 'string' && Number.isFinite(Number(raw))
                    ? Number(raw)
                    : null
                  : q.answerType === 'single_selection'
                    ? typeof raw === 'string' && q.options.includes(raw)
                      ? raw
                      : null
                    : q.answerType === 'multiple_selection'
                      ? Array.isArray(raw) &&
                        raw.every((v) => q.options.includes(v))
                        ? raw
                        : null
                      : typeof raw === 'string'
                        ? raw
                        : null;
          return {
            questionId: q.id,
            value,
            confidence: value === null ? 'unknown' : 'confirmed',
            evidence:
              value === null ? '' : 'Sample answer supplied for simulation.',
            semantic: q.rules
              .filter((r) => r.operator === 'semantic')
              .map((r) => ({
                ruleId: r.id,
                matches:
                  semantic[r.id] === undefined || semantic[r.id] === ''
                    ? null
                    : semantic[r.id] === 'true',
                evidence: semantic[r.id] ? 'Sample semantic evaluation.' : ''
              }))
          };
        });
      setLoading(true);
      void api
        .simulateQualification(config, answers)
        .then((value) => {
          if (active) {
            setResult(value);
            setError(null);
          }
        })
        .catch((e) => {
          if (active) {
            setResult(null);
            setError(describeApiError(e, t('simulationError')));
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, config, values, semantic, t]);
  return (
    <section className='space-y-4 rounded-lg border p-4'>
      <div>
        <h3 className='font-medium'>{t('simulation')}</h3>
        <p className='text-muted-foreground text-sm'>{t('simulationHint')}</p>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        {config.questions
          .filter((q) => q.enabled)
          .map((q) => (
            <div key={q.id} className='space-y-2'>
              <label className='block space-y-1 text-sm'>
                <span>{q.text}</span>
                {q.answerType === 'yes_no' ||
                q.answerType === 'single_selection' ? (
                  <select
                    className={SELECT_CLASS}
                    aria-label={q.text}
                    value={String(values[q.id] ?? '')}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, [q.id]: e.target.value }))
                    }
                  >
                    <option value=''>{t('unknown')}</option>
                    {q.answerType === 'yes_no' ? (
                      <>
                        <option value='true'>{t('yes')}</option>
                        <option value='false'>{t('no')}</option>
                      </>
                    ) : (
                      q.options.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))
                    )}
                  </select>
                ) : q.answerType === 'multiple_selection' ? (
                  <select
                    multiple
                    aria-label={q.text}
                    className={`${SELECT_CLASS} h-24`}
                    value={
                      Array.isArray(values[q.id])
                        ? (values[q.id] as string[])
                        : []
                    }
                    onChange={(e) =>
                      setValues((v) => ({
                        ...v,
                        [q.id]: Array.from(
                          e.target.selectedOptions,
                          (o) => o.value
                        )
                      }))
                    }
                  >
                    {q.options.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                ) : q.answerType === 'long_text' ? (
                  <Textarea
                    aria-label={q.text}
                    value={String(values[q.id] ?? '')}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, [q.id]: e.target.value }))
                    }
                  />
                ) : (
                  <Input
                    type={
                      ['number', 'currency'].includes(q.answerType)
                        ? 'number'
                        : q.answerType === 'date'
                          ? 'date'
                          : q.answerType === 'email'
                            ? 'email'
                            : 'text'
                    }
                    aria-label={q.text}
                    value={String(values[q.id] ?? '')}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, [q.id]: e.target.value }))
                    }
                  />
                )}
              </label>
              {q.rules
                .filter((r) => r.operator === 'semantic')
                .map((r) => (
                  <label key={r.id} className='block space-y-1 text-sm'>
                    <span>{r.description}</span>
                    <select
                      className={SELECT_CLASS}
                      aria-label={r.description}
                      value={semantic[r.id] ?? ''}
                      onChange={(e) =>
                        setSemantic((v) => ({ ...v, [r.id]: e.target.value }))
                      }
                    >
                      <option value=''>{t('unknown')}</option>
                      <option value='true'>{t('conditionMet')}</option>
                      <option value='false'>{t('conditionNotMet')}</option>
                    </select>
                  </label>
                ))}
            </div>
          ))}
      </div>
      <div
        aria-live='polite'
        aria-busy={loading}
        className='bg-muted/40 rounded-lg p-4'
      >
        {error ? (
          <p role='alert' className='text-destructive text-sm'>
            {error}
          </p>
        ) : result ? (
          <div className='space-y-2'>
            <p className='text-xl font-semibold'>
              {result.result.classification} ·{' '}
              {result.result.score === null
                ? t('unknown')
                : `${result.result.score}/100`}
            </p>
            <p className='text-muted-foreground text-sm'>
              {result.result.reason}
            </p>
            <p className='text-sm'>
              {t('meetingPreview')}:{' '}
              {result.meetingEligible ? t('allowed') : t('notAllowed')}
            </p>
            <p className='text-sm'>
              {t('actionPreview')}:{' '}
              {result.actions
                .map((a) => t(`actionTypes.${a.type}`))
                .join(', ') || t('none')}
            </p>
            <details className='text-sm'>
              <summary className='cursor-pointer font-medium'>
                {t('analysisPreview')}
              </summary>
              <dl className='mt-3 space-y-3'>
                {result.result.answers.map((a) => (
                  <div key={a.questionId}>
                    <dt className='font-medium'>
                      {config.questions.find((q) => q.id === a.questionId)
                        ?.text ?? a.questionId}
                    </dt>
                    <dd>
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
                    <dd className='text-muted-foreground text-xs'>
                      {a.evidence || t('unknown')}
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
            <p className='text-muted-foreground text-xs'>
              {t('missing')}:{' '}
              {result.result.missingQuestionIds
                .map(
                  (id) => config.questions.find((q) => q.id === id)?.text ?? id
                )
                .join(' · ') || t('none')}
            </p>
          </div>
        ) : (
          <p className='text-muted-foreground text-sm'>{t('calculating')}</p>
        )}
      </div>
    </section>
  );
}
