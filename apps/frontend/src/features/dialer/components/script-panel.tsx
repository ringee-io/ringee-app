'use client';

import type { ReactNode } from 'react';
import { InCallScript } from '@/features/calls/components/in-call-script';
import { FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { PanelHeader } from './panel-header';

/** The script and this call's notes stay mounted through wrap-up. */
export function ScriptPanel({ notes }: { notes: ReactNode }) {
  const t = useTranslations('calls.workspace');

  return (
    <section className='bg-background flex min-h-0 w-full flex-col max-lg:min-h-[30rem]'>
      <PanelHeader icon={FileText} title={t('script')} />
      <div className='min-h-0 flex-1 overflow-y-auto'>
        <InCallScript continuous />
      </div>
      {notes}
    </section>
  );
}
