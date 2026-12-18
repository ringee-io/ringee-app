import { Newsreader } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import type { Metadata } from 'next';
import { buildMetadata } from '@/features/marketing/seo';
import { LandingPage } from '@/features/marketing/landing-v2/landing';
import {
  LANDING_COPY,
  LANDING_LOCALE
} from '@/features/marketing/landing-v2/copy';

const editorial = Newsreader({
  subsets: ['latin'],
  style: 'italic',
  weight: '500',
  variable: '--font-editorial'
});

// A preview of the new home: English only for now, kept out of search.
export const metadata: Metadata = {
  ...buildMetadata({
    title: LANDING_COPY.meta.title,
    description: LANDING_COPY.meta.description,
    locale: LANDING_LOCALE,
    path: '/'
  }),
  robots: { index: false, follow: false }
};

export default function LandingV2() {
  return (
    <NextIntlClientProvider locale={LANDING_LOCALE} messages={LANDING_COPY}>
      <LandingPage className={editorial.variable} />
    </NextIntlClientProvider>
  );
}
