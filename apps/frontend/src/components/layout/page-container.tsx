import React from 'react';
import { ScrollArea } from '@ringee/frontend-shared/components/ui/scroll-area';

export default function PageContainer({
  children,
  scrollable = true
}: {
  children: React.ReactNode;
  scrollable?: boolean;
}) {
  // Either way, the end of the page can be scrolled clear of the assistant.
  return (
    <>
      {scrollable ? (
        <ScrollArea className='h-[calc(100dvh-52px-var(--dashboard-banner-height,0px))]'>
          <div className='mb-[max(6rem,var(--assistant-air,0px))] flex flex-1 p-4 md:mb-[var(--assistant-air,0px)] md:px-6'>
            {children}
          </div>
        </ScrollArea>
      ) : (
        <div className='mb-[var(--assistant-air,0px)] flex flex-1 p-4 md:px-6'>
          {children}
        </div>
      )}
    </>
  );
}
