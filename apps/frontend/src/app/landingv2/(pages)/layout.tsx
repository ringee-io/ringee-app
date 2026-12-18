import type { Metadata } from 'next';
import { Newsreader } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { SupportChat } from '@/components/layout/support-chat';
import { AskAi } from '@/features/marketing/components/ask-ai';
import { ContentShell } from '@/features/marketing/landing-v2/content-shell';
import {
  cx,
  landingText,
  LANDING_COPY,
  LANDING_HOME,
  LANDING_LOCALE,
  LANDING_REQUEST_URL
} from '@/features/marketing/landing-v2/copy';
import { DemoVideo } from '@/features/marketing/landing-v2/demo';
import { Header } from '@/features/marketing/landing-v2/header';
import { LandingLink } from '@/features/marketing/landing-v2/navigate';
import { Arrow } from '@/features/marketing/landing-v2/parts';
import { SiteFooter } from '@/features/marketing/landing-v2/site-footer';
import { TopBanner } from '@/features/marketing/landing-v2/top-banner';
import { Wordmark } from '@/features/marketing/landing-v2/wordmark';
import s from '@/features/marketing/landing-v2/landing.module.css';
import styles from '@/features/marketing/landing-v2/content.module.css';

const editorial = Newsreader({
  subsets: ['latin'],
  style: 'italic',
  weight: '500',
  variable: '--font-editorial'
});

export const metadata: Metadata = {
  robots: { index: false, follow: false }
};

export default function LandingV2PagesLayout({
  children
}: {
  children: ReactNode;
}) {
  const t = landingText();

  return (
    <ContentShell
      className={editorial.variable}
      header={
        <NextIntlClientProvider locale={LANDING_LOCALE} messages={LANDING_COPY}>
          <div className={styles.banner}>
            <TopBanner />
          </div>
          <Header home={LANDING_HOME} pageLinks />
        </NextIntlClientProvider>
      }
      closing={
        <div className={cx(s.cz, styles.closing)}>
          <section className={styles.invite}>
            <h2 data-rv='' data-toc-ignore>
              {t('closing.title')}
            </h2>
            <p className={s.lede} data-rv=''>
              {t('closing.text')}
            </p>
            <LandingLink
              className={s.btn}
              href={LANDING_REQUEST_URL}
              data-access
              data-rv=''
            >
              {t('closing.request')} <Arrow />
            </LandingLink>
          </section>
          <Wordmark />
        </div>
      }
      footer={
        <>
          <SiteFooter />
          <NextIntlClientProvider
            locale={LANDING_LOCALE}
            messages={LANDING_COPY}
          >
            <DemoVideo />
          </NextIntlClientProvider>
          <AskAi />
          <SupportChat />
        </>
      }
    >
      <NextIntlClientProvider locale={LANDING_LOCALE}>
        {children}
      </NextIntlClientProvider>
    </ContentShell>
  );
}
