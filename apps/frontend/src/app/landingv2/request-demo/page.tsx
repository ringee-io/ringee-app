import { Newsreader } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import type { Metadata } from 'next';
import { buildMetadata } from '@/features/marketing/seo';
import {
  LANDING_COPY,
  LANDING_LOCALE
} from '@/features/marketing/landing-v2/copy';
import { RequestPage } from '@/features/marketing/landing-v2/request';

const editorial = Newsreader({
  subsets: ['latin'],
  style: 'italic',
  weight: '500',
  variable: '--font-editorial'
});

// The new home's request page: a preview like /landingv2, English only for
// now and kept out of search. The live page stays /request-demo.
export const metadata: Metadata = {
  ...buildMetadata({
    title: LANDING_COPY.request.meta.title,
    description: LANDING_COPY.request.meta.description,
    locale: LANDING_LOCALE,
    path: '/request-demo'
  }),
  robots: { index: false, follow: false }
};

export default function LandingV2RequestDemo() {
  return (
    <NextIntlClientProvider locale={LANDING_LOCALE} messages={LANDING_COPY}>
      <RequestPage className={editorial.variable} />
    </NextIntlClientProvider>
  );
}
