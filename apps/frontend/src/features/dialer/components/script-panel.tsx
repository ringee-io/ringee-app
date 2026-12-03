'use client';

import { useState, type ReactNode } from 'react';
import { InCallScript } from '@/features/calls/components/in-call-script';
import {
  TranscribeCallButton,
  TranscriptDialog
} from '@/features/transcription';
import { FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { PanelHeader } from './panel-header';

/** The script and this call's notes stay mounted through wrap-up. */
export function ScriptPanel({
  notes,
  transcriptionCallId
}: {
  notes: ReactNode;
  /**
   * The call just ended, during wrap-up. The call bar's transcript control
   * leaves with the live call; this one keeps its transcript in reach.
   */
  transcriptionCallId: string | null;
}) {
  const t = useTranslations('calls.workspace');
  // Open for one call only: the next call's wrap-up never reopens it.
  const [openFor, setOpenFor] = useState<string | null>(null);

  return (
    <section className='bg-background flex min-h-0 w-full flex-col max-lg:min-h-[30rem]'>
      <PanelHeader icon={FileText} title={t('script')}>
        <TranscribeCallButton
          callId={transcriptionCallId}
          mode='history'
          className='h-8 cursor-pointer px-2.5 text-xs'
          onView={() => setOpenFor(transcriptionCallId)}
        />
      </PanelHeader>
      <TranscriptDialog
        open={!!transcriptionCallId && openFor === transcriptionCallId}
        onOpenChange={(open) => setOpenFor(open ? transcriptionCallId : null)}
        callId={transcriptionCallId}
      />
      <div className='min-h-0 flex-1 overflow-y-auto'>
        <InCallScript continuous />
      </div>
      {notes}
    </section>
  );
}
