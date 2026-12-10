'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ChevronRight, PhoneIncoming, PhoneOutgoing } from 'lucide-react';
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
  rangeInstants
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
import { isInbound, personName, useActivityLabels } from '../activity-format';
import type {
  ActivityCall,
  ActivityFilterOptions,
  ActivityPage,
  ActivitySummary
} from '../types';
import { ActivityDrawer } from './activity-drawer';

type Tab = 'all' | 'outbound' | 'inbound';
type Sort = 'newest' | 'oldest';

const TABS: readonly Tab[] = ['all', 'outbound', 'inbound'];
const SORTS: readonly Sort[] = ['newest', 'oldest'];
const FILTER_KEYS = [
  'userId',
  'agentId',
  'line',
  'campaignId',
  'listId',
  'company',
  'outcome'
] as const;

/** A first visit opens on the last seven days, five rows a page. */
const DEFAULTS = (): HistoryView<Tab, Sort> => ({
  range: presetRange('last7', new Date()),
  q: '',
  filters: {},
  filterLabels: {},
  tab: 'all',
  page: 1,
  size: 5,
  sort: 'newest'
});

/** The filters the API reads, without the page. */
function filterParams(view: HistoryView<Tab, Sort>): URLSearchParams {
  const params = new URLSearchParams();
  const { dateFrom, dateTo } = rangeInstants(view.range);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);
  if (view.q.trim()) params.set('search', view.q.trim());
  for (const key of FILTER_KEYS) {
    const value = view.filters[key];
    if (value) params.set(key, value);
  }
  if (view.tab !== 'all') params.set('direction', view.tab);
  return params;
}

const totalOf = (page: unknown) => (page as ActivityPage).total ?? 0;

/**
 * Activities: every call of the workspace the viewer may see — an org member
 * only their own, which the server decides — with the context to follow
 * through. A range, a search, filters and quick tabs narrow it; the counts
 * above cover every result, and a row opens its detail on the right.
 */
export function ActivitiesView() {
  const t = useTranslations('activities.history');
  const tCommon = useTranslations('common.history');
  const fmt = useHistoryFormat();
  const label = useActivityLabels(fmt);
  const api = useApi();
  const router = useRouter();
  const { hasOrg, isOrgAdmin, isOrgMember } = useOrgRole();
  const seesTeam = hasOrg && isOrgAdmin;

  const { view, update, ready } = useHistoryView({
    kind: 'activities',
    defaults: DEFAULTS,
    tabs: TABS,
    sorts: SORTS
  });

  const filters = useMemo(() => filterParams(view), [view]);
  const summaryPath = `/telephony/calls/summary?${filters}`;
  const listPath = useMemo(() => {
    const params = new URLSearchParams(filters);
    params.set('page', String(view.page));
    params.set('limit', String(view.size));
    params.set('orderBy', 'createdAt');
    params.set('sortDirection', view.sort === 'oldest' ? 'asc' : 'desc');
    params.set('include', 'activity');
    return `/telephony/calls?${params}`;
  }, [filters, view.page, view.size, view.sort]);

  const page = useHistoryPage<ActivityCall, ActivitySummary>({
    enabled: ready,
    listPath,
    summaryPath,
    totalOf
  });

  const optionsRange = rangeInstants(view.range);
  const options = useHistoryOptions<ActivityFilterOptions>(
    `/telephony/calls/filter-options?${new URLSearchParams(
      Object.entries(optionsRange).filter(([, v]) => v) as [string, string][]
    )}`
  );

  // ── The detail on the right ────────────────────────────────
  const [selected, setSelected] = useState<ActivityCall | null>(null);
  const [pendingPick, setPendingPick] = useState<'first' | 'last' | null>(null);
  // A link's lookup (`?activity=`) still in flight loses to whatever the
  // person does first: opening a row, closing the detail, changing the view.
  const linkLookup = useRef(0);
  const open = useCallback((call: ActivityCall) => {
    linkLookup.current++;
    setSelected(call);
  }, []);
  const close = useCallback(() => {
    linkLookup.current++;
    setSelected(null);
  }, []);
  useRightEdge(!!selected, close);
  const panel = useDrawerExit(selected);

  // A page the drawer walked into opens on its first or last row.
  useEffect(() => {
    if (!pendingPick || page.phase !== 'ready') return;
    const row =
      pendingPick === 'first' ? page.rows[0] : page.rows[page.rows.length - 1];
    setPendingPick(null);
    if (row) setSelected(row);
  }, [page.phase, page.rows, pendingPick]);

  // A filter change past the last page lands on the last one there is.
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

  /** Any change but a page closes the detail: its row may be gone. */
  const change = useCallback(
    (patch: Partial<HistoryView<Tab, Sort>>) => {
      close();
      update(patch);
    },
    [close, update]
  );
  const reset = useCallback(() => change(DEFAULTS()), [change]);

  // Escape closes the detail, unless a layer over it takes the key.
  useEffect(() => {
    if (!selected) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (layerOpen()) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, selected]);

  // ── A link from another screen: `?activity=<call id>` ───────
  const linked = useRef(false);
  useEffect(() => {
    if (!ready || linked.current) return;
    linked.current = true;
    const url = new URL(window.location.href);
    const callId = url.searchParams.get('activity');
    if (!callId) return;
    url.searchParams.delete('activity');
    window.history.replaceState(null, '', url.toString());
    change({ ...DEFAULTS(), range: ALL_DATES });
    const lookup = ++linkLookup.current;
    api
      .get<ActivityPage>(
        `/telephony/calls?callId=${encodeURIComponent(callId)}&include=activity&limit=1`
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
  // Who handled the call: AI voice agents work the same calls people do, and
  // are measured the same way — the counts above follow this filter too.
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
      key: 'outcome',
      label: t('filters.outcome'),
      anyLabel: t('filters.allOutcomes'),
      options: (options.data?.outcomes ?? [])
        .map((outcome) => ({
          value: outcome,
          label: label.outcomeLabel(outcome)
        }))
        .sort((a, b) => a.label.localeCompare(b.label))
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
            : key === 'outcome'
              ? label.outcomeLabel(value)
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

  const openMeetings = (query: string) =>
    router.push(`/dashboard/meetings?${query}`);

  return (
    <div className='grid min-w-0 gap-[18px] text-[12.8px]'>
      <HistoryHeader title={t('title')} description={t('description')} />

      <HistoryMetrics
        label={t('metrics.label')}
        loading={loading}
        items={[
          { label: t('metrics.total'), value: summary?.total ?? 0 },
          { label: t('metrics.connected'), value: summary?.connected ?? 0 },
          {
            label: t('metrics.talkTime'),
            value: fmt.talkTime(summary?.talkSeconds ?? 0)
          },
          {
            label: t('metrics.meetingsBooked'),
            value: summary?.meetingsBooked ?? 0
          }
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
                    seesTeam ? 'w-[19%]' : 'w-[21%]'
                  )}
                >
                  {t('columns.call')}
                </TableHead>
                <TableHead
                  className={cn(
                    'px-3 text-xs font-medium',
                    seesTeam ? 'w-[18%]' : 'w-[19%]'
                  )}
                >
                  {t('columns.outcome')}
                </TableHead>
                <TableHead
                  className={cn(
                    'px-3 text-xs font-medium',
                    seesTeam ? 'w-[18%]' : 'w-[22%]'
                  )}
                >
                  {t('columns.source')}
                </TableHead>
                {seesTeam ? (
                  <TableHead className='w-[13%] px-3 text-xs font-medium'>
                    {t('columns.user')}
                  </TableHead>
                ) : null}
                <TableHead className='px-3 text-xs font-medium'>
                  {t('columns.duration')}
                </TableHead>
                <TableHead className='w-10 px-1'>
                  <span className='sr-only'>{t('columns.details')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.rows.map((call) => {
                const result = label.result(call);
                const name = label.name(call);
                const DirectionIcon = isInbound(call)
                  ? PhoneIncoming
                  : PhoneOutgoing;
                return (
                  <TableRow
                    key={call.id}
                    onClick={() => open(call)}
                    data-state={
                      selected?.id === call.id ? 'selected' : undefined
                    }
                    className={cn(
                      'cursor-pointer',
                      selected?.id === call.id && 'bg-muted/65'
                    )}
                  >
                    <TableCell className='px-3 py-[13px]'>
                      <button
                        type='button'
                        onClick={(event) => {
                          event.stopPropagation();
                          open(call);
                        }}
                        title={fmt.phone(call.contact?.phoneNumber)}
                        aria-label={t('openActivity', { name })}
                        className='focus-visible:ring-ring/50 w-full min-w-0 rounded-sm text-left outline-none focus-visible:ring-[3px]'
                      >
                        <TwoLines
                          strong
                          main={name}
                          sub={call.contact?.company}
                        />
                      </button>
                    </TableCell>
                    <TableCell className='px-3'>
                      <TwoLines
                        main={
                          <span className='flex items-center gap-1.5'>
                            <DirectionIcon className='text-muted-foreground size-[13px] shrink-0' />
                            {label.direction(call)}
                          </span>
                        }
                        sub={fmt.when(new Date(call.createdAt))}
                      />
                    </TableCell>
                    <TableCell className='px-3'>
                      <StatusChip tone={result.tone} title={result.label}>
                        {result.label}
                      </StatusChip>
                    </TableCell>
                    <TableCell className='px-3'>
                      <TwoLines
                        main={label.source(call)}
                        sub={label.lists(call)}
                      />
                    </TableCell>
                    {seesTeam ? (
                      <TableCell className='truncate px-3 text-xs'>
                        {personName(call.user) || '—'}
                      </TableCell>
                    ) : null}
                    <TableCell className='text-muted-foreground px-3 font-mono text-xs tabular-nums'>
                      {fmt.duration(call.durationSeconds)}
                    </TableCell>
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
          <ActivityDrawer
            key={panel.shown.id}
            call={panel.shown}
            fmt={fmt}
            position={position}
            onPrevious={previous}
            onNext={next}
            onClose={close}
            onViewMeeting={(id) =>
              openMeetings(`meeting=${encodeURIComponent(id)}`)
            }
            onScheduleMeeting={(call) =>
              openMeetings(
                `book=${encodeURIComponent(call.contact!.id)}&call=${encodeURIComponent(call.id)}`
              )
            }
            onViewCallback={(id) =>
              router.push(
                `/dashboard/callbacks?callback=${encodeURIComponent(id)}`
              )
            }
          />
        </DrawerEdge>
      ) : null}
    </div>
  );
}
