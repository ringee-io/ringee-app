'use client';

import { useCallback, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { useEnumLabels } from '@/features/call-detail/lib/labels';
// The module itself, not the feature barrel: the barrel pulls in the settings
// pane, and this page only needs the dot.
import { DispositionSwatch } from '@/features/dispositions/components/disposition-swatch';
import type {
  ContactListDisposition,
  ContactListDispositionBreakdown
} from '../types';

/**
 * How a disposition is named on a list: the workspace's own name, an outcome's
 * translated label, or what the list says about a contact it has no
 * disposition for.
 */
export function useDispositionLabel() {
  const t = useTranslations('lists.dispositions');
  const labels = useEnumLabels();
  return useCallback(
    (disposition: ContactListDisposition): string => {
      switch (disposition.kind) {
        case 'disposition':
          return (
            disposition.label ??
            labels.outcome(disposition.outcome) ??
            t('other')
          );
        case 'outcome':
          return labels.outcome(disposition.outcome) ?? t('other');
        case 'not_called':
          return t('notCalled');
        case 'teammate':
          return t('teammate');
        default:
          return t('noDisposition');
      }
    },
    [labels, t]
  );
}

/**
 * A disposition's own color; a hollow ring for a contact nobody has called;
 * grey for everything else that was called.
 */
function DispositionDot({
  disposition
}: {
  disposition: ContactListDisposition;
}) {
  if (disposition.kind === 'not_called')
    return <DispositionSwatch color={null} />;
  if (disposition.kind === 'disposition' && disposition.color) {
    return <DispositionSwatch color={disposition.color} />;
  }
  return (
    <span
      aria-hidden
      className='bg-muted-foreground/40 inline-block size-3 shrink-0 rounded-full'
    />
  );
}

/** Where a contact stands in the list, as its row shows it. */
export function DispositionCell({
  disposition
}: {
  disposition: ContactListDisposition;
}) {
  const labelOf = useDispositionLabel();
  return (
    <span
      className={cn(
        'inline-flex max-w-[12rem] items-center gap-2 text-sm',
        disposition.kind === 'not_called' && 'text-muted-foreground'
      )}
    >
      <DispositionDot disposition={disposition} />
      <span className='truncate'>{labelOf(disposition)}</span>
    </span>
  );
}

function Tile({
  label,
  count,
  active,
  onClick,
  dot
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
  dot?: ReactNode;
}) {
  return (
    <button
      type='button'
      aria-pressed={active}
      onClick={onClick}
      title={label}
      className={cn(
        'focus-visible:ring-ring flex w-32 min-w-0 shrink-0 flex-col gap-1.5 rounded-lg border p-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none sm:w-auto',
        active
          ? 'border-primary bg-primary/5'
          : 'bg-muted/60 hover:bg-muted border-transparent'
      )}
    >
      <span className='text-[22px] leading-none font-bold tabular-nums'>
        {count}
      </span>
      <span className='text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs leading-tight'>
        {dot}
        <span className='truncate'>{label}</span>
      </span>
    </button>
  );
}

/**
 * How many of the list's contacts stand at each disposition. A tile filters
 * the table to it — a second one adds to the filter, "All" clears it.
 */
export function ListDispositionBar({
  breakdown,
  selected,
  onToggle,
  onClear
}: {
  breakdown: ContactListDispositionBreakdown;
  selected: string[];
  onToggle: (key: string) => void;
  onClear: () => void;
}) {
  const t = useTranslations('lists.dispositions');
  const labelOf = useDispositionLabel();

  return (
    <div
      role='group'
      aria-label={t('barLabel')}
      // A strip that scrolls sideways on a phone; a grid from `sm` up.
      className='-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] sm:overflow-visible sm:px-0 sm:pb-0'
    >
      <Tile
        label={t('all')}
        count={breakdown.total}
        active={selected.length === 0}
        onClick={onClear}
      />
      {breakdown.buckets.map((bucket) => (
        <Tile
          key={bucket.key}
          label={labelOf(bucket)}
          count={bucket.count}
          active={selected.includes(bucket.key)}
          onClick={() => onToggle(bucket.key)}
          dot={<DispositionDot disposition={bucket} />}
        />
      ))}
    </div>
  );
}
