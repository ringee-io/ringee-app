import { auth } from '@clerk/nextjs/server';
import type { Metadata } from 'next';
import { Newsreader } from 'next/font/google';
import { redirect } from 'next/navigation';
import { NextIntlClientProvider } from 'next-intl';
import {
  JsonLd,
  softwareAppJsonLd
} from '@/features/marketing/components/json-ld';
import { getLandingCopy } from '@/features/marketing/landing-v2/copy.server';
import { buildMetadata } from '@/features/marketing/seo';
import { LandingPage } from '@/features/marketing/landing-v2/landing';
import { LANDING_HOME } from '@/features/marketing/landing-v2/paths';
import { SITE_URL } from '@/features/marketing/site';

const editorial = Newsreader({
  subsets: ['latin'],
  style: 'italic',
  weight: '500',
  variable: '--font-editorial'
});

export async function generateMetadata(): Promise<Metadata> {
  const { locale, messages } = await getLandingCopy();
  return buildMetadata({
    title: messages.meta.title,
    description: messages.meta.description,
    locale,
    path: LANDING_HOME
  });
}

export default async function HomePage() {
  const { userId } = await auth();
  if (userId) redirect('/dashboard/call');
  const { locale, messages } = await getLandingCopy();
  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <LandingPage className={editorial.variable} />
      <JsonLd
        data={softwareAppJsonLd({
          name: 'Ringee',
          description: messages.meta.description,
          url: SITE_URL
        })}
      />
    </NextIntlClientProvider>
  );
}
