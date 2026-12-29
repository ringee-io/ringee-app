'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { useSettingsDialogStore } from '@/features/settings/store/settings-dialog.store';
import {
  contactOfCard,
  namesPeople,
  pathOfCard,
  thingsIn,
  undoOf,
  type ChangeAction,
  type ChangeCard
} from '../lib/cards';
import { useWords } from '../hooks/use-words';
import { useCommands } from './commands';
import {
  Card,
  CardFoot,
  CardHead,
  CardRow,
  CardRows,
  Mono,
  Refusal,
  Spinner,
  TOUCH
} from './ui';

interface Row {
  label: string;
  value: ReactNode;
  small?: ReactNode;
}

/** The page where the thing on a card lives, as its button calls it. */
const PLACES: Partial<Record<ChangeCard['type'], string>> = {
  callback_scheduled: 'callback',
  callback_moved: 'callback',
  outcome_saved: 'call',
  note_saved: 'contact',
  contact_created: 'contact',
  contact_updated: 'contact',
  meeting_booked: 'meeting',
  meeting_updated: 'meeting',
  campaign_status: 'campaign',
  campaign_leads_added: 'campaign',
  agent_saved: 'agent',
  dnc_added: 'dnc'
};

const SHOWN_NUMBERS = 3;

function useChangeRows() {
  const t = useTranslations('assistant.cards');
  const campaigns = useTranslations('campaigns.status');
  const words = useWords();

  const when = (
    label: string,
    at: string | null,
    timeZone: string | null | undefined
  ): Row[] =>
    at
      ? [{ label, value: words.when(at), small: words.there(at, timeZone) }]
      : [];
  const note = (label: string, text: string | null): Row[] =>
    text ? [{ label, value: text }] : [];

  /** What a card says about the thing itself, not about who it is for. */
  const facts = (card: ChangeCard, alone: boolean): Row[] => {
    const zone = contactOfCard(card)?.timezone;
    switch (card.type) {
      case 'callback_scheduled':
      case 'callback_moved':
        return [
          ...when(t(alone ? 'rows.when' : 'rows.callback'), card.at, zone),
          ...note(t('rows.why'), card.note)
        ];
      case 'callback_cancelled':
      case 'callback_completed':
        return alone
          ? when(t('rows.when'), card.at, zone)
          : [{ label: t('rows.callback'), value: t(`titles.${card.type}`) }];
      case 'outcome_saved':
        return [
          {
            label: t('rows.outcome'),
            value: card.disposition ?? words.outcome(card.outcome)
          },
          ...note(t('rows.note'), card.note)
        ];
      case 'note_saved':
        return note(t('rows.note'), card.note);
      case 'contact_created':
      case 'contact_updated':
        return alone
          ? note(t('rows.company'), card.contact.company)
          : [
              {
                label: t('rows.contact'),
                value: words.who(card.contact),
                small: t(`titles.${card.type}`)
              }
            ];
      case 'meeting_booked':
      case 'meeting_updated':
        return [
          ...when(t(alone ? 'rows.when' : 'rows.meeting'), card.at, zone),
          ...(alone ? note(t('rows.what'), card.title) : []),
          ...(alone ? note(t('rows.where'), card.location) : [])
        ];
      case 'dnc_added': {
        const shown = card.phoneNumbers.slice(0, SHOWN_NUMBERS);
        const more = card.phoneNumbers.length - shown.length;
        return shown.length
          ? [
              {
                label: t('rows.numbers'),
                value: <Mono>{shown.map(words.named).join('\n')}</Mono>,
                small: more > 0 ? t('moreNumbers', { count: more }) : null
              }
            ]
          : [];
      }
      case 'campaign_status':
        return [
          ...note(t('rows.campaign'), card.name),
          {
            label: t('rows.status'),
            value: campaigns.has(card.status)
              ? campaigns(card.status)
              : card.status
          }
        ];
      case 'campaign_leads_added':
        return [
          ...note(t('rows.campaign'), card.name),
          ...(card.duplicates > 0
            ? [
                {
                  label: t('rows.skipped'),
                  value: t('alreadyInCampaign', { count: card.duplicates })
                }
              ]
            : [])
        ];
      case 'agent_saved':
        return note(t('rows.agent'), card.name);
      case 'done':
        return alone ? [] : [{ label: t('rows.saved'), value: card.title }];
    }
  };

  const person = (card: ChangeCard): Row[] => {
    const contact = contactOfCard(card);
    if (!contact) return [];
    return [
      {
        label: t('rows.who'),
        value: words.who(contact),
        small:
          contact.name && contact.phoneNumber ? (
            <Mono>{words.named(contact.phoneNumber)}</Mono>
          ) : null
      }
    ];
  };

  /** A line about one of several people says which. */
  const forPerson = (row: Row, card: ChangeCard): Row => {
    const contact = contactOfCard(card);
    if (!contact) return row;
    const name = words.who(contact);
    return {
      ...row,
      small: row.small ? (
        <>
          {name} · {row.small}
        </>
      ) : (
        name
      )
    };
  };

  const title = (card: ChangeCard): string => {
    switch (card.type) {
      case 'done':
        return card.title;
      case 'dnc_added':
      case 'campaign_leads_added':
        return t(`titles.${card.type}`, { count: card.count });
      case 'meeting_booked':
      case 'meeting_updated':
        return t(
          card.calendarFailed ? 'titles.calendarFailed' : `titles.${card.type}`
        );
      default:
        return t(`titles.${card.type}`);
    }
  };

  return { facts, person, forPerson, title };
}

/** What a set of changes is called: in its card, and on the minimized bar. */
export function useChangesTitle() {
  const t = useTranslations('assistant.cards');
  const { title } = useChangeRows();
  return (actions: readonly ChangeAction[]): string => {
    const standing = actions.filter((action) => action.state !== 'undone');
    if (!standing.length) {
      const key = `undoneTitles.${actions[0]!.card.type}`;
      return actions.length === 1 && t.has(key) ? t(key) : t('thingsUndone');
    }
    return actions.length === 1
      ? title(standing[0]!.card)
      : t('things', { count: thingsIn(standing) });
  };
}

function UndoButton({
  actions,
  label,
  of,
  className
}: {
  actions: readonly ChangeAction[];
  label: string;
  /** What it takes back, for whoever does not see which row it is in. */
  of: string;
  className?: string;
}) {
  const t = useTranslations('assistant.cards');
  const { undo, busy } = useCommands();
  const undoing = actions.some((action) => busy.has(action.id));
  return (
    <Button
      variant='ghost'
      size='sm'
      className={cn(TOUCH, className)}
      disabled={undoing}
      aria-label={t('undoLabel', { what: of })}
      onClick={() => undo(actions.map((action) => action.id))}
    >
      {undoing ? <Spinner /> : null}
      {label}
    </Button>
  );
}

/**
 * What the assistant did in one turn. One thing says who, when and why; several
 * share a card with a line for each. "Undo" is only there while something real
 * can take it back.
 */
export function ChangesCard({ actions }: { actions: ChangeAction[] }) {
  const t = useTranslations('assistant.cards');
  const problems = useTranslations('assistant.problems');
  const { refusals, busy, fill, minimize } = useCommands();
  const openSettings = useSettingsDialogStore((state) => state.openSettings);
  const { facts, person, forPerson, title } = useChangeRows();
  const nameOf = useChangesTitle();

  const only = actions.length === 1 ? actions[0]! : null;
  const { all, undone } = undoOf(actions);
  const heading = nameOf(actions);
  const refused = actions.find((action) => action.id in refusals);
  const calendarFailed =
    only !== null && 'calendarFailed' in only.card && only.card.calendarFailed;
  const everyone = namesPeople(actions);

  const rows = undone
    ? []
    : only
      ? [...person(only.card), ...facts(only.card, true)].map((row) => ({
          row,
          of: null,
          gone: false
        }))
      : actions.flatMap((action) =>
          facts(action.card, false).map((row, index) => ({
            row: index === 0 && everyone ? forPerson(row, action.card) : row,
            of: index === 0 ? action : null,
            gone: action.state === 'undone'
          }))
        );
  const path = only && !undone ? pathOfCard(only.card) : null;
  const place = only ? PLACES[only.card.type] : undefined;
  const movable =
    only !== null &&
    (only.card.type === 'callback_scheduled' ||
      only.card.type === 'callback_moved');

  return (
    <Card>
      <CardHead
        icon={
          calendarFailed ? (
            <CircleAlert
              className='text-amber-600 dark:text-amber-300'
              aria-hidden
            />
          ) : undone ? null : (
            <CircleCheck
              className='text-emerald-600 dark:text-emerald-400'
              aria-hidden
            />
          )
        }
        title={<span aria-live='polite'>{heading}</span>}
      >
        {all ? (
          <UndoButton
            actions={all}
            label={t(all.length > 1 ? 'undoAll' : 'undo')}
            of={heading}
          />
        ) : null}
      </CardHead>
      {rows.length ? (
        <CardRows>
          {rows.map(({ row, of, gone }, index) => (
            <CardRow
              key={index}
              label={row.label}
              small={gone ? t('undone') : row.small}
              action={
                of?.canUndo && !all ? (
                  <UndoButton
                    actions={[of]}
                    label={t('undo')}
                    of={title(of.card)}
                    // Beside a line of text, without making it taller.
                    className='-my-[6px]'
                  />
                ) : null
              }
            >
              {gone ? (
                <s className='text-muted-foreground'>{row.value}</s>
              ) : (
                row.value
              )}
            </CardRow>
          ))}
        </CardRows>
      ) : null}
      {refused && !busy.has(refused.id) ? (
        <Refusal>{refusals[refused.id] ?? problems('action')}</Refusal>
      ) : null}
      {path && place ? (
        <CardFoot note={calendarFailed ? t('calendarFailedNote') : null}>
          {movable ? (
            <Button
              variant='ghost'
              size='sm'
              className={TOUCH}
              onClick={() => fill(t('changeTimeText'))}
            >
              {t('changeTime')}
            </Button>
          ) : null}
          {calendarFailed ? (
            <Button
              size='sm'
              className={TOUCH}
              onClick={() => {
                minimize();
                openSettings('calendars');
              }}
            >
              {t('checkCalendar')}
            </Button>
          ) : null}
          <Button asChild variant='outline' size='sm' className={TOUCH}>
            <Link href={path} onClick={minimize}>
              {t(`open.${place}`)}
            </Link>
          </Button>
        </CardFoot>
      ) : null}
    </Card>
  );
}
