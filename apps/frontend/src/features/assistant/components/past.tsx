'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  Calendar,
  ChartNoAxesColumn,
  Clock,
  MessageCircle,
  Phone,
  Target,
  User,
  type LucideIcon
} from 'lucide-react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { historyGroup } from '../lib/format';
import type { Conversation, Topic } from '../types';
import { useWords } from '../hooks/use-words';
import { Kicker, ListRow } from './home';

const ICONS: Record<Topic, LucideIcon> = {
  call: Phone,
  contact: User,
  callback: Clock,
  meeting: Calendar,
  campaign: Target,
  numbers: ChartNoAxesColumn,
  other: MessageCircle
};

/** Conversations to go back to, the latest first. */
export function Past({ onOpen }: { onOpen: (id: string) => void }) {
  const t = useTranslations('assistant.past');
  const locale = useTranslations('assistant')('locale');
  const api = useApi();
  const words = useWords();
  const [conversations, setConversations] = useState<
    Conversation[] | 'failed' | null
  >(null);

  useEffect(() => {
    let left = false;
    api.get<{ conversations: Conversation[] }>('/assistant/conversations').then(
      (found) => {
        if (!left) setConversations(found.conversations);
      },
      () => {
        if (!left) setConversations('failed');
      }
    );
    return () => {
      left = true;
    };
  }, [api]);

  if (!Array.isArray(conversations) || !conversations.length)
    return (
      <p
        role='status'
        className='text-muted-foreground py-[14px] text-[13px] max-lg:text-[14px]'
      >
        {t(
          conversations === null
            ? 'loading'
            : conversations === 'failed'
              ? 'failed'
              : 'empty'
        )}
      </p>
    );

  const now = new Date();
  const groupOf = ({ lastMessageAt }: Conversation) =>
    historyGroup(new Date(lastMessageAt), now, { locale });
  return (
    <div className='-mx-[8px] grid gap-[14px]'>
      {(['today', 'yesterday', 'earlier'] as const).map((group) => {
        const inGroup = conversations.filter((item) => groupOf(item) === group);
        if (!inGroup.length) return null;
        return (
          <section key={group} aria-label={t(group)}>
            <Kicker>{t(group)}</Kicker>
            <ul>
              {inGroup.map((item) => (
                <li key={item.id}>
                  <ListRow
                    icon={ICONS[item.topic] ?? MessageCircle}
                    tag={
                      group === 'earlier'
                        ? words.date(item.lastMessageAt)
                        : words.time(item.lastMessageAt)
                    }
                    onClick={() => onOpen(item.id)}
                  >
                    {item.title || t('untitled')}
                  </ListRow>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
