'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Phone } from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { useOrgRole } from '@ringee/frontend-shared/hooks/use-org-role';
import { useDial } from '@/features/calls/hooks/use.dial';
import { useSettingsDialogStore } from '@/features/settings/store/settings-dialog.store';
import { PAGE_PATHS } from '../lib/page';
import type { CardBlock } from '../lib/cards';
import type { AssistantPageId, DoneCard } from '../types';
import { useWords } from '../hooks/use-words';
import { useCommands } from './commands';
import { Spinner, TOUCH } from './ui';

type CallOffer = Extract<DoneCard, { type: 'call_offer' }>;
type Numbers = Extract<DoneCard, { type: 'numbers' }>;

/** The figures an answer is about, as the dashboard counts them. */
export function NumbersCard({ card }: { card: Numbers }) {
  const t = useTranslations('assistant.cards.numbers');
  const locale = useLocale();
  const figures = [
    ['calls', card.calls.toLocaleString(locale)],
    ['conversations', card.conversations.toLocaleString(locale)],
    ['meetings', card.meetings.toLocaleString(locale)],
    ['answerRate', `${Math.round(card.answerRate)}%`]
  ] as const;
  return (
    <dl className='grid grid-cols-4 gap-[7px] max-lg:grid-cols-2'>
      {figures.map(([key, value]) => (
        <div
          key={key}
          className='bg-muted dark:bg-background/55 flex min-w-0 flex-col-reverse justify-end gap-[4px] rounded-lg px-[12px] py-[10px]'
        >
          <dt className='text-muted-foreground text-[12px] leading-[1.2] break-words'>
            {t(key)}
          </dt>
          <dd className='text-[22px] leading-none font-bold tabular-nums'>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Dials from the dashboard, like every other call button (`useDial`). */
function CallButton({ offer }: { offer: CallOffer }) {
  const t = useTranslations('assistant.offers');
  const { minimize } = useCommands();
  const { who } = useWords();
  const { dial, dialingNumber, busy } = useDial();
  const dialing = dialingNumber === offer.phoneNumber;
  return (
    <Button
      className={TOUCH}
      disabled={busy}
      onClick={() => {
        minimize();
        void dial(offer.phoneNumber);
      }}
    >
      {dialing ? (
        <Spinner className='border-current/30 border-t-current' />
      ) : (
        <Phone aria-hidden />
      )}
      {t('call', { name: who(offer.contact, offer.phoneNumber) })}
    </Button>
  );
}

function PageButton({ page }: { page: AssistantPageId }) {
  const t = useTranslations('assistant.offers.pages');
  const { minimize } = useCommands();
  const openSettings = useSettingsDialogStore((state) => state.openSettings);
  if (page === 'settings')
    return (
      <Button
        variant='outline'
        className={TOUCH}
        onClick={() => {
          minimize();
          openSettings();
        }}
      >
        {t(page)}
      </Button>
    );
  return (
    <Button asChild variant='outline' className={TOUCH}>
      <Link href={PAGE_PATHS[page]} onClick={minimize}>
        {t(page)}
      </Link>
    </Button>
  );
}

/** Pages a member does not have in the menu either. */
const ADMIN_PAGES: ReadonlySet<AssistantPageId> = new Set([
  'numbers',
  'billing'
]);

/** What the person can do next, each with their own click. */
export function Offers({
  cards
}: {
  cards: Extract<CardBlock, { type: 'offers' }>['cards'];
}) {
  const { canAccessAdminFeatures } = useOrgRole();
  const shown = cards.filter(
    (card) =>
      card.type === 'call_offer' ||
      canAccessAdminFeatures ||
      !ADMIN_PAGES.has(card.page)
  );
  if (!shown.length) return null;
  return (
    <div className='flex flex-wrap gap-[7px]'>
      {shown.map((card) =>
        card.type === 'call_offer' ? (
          <CallButton key={card.phoneNumber} offer={card} />
        ) : (
          <PageButton key={card.page} page={card.page} />
        )
      )}
    </div>
  );
}
