'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import {
  ChartNoAxesColumn,
  CircleHelp,
  Clock,
  Cpu,
  Phone,
  Search,
  Shield,
  User,
  type LucideIcon
} from 'lucide-react';
import { useOrgRole } from '@ringee/frontend-shared/hooks/use-org-role';
import { Skeleton } from '@ringee/frontend-shared/components/ui/skeleton';
import { cn } from '@ringee/frontend-shared/lib/utils';
import type { Suggestion } from '../types';
import { useWords } from '../hooks/use-words';
import { useCommands } from './commands';
import { FOCUS } from './ui';

export const Kicker = ({ children }: { children: ReactNode }) => (
  <p className='text-muted-foreground px-[8px] pb-[5px] text-[12px] font-medium'>
    {children}
  </p>
);

/** One line that can be pressed: a suggestion, or an earlier conversation. */
export function ListRow({
  icon: Icon,
  tag,
  children,
  onClick
}: {
  icon: LucideIcon;
  tag: ReactNode;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type='button'
      onClick={onClick}
      className={cn(
        'hover:bg-accent focus-visible:bg-accent dark:hover:bg-accent/50 dark:focus-visible:bg-accent/50 flex min-h-[38px] w-full cursor-pointer items-center gap-[11px] rounded-md px-[8px] py-[6px] text-left text-[14px] leading-[1.4] max-lg:min-h-[50px] max-lg:py-[8px] max-lg:text-[15px]',
        FOCUS
      )}
    >
      <Icon
        aria-hidden
        className='text-muted-foreground size-[14px] shrink-0 max-lg:size-[16px]'
      />
      <span className='min-w-0 flex-1 break-words'>{children}</span>
      <small className='text-muted-foreground shrink-0 text-[12px] whitespace-nowrap'>
        {tag}
      </small>
    </button>
  );
}

const ICONS: Record<Suggestion['type'], LucideIcon> = {
  brief_callback: User,
  brief_meeting: User,
  brief_contact: User,
  return_missed_call: Clock,
  agent_call: Cpu,
  today: ChartNoAxesColumn,
  week: ChartNoAxesColumn,
  who_next: Phone,
  interested: Search,
  abilities: CircleHelp
};

function useSuggestionText() {
  const t = useTranslations('assistant.home');
  const words = useWords();
  return (suggestion: Suggestion, now: number): string => {
    switch (suggestion.type) {
      case 'brief_callback':
        return Date.parse(suggestion.at) < now
          ? t('briefOverdueCallback', { name: words.named(suggestion.name) })
          : t('briefCallback', {
              name: words.named(suggestion.name),
              time: words.time(suggestion.at)
            });
      case 'brief_meeting':
        return words.isToday(suggestion.at)
          ? t('briefMeeting', {
              name: words.named(suggestion.name),
              time: words.time(suggestion.at)
            })
          : t('briefLaterMeeting', {
              name: words.named(suggestion.name),
              date: words.date(suggestion.at)
            });
      case 'brief_contact':
        return t('briefContact', { name: words.named(suggestion.name) });
      case 'return_missed_call':
        return t('returnMissedCall', { name: words.named(suggestion.name) });
      case 'agent_call':
        return t('agentCall', { name: words.named(suggestion.name) });
      case 'who_next':
        return t('whoNext');
      default:
        return t(suggestion.type);
    }
  };
}

const tagOf = (suggestion: Suggestion) =>
  suggestion.type === 'agent_call'
    ? 'asksFirst'
    : suggestion.type === 'return_missed_call'
      ? 'callback'
      : 'answer';

/** What to ask before anything has been asked. None of it costs a token. */
export function Home({
  suggestions,
  onPick
}: {
  suggestions: Suggestion[] | null;
  onPick: (text: string, contactId?: string) => void;
}) {
  const t = useTranslations('assistant.home');
  const { fill, now } = useCommands();
  const { hasOrg } = useOrgRole();
  const textOf = useSuggestionText();
  const starters = [
    'logCall',
    'bookMeeting',
    'findContacts',
    // Campaigns belong to an organization.
    ...(hasOrg ? (['checkCampaign'] as const) : [])
  ] as const;

  return (
    <div className='-mx-[8px]'>
      <Kicker>{t('now')}</Kicker>
      {suggestions ? (
        <ul>
          {suggestions.map((suggestion) => {
            const text = textOf(suggestion, now);
            const contactId =
              'contactId' in suggestion ? suggestion.contactId : undefined;
            return (
              <li key={`${suggestion.type}:${contactId ?? ''}`}>
                <ListRow
                  icon={ICONS[suggestion.type] ?? CircleHelp}
                  tag={t(`tags.${tagOf(suggestion)}`)}
                  onClick={() => onPick(text, contactId)}
                >
                  {text}
                </ListRow>
              </li>
            );
          })}
        </ul>
      ) : (
        <div role='status' aria-label={t('loading')}>
          {[62, 74, 56, 40].map((width) => (
            <div
              key={width}
              className='flex h-[38px] items-center px-[8px] max-lg:h-[50px]'
            >
              <Skeleton
                className='h-[12px] motion-reduce:animate-none'
                style={{ width: `${width}%` }}
              />
            </div>
          ))}
        </div>
      )}
      <div
        role='group'
        aria-label={t('starters')}
        className='flex flex-wrap gap-[7px] px-[8px] pt-[12px]'
      >
        {starters.map((starter) => (
          <button
            key={starter}
            type='button'
            onClick={() => fill(t(`${starter}Text`))}
            className={cn(
              'border-input text-muted-foreground hover:bg-accent dark:hover:bg-accent/50 hover:text-foreground h-[28px] cursor-pointer rounded-md border px-[10px] text-[12px] font-medium max-lg:h-[44px] max-lg:px-[14px] max-lg:text-[14px]',
              FOCUS
            )}
          >
            {t(starter)}
          </button>
        ))}
      </div>
      <p className='text-muted-foreground flex items-center gap-[7px] px-[8px] pt-[13px] text-[12px]'>
        <Shield aria-hidden className='size-[13px] shrink-0' />
        {t('trust')}
      </p>
    </div>
  );
}
