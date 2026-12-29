'use client';

import { useEffect } from 'react';
import { useDialerStore } from '../store/dialer.store';
import { Dialer } from './dialer';
import { useTranslations } from 'next-intl';

export function DialerShortcutView({
  defaultOpen = false,
  cookieName,
  useMock
}: {
  defaultOpen?: boolean;
  cookieName: string;
  useMock?: boolean;
}) {
  const t = useTranslations('dialer');
  const { quickDial, quickDialCookie, loadQuickDial } = useDialerStore();

  useEffect(() => {
    loadQuickDial(cookieName, defaultOpen);
  }, [cookieName, defaultOpen, loadQuickDial]);

  // The store may be empty, or still hold whoever used this tab before.
  const open = quickDialCookie === cookieName ? quickDial : defaultOpen;
  if (!open) return null;

  return (
    <div className='mt-4 hidden pr-4 md:block md:w-[30%]'>
      <p className='mb-4 text-xl font-bold'>{t('quickCall')}</p>

      <Dialer full useMock={useMock} />
    </div>
  );
}
