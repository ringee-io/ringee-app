'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { cardBlocksOf } from '../lib/cards';
import { waitingActions } from '../lib/thread';
import type { ApprovalCard, Turn } from '../types';
import type { Problem } from '../hooks/use-conversation';
import type { News } from '../hooks/use-news';
import { useWords } from '../hooks/use-words';
import { useApprovalTitle } from './approval-card';
import { useChangesTitle } from './changes-card';
import { FOCUS, Spinner } from './ui';

export interface Glance {
  tone: 'working' | 'waiting' | 'news' | 'problem';
  text: string;
  /** What pressing it is for. */
  verb: string;
}

/** What the step being done says, or that it is thinking. */
export function useDoing() {
  const t = useTranslations('assistant.thread');
  const words = useWords();
  return (turn: Turn): string => {
    const step = turn.steps.findLast((item) => item.state === 'running');
    return step ? words.plainStep(step) : t('thinking');
  };
}

/**
 * What there is to know without opening it. What waits for the person goes
 * first, then what it is doing, then what it finished.
 */
export function useGlance() {
  const t = useTranslations('assistant');
  const { who } = useWords();
  const approvalTitle = useApprovalTitle();
  const changesTitle = useChangesTitle();
  const doing = useDoing();

  const finished = (turn: Turn): string => {
    if (turn.end !== 'stop') return t('peek.unfinished');
    const changes = cardBlocksOf(turn).find(
      (block) => block.type === 'changes'
    );
    return changes ? changesTitle(changes.actions) : t('peek.answer');
  };

  return ({
    turns,
    working,
    news,
    problem,
    now
  }: {
    turns: readonly Turn[];
    working: Turn | null;
    news: News | null;
    problem: Problem | null;
    now: number;
  }): Glance | null => {
    const waiting = waitingActions(turns, now);
    const first = waiting.at(-1);
    if (first?.approval)
      return {
        tone: 'waiting',
        text:
          waiting.length > 1
            ? t('peek.several', { count: waiting.length })
            : t('peek.needsOk', { what: approvalTitle(first.approval) }),
        verb: t('peek.review')
      };
    if (working)
      return { tone: 'working', text: doing(working), verb: t('peek.view') };
    if (problem)
      return {
        tone: 'problem',
        text: t(`problems.${problem}`),
        verb: t('peek.view')
      };
    if (!news) return null;
    if (news.type === 'call') {
      const { contact, phoneNumber } = news.action.approval as ApprovalCard;
      return {
        tone: 'news',
        text: t('approval.call.ended', { who: who(contact, phoneNumber) }),
        verb: t('peek.view')
      };
    }
    const turn = turns.find((item) => item.id === news.turnId);
    return turn
      ? { tone: 'news', text: finished(turn), verb: t('peek.view') }
      : null;
  };
}

export function GlanceDot({ tone }: { tone: Glance['tone'] }): ReactNode {
  if (tone === 'working') return <Spinner />;
  return (
    <span
      aria-hidden
      className={cn(
        'mx-[2px] size-[8px] shrink-0 rounded-full',
        tone === 'waiting'
          ? 'bg-amber-500 ring-[4px] ring-amber-500/25 dark:bg-amber-400 dark:ring-amber-400/20'
          : tone === 'problem'
            ? 'bg-red-500 dark:bg-red-400'
            : 'bg-emerald-500'
      )}
    />
  );
}

/** The tab over the minimized bar. */
export function Peek({
  glance,
  onOpen
}: {
  glance: Glance;
  onOpen: () => void;
}) {
  return (
    <button
      type='button'
      onClick={onOpen}
      className={cn(
        'group/peek animate-in fade-in-0 slide-in-from-bottom-1 border-input bg-card text-foreground mx-[14px] -mb-px flex h-[36px] w-[calc(100%-28px)] cursor-pointer items-center gap-[10px] rounded-t-xl border border-b-0 pr-[5px] pl-[13px] text-left text-[12px] font-medium duration-200 motion-reduce:animate-none max-lg:h-[44px] max-lg:text-[13px]',
        FOCUS
      )}
    >
      <GlanceDot tone={glance.tone} />
      <span className='min-w-0 flex-1 truncate'>{glance.text}</span>
      <span className='group-hover/peek:bg-accent dark:group-hover/peek:bg-accent/60 text-muted-foreground grid h-[26px] shrink-0 place-items-center rounded-md px-[10px] max-lg:h-[34px]'>
        {glance.verb}
      </span>
    </button>
  );
}
