'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ChevronRight } from 'lucide-react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { useOrgRole } from '@ringee/frontend-shared/hooks/use-org-role';
import {
  DrawerEdge,
  useDrawerExit
} from '@ringee/frontend-shared/components/ui/side-drawer';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@ringee/frontend-shared/components/ui/table';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { DateRangeButton } from '@/components/history/date-range-popover';
import {
  FiltersButton,
  type FilterField
} from '@/components/history/filters-popover';
import {
  ALL_DATES,
  presetRange,
  rangeInstants,
  todayBounds,
  ymd
} from '@/components/history/history-dates';
import { layerOpen } from '@/components/history/history-drawer';
import { useHistoryFormat } from '@/components/history/history-format';
import {
  ActiveFilters,
  HistoryEmpty,
  HistoryError,
  HistoryFooter,
  HistoryHeader,
  HistoryMetrics,
  HistoryPanel,
  HistorySearch,
  HistorySkeleton,
  HistorySort,
  HistoryTabs,
  RefreshButton,
  StatusChip,
  TwoLines
} from '@/components/history/history-ui';
import {
  useHistoryOptions,
  useHistoryPage
} from '@/components/history/use-history-data';
import {
  useHistoryView,
  type HistoryView
} from '@/components/history/use-history-view';
import { useRightEdge } from '@/components/history/use-right-edge';
import { personName } from '@/features/activities/activity-format';
import { useCallbackLabels } from '../callback-format';
import type {
  CallbackFilterOptions,
  CallbackPage,
  CallbackRecord,
  CallbackSummary
} from '../types';
import { CallbackDrawer } from './callback-drawer';
import { CancelCallbackDialog } from './cancel-callback-dialog';

type Tab = 'all' | 'overdue' | 'today' | 'upcoming' | 'completed';
type Sort = 'next' | 'latest';

const TABS: readonly Tab[] = [
  'all',
  'overdue',
  'today',
  'upcoming',
  'completed'
];
const SORTS: readonly Sort[] = ['next', 'latest'];
const FILTER_KEYS = [
  'userId',
  'agentId',
  'line',
  'campaignId',
  'listId',
  'company',
  'status'
] as const;

/** A first visit opens on this week, what is still to call first. */
const DEFAULTS = (): HistoryView<Tab, Sort> => ({
  range: presetRange('week', new Date()),
  q: '',
  filters: {},
  filterLabels: {},
  tab: 'all',
  page: 1,
  size: 5,
  sort: 'next'
});

/** The viewer's clock, for their own today: set on the client, then every 30 seconds. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

const totalOf = (page: unknown) => (page as CallbackPage).meta?.total ?? 0;

/**
 * Callbacks: every promised call the viewer may see — an org member only
 * their own, which the server decides — still to call first. A range, a
 * search, filters and tabs (overdue, today, upcoming, completed) narrow it;
 * the counts above cover every result, and a row opens its detail on the
 * right, where a waiting callback can be cancelled.
 */
export function CallbacksView() {
  const t = useTranslations('calls.callbacks.page');
  const tCommon = useTranslations('common.history');
  const fmt = useHistoryFormat();
  const label = useCallbackLabels(fmt);
  const api = useApi();
  const router = useRouter();
  const { hasOrg, isOrgAdmin, isOrgMember } = useOrgRole();
  const seesTeam = hasOrg && isOrgAdmin;
  const now = useNow();
  const today = ymd(now);

  const { view, update, ready } = useHistoryView({
    kind: 'callbacks',
    defaults: DEFAULTS,
    tabs: TABS,
    sorts: SORTS
  });

  const filters = useMemo(() => {
    const params = new URLSearchParams();
    const { dateFrom, dateTo } = rangeInstants(view.range);
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    if (view.q.trim()) params.set('search', view.q.trim());
    for (const key of FILTER_KEYS) {
      const value = view.filters[key];
      if (value) params.set(key, value);
    }
    if (view.tab !== 'all') params.set('bucket', view.tab);
    // "Today" is the viewer's own day; only the browser knows where that is.
    const day = todayBounds(new Date(`${today}T12:00:00`));
    params.set('dayStart', day.dayStart);
    params.set('dayEnd', day.dayEnd);
    return params;
  }, [today, view]);
  const summaryPath = `/callbacks/summary?${filters}`;
  const listPath = useMemo(() => {
    const params = new URLSearchParams(filters);
    params.set('page', String(view.page));
    params.set('limit', String(view.size));
    params.set('sort', view.sort);
    params.set('include', 'context');
    return `/callbacks?${params}`;
  }, [filters, view.page, view.size, view.sort]);

  const page = useHistoryPage<CallbackRecord, CallbackSummary>({
    enabled: ready,
    listPath,
    summaryPath,
    totalOf
  });

  const options = useHistoryOptions<CallbackFilterOptions>(
    `/callbacks/filter-options?${new URLSearchParams(
      Object.entries(rangeInstants(view.range)).filter(([, v]) => v) as [
        string,
        string
      ][]
    )}`
  );

  // ── The detail on the right ────────────────────────────────
  const [selected, setSelected] = useState<CallbackRecord | null>(null);
  const [cancelling, setCancelling] = useState<CallbackRecord | null>(null);
  const [pendingPick, setPendingPick] = useState<'first' | 'last' | null>(null);
  // A link's lookup (`?callback=`) still in flight loses to whatever the
  // person does first: opening a row, closing the detail, changing the view.
  const linkLookup = useRef(0);
  const open = useCallback((callback: CallbackRecord) => {
    linkLookup.current++;
    setSelected(callback);
  }, []);
  const close = useCallback(() => {
    linkLookup.current++;
    setSelected(null);
  }, []);
  useRightEdge(!!selected, close);
  const panel = useDrawerExit(selected);

  // The detail follows the list's fresher copy of its callback.
  useEffect(() => {
    if (page.phase !== 'ready') return;
    setSelected((current) =>
      current
        ? (page.rows.find((row) => row.id === current.id) ?? current)
        : current
    );
  }, [page.phase, page.rows]);

  useEffect(() => {
    if (!pendingPick || page.phase !== 'ready') return;
    const row =
      pendingPick === 'first' ? page.rows[0] : page.rows[page.rows.length - 1];
    setPendingPick(null);
    if (row) setSelected(row);
  }, [page.phase, page.rows, pendingPick]);

  useEffect(() => {
    if (page.phase !== 'ready') return;
    const pages = Math.max(1, Math.ceil(page.total / view.size));
    if (view.page > pages) update({ page: pages });
  }, [page.phase, page.total, update, view.page, view.size]);

  const index = selected
    ? page.rows.findIndex((row) => row.id === selected.id)
    : -1;
  const position =
    index >= 0 && page.phase === 'ready'
      ? { index: (view.page - 1) * view.size + index + 1, total: page.total }
      : null;
  const pages = Math.max(1, Math.ceil(page.total / view.size));
  const previous =
    index > 0
      ? () => setSelected(page.rows[index - 1]!)
      : index === 0 && view.page > 1
        ? () => {
            setPendingPick('last');
            update({ page: view.page - 1 });
          }
        : null;
  const next =
    index >= 0 && index < page.rows.length - 1
      ? () => setSelected(page.rows[index + 1]!)
      : index >= 0 && view.page < pages
        ? () => {
            setPendingPick('first');
            update({ page: view.page + 1 });
          }
        : null;

  const change = useCallback(
    (patch: Partial<HistoryView<Tab, Sort>>) => {
      close();
      update(patch);
    },
    [close, update]
  );
  const reset = useCallback(() => change(DEFAULTS()), [change]);

  useEffect(() => {
    if (!selected || cancelling) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (layerOpen()) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cancelling, close, selected]);

  // ── A link from another screen: `?callback=<id>` ────────────
  const linked = useRef(false);
  useEffect(() => {
    if (!ready || linked.current) return;
    linked.current = true;
    const url = new URL(window.location.href);
    const callbackId = url.searchParams.get('callback');
    if (!callbackId) return;
    url.searchParams.delete('callback');
    window.history.replaceState(null, '', url.toString());
    change({ ...DEFAULTS(), range: ALL_DATES });
    const lookup = ++linkLookup.current;
    api
      .get<CallbackPage>(
        `/callbacks?callbackId=${encodeURIComponent(callbackId)}&include=context&limit=1`
      )
      .then((found) => {
        if (lookup !== linkLookup.current) return;
        if (found.data[0]) setSelected(found.data[0]);
        else toast.error(t('toasts.notFound'));
      })
      .catch(() => {
        if (lookup === linkLookup.current) toast.error(t('toasts.notFound'));
      });
  }, [api, change, ready, t]);

  // ── Filters ─────────────────────────────────────────────────
  // Who places the callback: AI voice agents schedule and make callbacks as
  // people do, and are measured the same way — the counts above follow this
  // filter too.
  const agents = options.data?.agents ?? [];
  const agentLabel = (value: string) =>
    value === 'none'
      ? t('filters.peopleOnly')
      : value === 'any'
        ? t('filters.anyAgent')
        : (view.filterLabels.agentId ?? value);
  const fields: FilterField[] = [
    ...(seesTeam
      ? [
          {
            key: 'userId',
            label: t('filters.user'),
            anyLabel: t('filters.allUsers'),
            options: (options.data?.users ?? []).map((user) => ({
              value: user.id,
              label: user.name || tCommon('unnamedUser')
            }))
          }
        ]
      : []),
    ...(agents.length || view.filters.agentId
      ? [
          {
            key: 'agentId',
            label: t('filters.agent'),
            anyLabel: t('filters.allAgents'),
            options: [
              { value: 'none', label: t('filters.peopleOnly') },
              { value: 'any', label: t('filters.anyAgent') },
              ...agents.map((agent) => ({
                value: agent.id,
                label: agent.name
              }))
            ]
          }
        ]
      : []),
    {
      key: 'line',
      label: isOrgMember ? t('filters.myLine') : t('filters.line'),
      anyLabel: t('filters.allLines'),
      options: (options.data?.lines ?? []).map((line) => ({
        value: line,
        label: fmt.phone(line)
      }))
    },
    {
      key: 'campaignId',
      label: t('filters.campaign'),
      anyLabel: t('filters.allCampaigns'),
      options: (options.data?.campaigns ?? []).map((campaign) => ({
        value: campaign.id,
        label: campaign.name
      }))
    },
    {
      key: 'listId',
      label: t('filters.list'),
      anyLabel: t('filters.allLists'),
      options: (options.data?.lists ?? []).map((list) => ({
        value: list.id,
        label: list.name
      }))
    },
    {
      key: 'company',
      label: t('filters.company'),
      anyLabel: t('filters.allCompanies'),
      options: (options.data?.companies ?? []).map((company) => ({
        value: company,
        label: company
      }))
    },
    {
      key: 'status',
      label: t('filters.status'),
      anyLabel: t('filters.allStatuses'),
      options: (options.data?.statuses ?? []).map((status) => ({
        value: status,
        label: label.statusLabel(status)
      }))
    }
  ];
  const fieldLabel = (key: string) =>
    fields.find((field) => field.key === key)?.label ?? key;

  const chips = [
    ...(view.q.trim()
      ? [{ key: 'q', label: tCommon('chips.search', { value: view.q.trim() }) }]
      : []),
    ...Object.entries(view.filters)
      .filter(([key, value]) => value && fields.some((f) => f.key === key))
      .map(([key, value]) => ({
        key,
        label: `${fieldLabel(key)}: ${
          key === 'line'
            ? fmt.phone(value)
            : key === 'status'
              ? label.statusLabel(value)
              : key === 'agentId'
                ? agentLabel(value)
                : (view.filterLabels[key] ?? value)
        }`
      })),
    ...(view.tab !== 'all'
      ? [{ key: 'tab', label: t(`tabs.${view.tab}`) }]
      : [])
  ];

  const removeChip = (key: string) => {
    if (key === 'q') return change({ q: '' });
    if (key === 'tab') return change({ tab: 'all' });
    const nextFilters = { ...view.filters };
    const nextLabels = { ...view.filterLabels };
    delete nextFilters[key];
    delete nextLabels[key];
    change({ filters: nextFilters, filterLabels: nextLabels });
  };

  const summary = page.summary;
  const loading = page.phase !== 'ready';
  const scopeNote = seesTeam
    ? t('scope.team', { zone: fmt.zone })
    : isOrgMember
      ? t('scope.mine', { zone: fmt.zone })
      : t('scope.personal', { zone: fmt.zone });

  return (
    <div className='grid min-w-0 gap-[18px] text-[12.8px]'>
      <HistoryHeader title={t('title')} description={t('description')} />

      <HistoryMetrics
        label={t('metrics.label')}
        loading={loading}
        items={[
          { label: t('metrics.total'), value: summary?.total ?? 0 },
          { label: t('metrics.overdue'), value: summary?.overdue ?? 0 },
          { label: t('metrics.today'), value: summary?.today ?? 0 },
          { label: t('metrics.upcoming'), value: summary?.upcoming ?? 0 }
        ]}
      />

      <div className='flex flex-wrap items-center gap-2'>
        <HistorySearch value={view.q} onChange={(q) => change({ q })} />
        <DateRangeButton
          value={view.range}
          onApply={(range) => change({ range })}
        />
        <FiltersButton
          title={t('filters.title')}
          fields={fields}
          values={view.filters}
          labels={view.filterLabels}
          status={options.status}
          scopeNote={
            isOrgMember
              ? tCommon('filters.onlyYours')
              : tCommon('filters.acrossWorkspace')
          }
          onOpen={() => options.load()}
          onRetry={options.retry}
          onApply={(values, labels) =>
            change({ filters: values, filterLabels: labels })
          }
        />
        <RefreshButton
          onClick={page.reload}
          disabled={page.phase === 'loading'}
        />
      </div>

      <ActiveFilters chips={chips} onRemove={removeChip} onClear={reset} />

      <HistoryPanel
        head={
          <>
            <HistoryTabs
              value={view.tab}
              onChange={(tab) => change({ tab })}
              loading={loading}
              tabs={TABS.map((tab) => ({
                value: tab,
                label: t(`tabs.${tab}`),
                count: summary ? summary.tabs[tab] : null
              }))}
            />
            <HistorySort
              value={view.sort}
              onChange={(sort) => change({ sort })}
              options={SORTS.map((sort) => ({
                value: sort,
                label: t(`sort.${sort}`)
              }))}
            />
          </>
        }
        footer={
          <HistoryFooter
            phase={page.phase}
            total={page.total}
            page={view.page}
            size={view.size}
            onPage={(next) => update({ page: next })}
            onSize={(size) => change({ size })}
            rangeLabel={(values) => t('results', values)}
          />
        }
      >
        {page.phase === 'loading' ? (
          <HistorySkeleton />
        ) : page.phase === 'error' ? (
          <HistoryError title={t('states.error')} onRetry={page.reload} />
        ) : page.rows.length === 0 ? (
          <HistoryEmpty title={t('states.empty')} onReset={reset} />
        ) : (
          <Table className='table-fixed'>
            <TableHeader>
              <TableRow className='hover:bg-transparent'>
                <TableHead
                  className={cn(
                    'px-3 text-xs font-medium',
                    seesTeam ? 'w-[23%]' : 'w-[26%]'
                  )}
                >
                  {t('columns.contact')}
                </TableHead>
                <TableHead
                  className={cn(
                    'px-3 text-xs font-medium',
                    seesTeam ? 'w-[25%]' : 'w-[30%]'
                  )}
                >
                  {t('columns.scheduled')}
                </TableHead>
                <TableHead className='w-[16%] px-3 text-xs font-medium'>
                  {t('columns.status')}
                </TableHead>
                <TableHead
                  className={cn(
                    'px-3 text-xs font-medium',
                    seesTeam && 'w-[20%]'
                  )}
                >
                  {t('columns.source')}
                </TableHead>
                {seesTeam ? (
                  <TableHead className='px-3 text-xs font-medium'>
                    {t('columns.user')}
                  </TableHead>
                ) : null}
                <TableHead className='w-10 px-1'>
                  <span className='sr-only'>{t('columns.details')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.rows.map((callback) => {
                const status = label.status(callback);
                const name = label.name(callback);
                return (
                  <TableRow
                    key={callback.id}
                    onClick={() => open(callback)}
                    data-state={
                      selected?.id === callback.id ? 'selected' : undefined
                    }
                    className={cn(
                      'cursor-pointer',
                      selected?.id === callback.id && 'bg-muted/65'
                    )}
                  >
                    <TableCell className='px-3 py-[13px]'>
                      <button
                        type='button'
                        onClick={(event) => {
                          event.stopPropagation();
                          open(callback);
                        }}
                        title={fmt.phone(callback.contact.phoneNumber)}
                        aria-label={t('openCallback', { name })}
                        className='focus-visible:ring-ring/50 w-full min-w-0 rounded-sm text-left outline-none focus-visible:ring-[3px]'
                      >
                        <TwoLines
                          strong
                          main={name}
                          sub={callback.contact.company}
                        />
                      </button>
                    </TableCell>
                    <TableCell className='px-3'>
                      <TwoLines
                        main={
                          <span className='font-medium'>
                            {fmt.when(new Date(callback.scheduledAt))}
                          </span>
                        }
                        sub={callback.note}
                      />
                    </TableCell>
                    <TableCell className='px-3'>
                      <StatusChip tone={status.tone}>{status.label}</StatusChip>
                    </TableCell>
                    <TableCell className='px-3'>
                      <TwoLines
                        main={label.source(callback)}
                        sub={label.lists(callback)}
                      />
                    </TableCell>
                    {seesTeam ? (
                      <TableCell className='truncate px-3 text-xs'>
                        {personName(callback.user) || '—'}
                      </TableCell>
                    ) : null}
                    <TableCell className='px-1'>
                      <span
                        aria-hidden
                        className='text-muted-foreground grid size-[30px] place-items-center'
                      >
                        <ChevronRight className='size-[15px]' />
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </HistoryPanel>

      <p className='text-muted-foreground text-xs'>{scopeNote}</p>

      {panel.shown ? (
        <DrawerEdge leaving={panel.leaving} className='w-[420px]'>
          <CallbackDrawer
            key={panel.shown.id}
            callback={panel.shown}
            fmt={fmt}
            position={position}
            onPrevious={previous}
            onNext={next}
            onClose={close}
            onViewActivity={(callId) =>
              router.push(
                `/dashboard/activities?activity=${encodeURIComponent(callId)}`
              )
            }
            onCancel={() => setCancelling(panel.shown)}
          />
        </DrawerEdge>
      ) : null}

      {cancelling ? (
        <CancelCallbackDialog
          callback={cancelling}
          name={label.name(cancelling)}
          fmt={fmt}
          onClose={() => setCancelling(null)}
          onCancelled={(updated) => {
            setCancelling(null);
            setSelected((current) =>
              current?.id === updated.id ? updated : current
            );
            page.reload();
          }}
        />
      ) : null}
    </div>
  );
}
