'use client';

import { useTranslations } from 'next-intl';
import { Play } from 'lucide-react';
import { StatusChip } from '@/components/history/history-ui';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { clock, displayUrl, firstNameOf } from '../lib/shared-call';
import type { SharedCallFormat } from '../lib/use-shared-call-format';
import type { SharedCallView } from '../types';

/** The preview's decorative waveform: 46 bars, the same every time. */
const PREVIEW_WAVE = Array.from({ length: 46 }, (_, i) => {
  const h = 6 + Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.45)) * 24;
  return `M${(i * 5.2 + 2).toFixed(1)} ${((34 - h) / 2).toFixed(1)}V${((34 + h) / 2).toFixed(1)}`;
}).join('');

/**
 * A small picture of the page a link opens, as its options stand: the stage,
 * the title and date, the outcome, who shares it, and the first line of the
 * conversation. Decorative — the options beside it say the same in words.
 */
export function SharePreview({
  view,
  url,
  fmt
}: {
  view: SharedCallView;
  url: string | null;
  fmt: SharedCallFormat;
}) {
  const t = useTranslations('activities.share.previewCard');
  const contactName = view.contact?.name ?? null;
  const title = contactName
    ? t('callWith', { name: contactName })
    : view.recording
      ? t('callRecording')
      : t('callTranscript');
  const duration = view.recording?.durationSeconds ?? view.call.durationSeconds;
  const by = view.agent
    ? [view.agent.name, view.workspaceName].filter(Boolean).join(' · ')
    : view.workspaceName;
  const theirNumber =
    view.call.direction === 'inbound' ? view.phones?.from : view.phones?.to;
  const line = view.transcript?.lines[0] ?? null;
  const speaker = line
    ? line.speaker === 'agent'
      ? firstNameOf(view.agent?.name) || view.workspaceName || t('agent')
      : line.speaker === 'contact'
        ? firstNameOf(contactName) || t('contact')
        : t('speaker')
    : null;

  return (
    <div
      aria-hidden
      className='overflow-hidden rounded-[13.6px] border bg-black'
    >
      <div className='flex h-7 items-center gap-[5px] border-b bg-[#111] px-2.5'>
        <i className='size-[7px] rounded-full bg-[#3d3d3d]' />
        <i className='size-[7px] rounded-full bg-[#3d3d3d]' />
        <i className='size-[7px] rounded-full bg-[#3d3d3d]' />
        <span className='text-muted-foreground ml-[7px] min-w-0 truncate font-mono text-xs'>
          {url ? displayUrl(url) : `${window.location.host}/c/…`}
        </span>
      </div>
      <div className='relative mx-2.5 mt-2.5 grid h-20 place-items-center overflow-hidden rounded-[10px] border border-white/[0.07] bg-[radial-gradient(80%_100%_at_8%_100%,rgba(0,153,102,0.55),transparent_70%),linear-gradient(160deg,#0c1411,#030403)]'>
        {view.recording ? (
          <>
            <svg
              viewBox='0 0 240 34'
              preserveAspectRatio='none'
              className='absolute top-[23px] left-3.5 h-[34px] w-[calc(100%-28px)] opacity-50'
            >
              <path
                d={PREVIEW_WAVE}
                fill='none'
                stroke='#fafafa'
                strokeWidth={2}
                strokeLinecap='round'
                vectorEffect='non-scaling-stroke'
              />
            </svg>
            <span className='relative grid size-[34px] place-items-center rounded-full border-2 border-[#fafafa] bg-black/45'>
              <Play className='ml-0.5 size-3 fill-[#fafafa] stroke-[#fafafa]' />
            </span>
          </>
        ) : (
          <div className='absolute inset-x-[18px] inset-y-4 grid content-center gap-2'>
            {['100%', '82%', '94%', '58%'].map((width) => (
              <i
                key={width}
                className='block h-1.5 rounded-[3px] bg-white/25'
                style={{ width }}
              />
            ))}
          </div>
        )}
      </div>
      <div className='flex h-[158px] flex-col gap-[5px] overflow-clip [mask-image:linear-gradient(#000_76%,transparent)] px-3.5 pt-[11px] [&>*]:shrink-0'>
        <p className='truncate text-[15px] font-semibold tracking-[-0.01em]'>
          {title}
        </p>
        <p className='text-muted-foreground text-xs'>
          {`${fmt.day(view.call.at)} · ${clock(duration)}`}
        </p>
        {view.outcome || view.contact?.company ? (
          <div className='text-muted-foreground flex min-w-0 items-center gap-[7px] text-xs whitespace-nowrap'>
            {view.outcome ? (
              <StatusChip tone={fmt.outcomeTone(view.outcome.code)}>
                {fmt.outcomeLabel(view.outcome)}
              </StatusChip>
            ) : null}
            {view.contact?.company ? (
              <span className='truncate'>{view.contact.company}</span>
            ) : null}
          </div>
        ) : null}
        {view.outcome?.nextStep ? (
          <p className='text-muted-foreground text-xs'>
            {t('next', { step: fmt.nextStep(view.outcome.nextStep) })}
          </p>
        ) : null}
        {by ? (
          <p className='text-muted-foreground text-xs'>
            {t('sharedBy', { who: by })}
          </p>
        ) : null}
        {theirNumber ? (
          <p className='text-muted-foreground font-mono text-xs'>
            {fmt.phone(theirNumber)}
          </p>
        ) : null}
        {view.notes ? (
          <p className='line-clamp-2 text-xs leading-[1.45] text-[#d4d4d4]'>
            <b className='text-foreground font-semibold'>{t('notes')}</b>{' '}
            {view.notes}
          </p>
        ) : null}
        {line ? (
          <p className='mt-[3px] line-clamp-2 border-t pt-2 text-xs leading-[1.45] text-[#d4d4d4]'>
            <b
              className={cn(
                'font-semibold',
                line.speaker === 'agent'
                  ? 'text-emerald-400'
                  : 'text-foreground'
              )}
            >
              {speaker}
            </b>{' '}
            {line.text}
          </p>
        ) : null}
      </div>
    </div>
  );
}
