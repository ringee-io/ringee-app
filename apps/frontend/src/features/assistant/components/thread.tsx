'use client';

import { memo } from 'react';
import { useTranslations } from 'next-intl';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { cardBlocksOf } from '../lib/cards';
import { RichText, whileWriting } from '../lib/rich-text';
import { changedSomething } from '../lib/thread';
import type { Step, Turn } from '../types';
import { useWords } from '../hooks/use-words';
import { NumbersCard, Offers } from './answer-cards';
import { ApprovalCard } from './approval-card';
import { ChangesCard } from './changes-card';
import { useCommands } from './commands';
import { FOCUS, Spinner, TOUCH_AROUND } from './ui';

const APPEAR =
  'animate-in fade-in-0 slide-in-from-bottom-1 duration-200 motion-reduce:animate-none';

function StepLine({ step }: { step: Step }) {
  const words = useWords();
  return (
    <li
      className={cn(
        'text-muted-foreground grid grid-cols-[14px_minmax(0,1fr)] items-start gap-[9px]',
        step.state === 'running' && 'text-foreground'
      )}
    >
      <span aria-hidden className='grid h-[1.5em] place-items-center'>
        {step.state === 'running' ? (
          <Spinner />
        ) : step.state === 'failed' ? (
          <span className='size-[6px] rounded-full bg-red-500 dark:bg-red-300' />
        ) : (
          <Check className='size-[14px] stroke-[2.5] text-emerald-600 dark:text-emerald-400' />
        )}
      </span>
      <span className='min-w-0 break-words'>{words.step(step)}</span>
    </li>
  );
}

/**
 * What it is doing, in plain words. Open while it works, and when it ended
 * early: then the steps are what tells what was done. Folded away once there
 * is an answer.
 */
function Steps({ turn }: { turn: Turn }) {
  const t = useTranslations('assistant');
  const steps = turn.steps.filter((step) => step.state !== 'skipped');
  const working = turn.end === null;
  const thinking =
    working &&
    !turn.replies.some((reply) => reply.streaming) &&
    !steps.some((step) => step.state === 'running');
  if (!steps.length && !thinking) return null;

  const list = (
    <ol className='grid gap-[7px] pt-[7px] pb-[2px] text-[13px] leading-[1.5] max-lg:text-[14px]'>
      {steps.map((step) => (
        <StepLine key={step.id} step={step} />
      ))}
      {thinking ? (
        <li className='grid grid-cols-[14px_minmax(0,1fr)] items-start gap-[9px]'>
          <span aria-hidden className='grid h-[1.5em] place-items-center'>
            <Spinner />
          </span>
          {t('thread.thinking')}
        </li>
      ) : null}
    </ol>
  );
  if (turn.end !== 'stop') return list;

  const failed = steps.filter((step) => step.state === 'failed').length;
  return (
    <details className='group/steps'>
      <summary
        className={cn(
          'text-muted-foreground hover:text-foreground inline-flex cursor-pointer list-none items-center gap-[6px] rounded-sm py-[2px] pr-[6px] text-[12px] max-lg:min-h-[32px] max-lg:text-[13px] [&::-webkit-details-marker]:hidden',
          TOUCH_AROUND,
          FOCUS
        )}
      >
        {failed
          ? t('steps.summaryFailed', { count: steps.length, failed })
          : t('steps.summary', { count: steps.length })}
        <ChevronDown
          aria-hidden
          className='size-[12px] transition-transform group-open/steps:rotate-180 motion-reduce:transition-none'
        />
      </summary>
      {list}
    </details>
  );
}

/** How a turn that did not finish ended, and what stands of it. */
function Ending({ turn, last }: { turn: Turn; last: boolean }) {
  const t = useTranslations('assistant.thread');
  const { ask } = useCommands();
  if (turn.end === null || turn.end === 'stop') return null;

  const didSteps = turn.steps.some((step) => step.state === 'done');
  const text =
    turn.end === 'cancelled'
      ? t(didSteps ? 'stoppedAfterSteps' : 'stoppedNothing')
      : t.has(`ends.${turn.end}`)
        ? t(`ends.${turn.end}`)
        : t('ends.error');
  // Sent again it would do twice what this one did.
  const canRetry =
    last &&
    !changedSomething(turn) &&
    turn.end !== 'cancelled' &&
    turn.end !== 'refusal' &&
    turn.end !== 'insufficient_credit';
  return (
    <div className='text-muted-foreground flex flex-wrap items-center gap-x-[10px] gap-y-[6px] text-[13px] leading-[1.5] max-lg:text-[14px]'>
      <p>{text}</p>
      {canRetry ? (
        <button
          type='button'
          onClick={() => ask(turn.text)}
          className={cn(
            'text-foreground cursor-pointer rounded-sm font-medium underline-offset-4 hover:underline max-lg:min-h-[44px]',
            FOCUS
          )}
        >
          {t('retry')}
        </button>
      ) : null}
    </div>
  );
}

const TurnView = memo(function TurnView({
  turn,
  last
}: {
  turn: Turn;
  last: boolean;
}) {
  const t = useTranslations('assistant');
  return (
    <article className='grid min-w-0 gap-[11px]' data-turn={turn.id}>
      <p
        dir='auto'
        className='bg-accent dark:bg-accent/72 max-w-[82%] justify-self-end rounded-xl rounded-br-[4px] px-[12px] py-[7px] text-[14px] leading-[1.5] break-words whitespace-pre-wrap max-lg:max-w-[88%] max-lg:text-[15px]'
      >
        <span className='sr-only'>{t('you')}: </span>
        {turn.text}
      </p>
      <Steps turn={turn} />
      {turn.replies.map((reply) =>
        reply.text.trim() ? (
          <div
            key={reply.id}
            dir='auto'
            className={cn(
              'grid min-w-0 gap-[11px] text-[14px] leading-[1.55] max-lg:text-[15px]',
              APPEAR
            )}
          >
            <RichText
              text={reply.streaming ? whileWriting(reply.text) : reply.text}
            />
          </div>
        ) : null
      )}
      {cardBlocksOf(turn).map((block) => (
        <div key={block.id} className={cn('min-w-0', APPEAR)}>
          {block.type === 'numbers' ? (
            <NumbersCard card={block.card} />
          ) : block.type === 'changes' ? (
            <ChangesCard actions={block.actions} />
          ) : block.type === 'approval' ? (
            <ApprovalCard action={block.action} question={turn.text} />
          ) : (
            <Offers cards={block.cards} />
          )}
        </div>
      ))}
      <Ending turn={turn} last={last} />
    </article>
  );
});

export function ThreadView({ turns }: { turns: readonly Turn[] }) {
  const t = useTranslations('assistant.thread');
  return (
    // Not announced as it is written: the bar says the step it is on and,
    // once, the whole answer.
    <div
      role='log'
      aria-live='off'
      aria-label={t('label')}
      className='grid gap-[22px]'
    >
      {turns.map((turn, index) => (
        <TurnView key={turn.id} turn={turn} last={index === turns.length - 1} />
      ))}
    </div>
  );
}
