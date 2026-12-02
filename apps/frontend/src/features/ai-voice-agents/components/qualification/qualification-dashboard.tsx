'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Download } from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Input } from '@ringee/frontend-shared/components/ui/input';
import { useVoiceAgentApi } from '../../api';
import { describeApiError } from '../../lib/api-error';
import type {
  LeadQualificationConfig,
  Paginated,
  QualificationAnalytics,
  QualificationLead
} from '../../types';
import { SELECT_CLASS } from './question-editor';

export function QualificationDashboard({
  agentId,
  config
}: {
  agentId: string;
  config: LeadQualificationConfig | null;
}) {
  const t = useTranslations('aiVoiceAgents.qualification');
  const api = useVoiceAgentApi();
  const [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [classification, setClassification] = useState('');
  const [campaignId, setCampaignId] = useState(''),
    [campaigns, setCampaigns] = useState<{ id: string; name: string }[]>([]);
  const [sort, setSort] = useState('date'),
    [page, setPage] = useState(1);
  const [report, setReport] = useState<{
    query: string;
    refresh: number;
    analytics: QualificationAnalytics;
    leads: Paginated<QualificationLead>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null),
    [exporting, setExporting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    void api
      .qualificationOptions()
      .then((options) => {
        if (active) setCampaigns(options.campaigns);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);
  const query = new URLSearchParams({
    agentId,
    page: String(page),
    sort,
    limit: '20',
    ...(from ? { from: new Date(`${from}T00:00:00`).toISOString() } : {}),
    ...(to ? { to: new Date(`${to}T23:59:59.999`).toISOString() } : {}),
    ...(classification ? { classification } : {}),
    ...(campaignId ? { campaignId } : {})
  }).toString();
  useEffect(() => {
    let active = true;
    setError(null);
    void Promise.all([
      api.qualificationResults(new URLSearchParams(query)),
      api.qualificationAnalytics(new URLSearchParams(query))
    ])
      .then(([rows, metrics]) => {
        if (active) {
          setReport({ query, refresh, leads: rows, analytics: metrics });
        }
      })
      .catch((e) => {
        if (active) setError(describeApiError(e, t('loadError')));
      });
    return () => {
      active = false;
    };
  }, [api, query, refresh, t]);
  const currentReport =
    report?.query === query && report.refresh === refresh ? report : null;
  const analytics = currentReport?.analytics;
  const leads = currentReport?.leads;
  const exportCsv = async () => {
    setExporting(true);
    setError(null);
    try {
      const rows: QualificationLead[] = [];
      const exportUntil =
        new URLSearchParams(query).get('to') ?? new Date().toISOString();
      for (let n = 1; ; n++) {
        const params = new URLSearchParams(query);
        params.set('to', exportUntil);
        params.set('page', String(n));
        params.set('limit', '100');
        const result = await api.qualificationResults(params);
        if (result.total > 10000)
          throw new Error(
            'Choose a smaller date range to export at most 10,000 qualifications.'
          );
        rows.push(...result.data);
        if (n * 100 >= result.total || !result.data.length) break;
      }
      const cell = (value: unknown) => {
        const v = String(value ?? '');
        return `"${(/^[\s]*[=+\-@]/.test(v) ? "'" + v : v).replaceAll('"', '""')}"`;
      };
      const csv = [
        [
          'Contact',
          'Phone',
          'Score',
          'Classification',
          'Status',
          'Qualified at',
          'Meeting',
          'Summary'
        ],
        ...rows.map((row) => [
          row.contact?.name,
          row.contact?.phoneNumber,
          row.result?.score,
          row.result?.classification,
          row.result?.status,
          row.qualifiedAt,
          row.meetingId,
          row.result?.summary
        ])
      ]
        .map((row) => row.map(cell).join(','))
        .join('\r\n');
      const url = URL.createObjectURL(
        new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' })
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'lead-qualifications.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(describeApiError(e, t('exportError')));
    } finally {
      setExporting(false);
    }
  };
  const metrics = analytics
    ? [
        ['totalCalls', analytics.totalCalls],
        ['contactsReached', analytics.contactsReached],
        ['completed', analytics.completed],
        ['averageScore', analytics.averageScore?.toFixed(1) ?? '—'],
        ['meetingsBooked', analytics.meetingsBooked],
        ['qualificationRate', `${analytics.qualificationRate.toFixed(1)}%`],
        [
          'meetingConversionRate',
          `${analytics.meetingConversionRate.toFixed(1)}%`
        ],
        ['averageDuration', `${Math.round(analytics.averageDuration ?? 0)}s`],
        [
          'costPerQualifiedLead',
          analytics.costPerQualifiedLead === null
            ? '—'
            : `$${analytics.costPerQualifiedLead.toFixed(2)}`
        ],
        [
          'costPerBookedMeeting',
          analytics.costPerBookedMeeting === null
            ? '—'
            : `$${analytics.costPerBookedMeeting.toFixed(2)}`
        ]
      ]
    : [];
  return (
    <div className='space-y-5'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h2 className='text-lg font-semibold'>{t('analytics')}</h2>
        <div className='flex gap-2'>
          <Button variant='outline' onClick={() => setRefresh((n) => n + 1)}>
            {t('refresh')}
          </Button>
          <Button
            variant='outline'
            disabled={exporting}
            onClick={() => void exportCsv()}
          >
            <Download className='size-4' />
            {t('export')}
          </Button>
        </div>
      </div>
      <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-5'>
        <label className='space-y-1 text-sm'>
          <span>{t('from')}</span>
          <Input
            type='date'
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className='space-y-1 text-sm'>
          <span>{t('to')}</span>
          <Input
            type='date'
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className='space-y-1 text-sm'>
          <span>{t('classification')}</span>
          <select
            className={SELECT_CLASS}
            value={classification}
            onChange={(e) => {
              setClassification(e.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('all')}</option>
            {config?.classifications.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value='incomplete'>
              {config?.incompleteLabel ?? 'Incomplete'}
            </option>
            <option value='disqualified'>
              {config?.disqualifiedLabel ?? 'Disqualified'}
            </option>
          </select>
        </label>
        <label className='space-y-1 text-sm'>
          <span>{t('campaign')}</span>
          <select
            className={SELECT_CLASS}
            value={campaignId}
            onChange={(e) => {
              setCampaignId(e.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('all')}</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className='space-y-1 text-sm'>
          <span>{t('sort')}</span>
          <select
            className={SELECT_CLASS}
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
          >
            <option value='date'>{t('newest')}</option>
            <option value='score'>{t('highestScore')}</option>
          </select>
        </label>
      </div>
      {error ? (
        <p role='alert' className='text-destructive text-sm'>
          {error}
        </p>
      ) : null}
      {!currentReport && !error ? <p role='status'>{t('loading')}</p> : null}
      <div className='grid gap-3 sm:grid-cols-3 lg:grid-cols-5'>
        {metrics.map(([key, value]) => (
          <div key={key} className='rounded-lg border p-4'>
            <p className='text-muted-foreground text-xs'>
              {t(`metrics.${key}`)}
            </p>
            <p className='mt-1 text-xl font-semibold'>{value}</p>
          </div>
        ))}
      </div>
      <div className='flex flex-wrap gap-3'>
        {Array.from(
          new Set([
            ...(config?.classifications.map((c) => c.id) ?? []),
            'incomplete',
            'disqualified',
            ...(analytics?.classifications.map((c) => c.classification) ?? [])
          ])
        )
          .map((classification) => ({
            classification,
            count:
              analytics?.classifications.find(
                (c) => c.classification === classification
              )?.count ?? 0
          }))
          .map((c) => (
            <div
              key={c.classification}
              className='rounded-lg border px-4 py-3 text-sm'
            >
              {config?.classifications.find((v) => v.id === c.classification)
                ?.name ??
                (c.classification === 'incomplete'
                  ? config?.incompleteLabel
                  : c.classification === 'disqualified'
                    ? config?.disqualifiedLabel
                    : c.classification) ??
                c.classification}
              : <strong>{c.count}</strong>
            </div>
          ))}
      </div>
      <div className='overflow-x-auto rounded-lg border'>
        <table className='w-full text-left text-sm'>
          <thead className='bg-muted/40'>
            <tr>
              {[
                'contact',
                'score',
                'classification',
                'status',
                'lastQualification',
                'meeting'
              ].map((key) => (
                <th key={key} className='p-3 font-medium'>
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {leads?.data.map((row) => (
              <tr key={row.id} className='border-t'>
                <td className='p-3'>
                  {row.contact ? (
                    <Link
                      className='text-primary hover:underline'
                      href={`/dashboard/contact/${row.contact.id}`}
                    >
                      {row.contact.name || row.contact.phoneNumber}
                    </Link>
                  ) : (
                    '—'
                  )}
                </td>
                <td className='p-3'>{row.result?.score ?? '—'}</td>
                <td className='p-3'>
                  {row.result?.classification ?? t('pending')}
                </td>
                <td className='p-3'>{row.status}</td>
                <td className='p-3'>
                  {row.qualifiedAt
                    ? new Date(row.qualifiedAt).toLocaleString()
                    : '—'}
                </td>
                <td className='p-3'>{row.meetingId ? t('booked') : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {leads?.total === 0 ? (
          <p className='text-muted-foreground p-6 text-center text-sm'>
            {t('noResults')}
          </p>
        ) : null}
      </div>
      <div className='flex items-center justify-end gap-3 text-sm'>
        <Button
          variant='outline'
          disabled={page <= 1}
          onClick={() => setPage((n) => n - 1)}
        >
          {t('previous')}
        </Button>
        <span>{page}</span>
        <Button
          variant='outline'
          disabled={!leads || page * 20 >= leads.total}
          onClick={() => setPage((n) => n + 1)}
        >
          {t('next')}
        </Button>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <section className='rounded-lg border p-4'>
          <h3 className='font-medium'>{t('disqualificationReasons')}</h3>
          {analytics?.disqualificationReasons.map((v, i) => (
            <p key={i} className='mt-2 text-sm'>
              {v.reason} ({v.count})
            </p>
          ))}
        </section>
        <section className='rounded-lg border p-4'>
          <h3 className='font-medium'>{t('objections')}</h3>
          {analytics?.objections.map((v, i) => (
            <p key={i} className='mt-2 text-sm'>
              {v.objection} ({v.count})
            </p>
          ))}
        </section>
      </div>
    </div>
  );
}
