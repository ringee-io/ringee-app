import { Newsreader } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import type { Metadata } from 'next';
import { buildMetadata } from '@/features/marketing/seo';
import { getLandingCopy } from '@/features/marketing/landing-v2/copy.server';
import { RequestPage } from '@/features/marketing/landing-v2/request';
import { REQUEST_DEMO_URL } from '@/features/marketing/site';

const editorial = Newsreader({
  subsets: ['latin'],
  style: 'italic',
  weight: '500',
  variable: '--font-editorial'
});

export async function generateMetadata(): Promise<Metadata> {
  const { locale, messages } = await getLandingCopy();
  return buildMetadata({
    title: messages.request.meta.title,
    description: messages.request.meta.description,
    locale,
    path: REQUEST_DEMO_URL
  });
}

export default async function RequestDemoPage() {
  const { locale, messages } = await getLandingCopy();
  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <RequestPage className={editorial.variable} />
    </NextIntlClientProvider>
  );
}
