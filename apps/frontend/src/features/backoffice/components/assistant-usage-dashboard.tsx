'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import {
  ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent
} from '@ringee/frontend-shared/components/ui/chart';
import { Skeleton } from '@ringee/frontend-shared/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@ringee/frontend-shared/components/ui/table';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { DateRangeBar } from './date-range-bar';
import { Empty, SectionCard, ShareBar, StatCard } from './stat-bits';
import { useBackofficeApi, type AssistantUsageStats } from '../api';
import {
  answersOf,
  creditLabel,
  dayLabel,
  endLabel,
  foldTail,
  fullDayLabel,
  pageLabel,
  secondsLabel,
  spokenName,
  toolLabel,
  topicLabel,
  type RankedRow
} from '../lib/assistant-usage';
import { rangeForPreset, type DateRange } from '../lib/date-presets';
import {
  errorMessage,
  formatDateTime,
  formatNumber,
  formatPercent
} from '../lib/format';

/** One measure per chart, so both wear the first slot of the theme. */
const chartConfig = {
  messages: { label: 'Messages', color: 'var(--chart-1)' },
  people: { label: 'People', color: 'var(--chart-1)' }
} satisfies ChartConfig;

/**
 * One column that may be narrower than a table inside it, which then scrolls in
 * its own card. The gap is the page's: a card has a spacing of its own.
 */
const STACK = 'grid grid-cols-1 gap-4 sm:gap-6';

/** Rows a list shows before it asks to see the rest. */
const PAGES_SHOWN = 7;
const TOOLS_SHOWN = 10;

const share = (part: number, whole: number) =>
  whole ? (part / whole) * 100 : 0;

const each = (total: number, among: number) =>
  (among ? total / among : 0).toLocaleString(undefined, {
    maximumFractionDigits: 1
  });

export function AssistantUsageDashboard() {
  const api = useBackofficeApi();
  const [range, setRange] = useState<DateRange>(() => rangeForPreset('30d'));
  const [attempt, setAttempt] = useState(0);
  const [stats, setStats] = useState<AssistantUsageStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // The answer to a range that was left behind says nothing about this one.
    let current = true;
    const settle = (next: AssistantUsageStats | null, problem?: unknown) => {
      if (!current) return;
      setStats(next);
      setError(
        next
          ? null
          : errorMessage(problem, 'The API did not answer as expected')
      );
      setLoading(false);
    };
    setLoading(true);
    api
      .getAssistantUsage(range.start, range.end)
      .then(settle, (problem) => settle(null, problem));
    return () => {
      current = false;
    };
  }, [api, range, attempt]);

  return (
    <div className={STACK}>
      <div>
        <h1 className='text-xl font-semibold sm:text-2xl'>Assistant</h1>
        <p className='text-muted-foreground text-sm'>
          Who writes to the chat bar of the dashboard, what for, and how it
          goes. Conversations are private: this page only counts them.
        </p>
      </div>

      <DateRangeBar value={range} onChange={setRange} initialPreset='30d' />

      {stats ? (
        <div
          aria-busy={loading}
          className={cn(STACK, 'transition-opacity', loading && 'opacity-60')}
        >
          <Totals stats={stats} />
          {stats.totals.messages === 0 ? (
            <SectionCard
              title='Nobody wrote to it'
              description='There are no messages in this range. Try a longer one.'
            />
          ) : (
            <Breakdown stats={stats} />
          )}
        </div>
      ) : error && !loading ? (
        <SectionCard
          title='The numbers could not be loaded'
          description={error}
          action={
            <Button
              variant='outline'
              size='sm'
              onClick={() => setAttempt((count) => count + 1)}
            >
              Try again
            </Button>
          }
        />
      ) : (
        <Loading />
      )}
    </div>
  );
}

function Loading() {
  return (
    <div aria-busy className={STACK}>
      <div className='grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4'>
        {Array.from({ length: 8 }, (_, index) => (
          <Skeleton key={index} className='h-24 rounded-xl sm:h-32' />
        ))}
      </div>
      <Skeleton className='h-80 rounded-xl' />
    </div>
  );
}

function Totals({ stats }: { stats: AssistantUsageStats }) {
  const { totals, daily } = stats;
  const answers = answersOf(stats.endings);
  return (
    <div className='grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4'>
      <StatCard
        label='People'
        value={formatNumber(totals.people)}
        hint={`${formatNumber(totals.newPeople)} for the first time`}
      />
      <StatCard
        label='Adoption'
        value={
          totals.callers
            ? formatPercent(share(totals.callersUsingIt, totals.callers))
            : '—'
        }
        hint={`${formatNumber(totals.callersUsingIt)} of ${formatNumber(totals.callers)} people with calls`}
      />
      <StatCard
        label='Came back'
        value={daily.length > 1 ? formatNumber(totals.returningPeople) : '—'}
        hint='Wrote on two days or more'
      />
      <StatCard
        label='Messages'
        value={formatNumber(totals.messages)}
        hint={`${each(totals.messages, totals.people)} per person`}
      />
      <StatCard
        label='Conversations'
        value={formatNumber(totals.conversations)}
        hint={`${each(totals.messages, totals.conversations)} messages each`}
      />
      <StatCard
        label='Answered in full'
        value={
          answers.ended
            ? formatPercent(share(answers.full, answers.ended))
            : '—'
        }
        hint={
          answers.medianSeconds === null
            ? undefined
            : `Typically in ${secondsLabel(answers.medianSeconds)}`
        }
      />
      <StatCard
        label='Changes it made'
        value={formatNumber(totals.changes.made)}
        hint={`${formatNumber(totals.changes.undone)} undone`}
      />
      <StatCard
        label='Credit charged'
        value={creditLabel(totals.credit)}
        hint={`${creditLabel(totals.messages ? totals.credit / totals.messages : 0)} per message`}
      />
    </div>
  );
}

function Breakdown({ stats }: { stats: AssistantUsageStats }) {
  const answers = answersOf(stats.endings);
  return (
    <>
      <Days daily={stats.daily} />

      <div className={cn(STACK, 'lg:grid-cols-2')}>
        <SectionCard
          title='What they use it for'
          description='Conversations, by what it last did in them.'
        >
          <Ranking
            rows={stats.topics.map((row) => ({
              key: row.topic,
              label: topicLabel(row.topic),
              count: row.conversations
            }))}
          />
        </SectionCard>
        <SectionCard
          title='Where they write from'
          description='Messages, by the page that was open.'
        >
          <Ranking
            rows={foldTail(
              stats.pages.map((row) => ({
                key: row.page ?? '',
                label: pageLabel(row.page),
                count: row.messages
              })),
              PAGES_SHOWN,
              'Other pages'
            )}
          />
        </SectionCard>
      </div>

      <div className={cn(STACK, 'lg:grid-cols-2')}>
        <Tools tools={stats.tools} />
        <div className={STACK}>
          <SectionCard
            title='Approvals'
            description='What it asked an OK for, and what people said.'
          >
            <Approvals approvals={stats.approvals} />
          </SectionCard>
          <SectionCard
            title='How its answers end'
            description={
              answers.p90Seconds === null
                ? 'One per message.'
                : `Nine in ten full answers take ${secondsLabel(answers.p90Seconds)} or less.`
            }
          >
            <Ranking
              rows={stats.endings.map((row) => ({
                key: row.end ?? '',
                label: endLabel(row.end),
                count: row.messages
              }))}
            />
          </SectionCard>
        </div>
      </div>

      <SectionCard
        title='People'
        description='Who writes to it the most, in each of their workspaces.'
      >
        <People people={stats.people} />
      </SectionCard>
    </>
  );
}

function Days({ daily }: { daily: AssistantUsageStats['daily'] }) {
  const [showTable, setShowTable] = useState(false);
  return (
    <SectionCard
      title='Day by day'
      description='How much is written to it, and by how many people.'
      action={
        <Button
          variant='outline'
          size='sm'
          onClick={() => setShowTable((shown) => !shown)}
        >
          {showTable ? 'Show charts' : 'Show table'}
        </Button>
      }
    >
      {showTable ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Day</TableHead>
              <TableHead className='text-right'>Messages</TableHead>
              <TableHead className='text-right'>People</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {daily.map((row) => (
              <TableRow key={row.day}>
                <TableCell>{fullDayLabel(row.day)}</TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatNumber(row.messages)}
                </TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatNumber(row.people)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <div className='grid grid-cols-1 gap-6 lg:grid-cols-2'>
          <DayChart daily={daily} measure='messages' />
          <DayChart daily={daily} measure='people' />
        </div>
      )}
    </SectionCard>
  );
}

function DayChart({
  daily,
  measure
}: {
  daily: AssistantUsageStats['daily'];
  measure: keyof typeof chartConfig;
}) {
  return (
    <figure className='min-w-0 space-y-3'>
      <figcaption className='text-sm font-medium'>
        {chartConfig[measure].label}
      </figcaption>
      <ChartContainer
        config={chartConfig}
        className='aspect-auto h-[200px] w-full'
      >
        <BarChart
          accessibilityLayer
          data={daily}
          margin={{ top: 4, right: 4, bottom: 0, left: 0 }}
        >
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey='day'
            tickFormatter={dayLabel}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={24}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={36}
            allowDecimals={false}
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(day) => fullDayLabel(String(day))}
              />
            }
          />
          <Bar
            dataKey={measure}
            fill={`var(--color-${measure})`}
            radius={[4, 4, 0, 0]}
            maxBarSize={24}
            isAnimationActive={false}
          />
        </BarChart>
      </ChartContainer>
    </figure>
  );
}

/** Parts of one whole, the largest first. */
function Ranking({ rows }: { rows: RankedRow[] }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return (
    <ul className='space-y-4'>
      {rows.map((row) => (
        <li key={row.key} className='space-y-2'>
          <div className='flex items-baseline justify-between gap-3 text-sm'>
            <span className='min-w-0 truncate'>{row.label}</span>
            <span className='shrink-0 tabular-nums'>
              {formatNumber(row.count)}
              <span className='text-muted-foreground inline-block min-w-[7ch] text-right'>
                {formatPercent(share(row.count, total))}
              </span>
            </span>
          </div>
          <ShareBar percent={share(row.count, total)} />
        </li>
      ))}
    </ul>
  );
}

function Tools({ tools }: { tools: AssistantUsageStats['tools'] }) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? tools : tools.slice(0, TOOLS_SHOWN);
  return (
    <SectionCard
      title='What it does'
      description='What it looks up and changes by itself.'
      action={
        tools.length > TOOLS_SHOWN ? (
          <Button
            variant='outline'
            size='sm'
            onClick={() => setShowAll((all) => !all)}
          >
            {showAll ? 'Show fewer' : `Show all ${tools.length}`}
          </Button>
        ) : undefined
      }
    >
      {!tools.length ? (
        <Empty>It only talked in this range.</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Action</TableHead>
              <TableHead className='text-right'>Times</TableHead>
              <TableHead className='text-right'>People</TableHead>
              <TableHead className='text-right'>Failed</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((tool) => (
              <TableRow key={tool.toolName ?? ''}>
                <TableCell>{toolLabel(tool.toolName)}</TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatNumber(tool.calls)}
                </TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatNumber(tool.people)}
                </TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatPercent(share(tool.failed, tool.calls))}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  );
}

function Approvals({
  approvals
}: {
  approvals: AssistantUsageStats['approvals'];
}) {
  if (!approvals.length)
    return <Empty>It asked for nothing in this range.</Empty>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Action</TableHead>
          <TableHead className='text-right'>Asked</TableHead>
          <TableHead className='text-right'>Yes</TableHead>
          <TableHead className='text-right'>No</TableHead>
          <TableHead className='text-right'>No answer</TableHead>
          <TableHead className='text-right'>Failed</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {approvals.map((row) => (
          <TableRow key={row.toolName}>
            <TableCell>{spokenName(row.toolName)}</TableCell>
            {[
              row.asked,
              row.approved,
              row.declined,
              row.asked - row.approved - row.declined,
              row.failed
            ].map((count, index) => (
              <TableCell key={index} className='text-right tabular-nums'>
                {formatNumber(count)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function People({ people }: { people: AssistantUsageStats['people'] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Person</TableHead>
          <TableHead>Workspace</TableHead>
          <TableHead className='text-right'>Messages</TableHead>
          <TableHead className='text-right'>Conversations</TableHead>
          <TableHead className='text-right'>Days</TableHead>
          <TableHead className='text-right'>Credit</TableHead>
          <TableHead className='text-right'>Last message</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {people.map((person) => {
          const name =
            [person.firstName, person.lastName].filter(Boolean).join(' ') ||
            person.email ||
            person.userId;
          return (
            <TableRow key={`${person.userId}-${person.organizationId ?? ''}`}>
              <TableCell>
                <Link
                  href={`/backoffice/accounts/user/${person.userId}`}
                  className='hover:underline'
                >
                  <span className='font-medium'>{name}</span>
                  {person.email && person.email !== name && (
                    <span className='text-muted-foreground block text-xs'>
                      {person.email}
                    </span>
                  )}
                </Link>
              </TableCell>
              <TableCell>
                {person.organizationId ? (
                  <Link
                    href={`/backoffice/accounts/org/${person.organizationId}`}
                    className='hover:underline'
                  >
                    {person.organizationName ?? person.organizationId}
                  </Link>
                ) : (
                  <span className='text-muted-foreground'>Personal</span>
                )}
              </TableCell>
              <TableCell className='text-right tabular-nums'>
                {formatNumber(person.messages)}
              </TableCell>
              <TableCell className='text-right tabular-nums'>
                {formatNumber(person.conversations)}
              </TableCell>
              <TableCell className='text-right tabular-nums'>
                {formatNumber(person.days)}
              </TableCell>
              <TableCell className='text-right tabular-nums'>
                {creditLabel(person.credit)}
              </TableCell>
              <TableCell className='text-muted-foreground text-right text-xs'>
                {formatDateTime(person.lastMessageAt)}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
