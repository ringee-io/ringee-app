'use client';

import { useState, type ReactNode } from 'react';

import { cn } from '@ringee/frontend-shared/lib/utils';
import type { MarketingVideoId } from '../content/videos';
import { useMarketingLocale } from '../locale.client';
import { MarketingVideo } from './marketing-video';

type Edition = {
  lang: 'en' | 'es';
  label: string;
  id: MarketingVideoId;
};

/** The two editions of the n8n demo, one per narration language. */
const EDITIONS: Edition[] = [
  { lang: 'en', label: 'English', id: 'ringee-for-n8n' },
  { lang: 'es', label: 'Español', id: 'ringee-para-n8n' }
];

/**
 * The 60-second Ringee × n8n demo with a language switch. It opens on the
 * visitor's language and swaps the whole video, sources and poster, when the
 * other edition is picked: each one has its own narration and captions.
 */
export function N8nDemoVideo({
  heading,
  className
}: {
  /** The section heading, set on the switch's row. */
  heading: ReactNode;
  className?: string;
}) {
  const locale = useMarketingLocale();
  const [lang, setLang] = useState<Edition['lang']>(locale);
  const edition = EDITIONS.find((item) => item.lang === lang) ?? EDITIONS[0];

  return (
    <div className={className}>
      <div className='flex flex-wrap items-end justify-between gap-x-6 gap-y-4'>
        {heading}
        <div
          role='group'
          aria-label='Video language'
          className='border-border/70 bg-muted/40 inline-flex rounded-full border p-1'
        >
          {EDITIONS.map((item) => {
            const active = item.lang === edition.lang;
            return (
              <button
                key={item.lang}
                type='button'
                lang={item.lang}
                aria-pressed={active}
                onClick={() => setLang(item.lang)}
                className={cn(
                  'rounded-full px-4 py-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:outline-none',
                  active
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>
      {/* A new key mounts a fresh <video>, so the browser drops the other
          edition's sources instead of keeping its buffered media. */}
      <MarketingVideo key={edition.id} id={edition.id} className='mt-6' />
    </div>
  );
}
