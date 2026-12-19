'use client';

import { CrispChat } from '@ringee/frontend-shared/components/crisp-chat';
import { MessageCircle } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useLocale } from 'next-intl';
import { useState } from 'react';
import { getIntercomAppId } from './intercom-config';

const IntercomChat = dynamic(
  () => import('./intercom-chat').then(({ IntercomChat }) => IntercomChat),
  { ssr: false }
);

/**
 * Live-chat widget for pages without Clerk (marketing). Intercom wins when
 * `NEXT_PUBLIC_INTERCOM_APP_ID` is configured; otherwise Crisp, which itself
 * renders nothing without `NEXT_PUBLIC_CRISP_WEBSITE_ID`. Only one launcher is
 * ever mounted.
 */
export function SupportChat() {
  const [activated, setActivated] = useState(false);
  const locale = useLocale();
  if (!getIntercomAppId()) return <CrispChat />;
  if (activated) return <IntercomChat openOnMount />;

  return (
    <button
      type='button'
      aria-label={
        locale.startsWith('es') ? 'Abrir chat de soporte' : 'Open support chat'
      }
      className='fixed right-5 bottom-5 z-50 grid size-12 place-items-center rounded-full bg-emerald-700 text-white shadow-lg focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2'
      onClick={() => setActivated(true)}
    >
      <MessageCircle size={22} aria-hidden />
    </button>
  );
}
