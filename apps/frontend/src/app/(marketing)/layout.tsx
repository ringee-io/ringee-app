import { Newsreader } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { SupportChat } from '@/components/layout/support-chat';
import { AskAi } from '@/features/marketing/components/ask-ai';
import {
  JsonLd,
  organizationJsonLd,
  webSiteJsonLd
} from '@/features/marketing/components/json-ld';
import { ContentShell } from '@/features/marketing/landing-v2/content-shell';
import {
  cx,
  LANDING_HOME,
  LANDING_REQUEST_URL
} from '@/features/marketing/landing-v2/copy';
import {
  getLandingCopy,
  landingText
} from '@/features/marketing/landing-v2/copy.server';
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

export default async function MarketingLayout({
  children
}: {
  children: ReactNode;
}) {
  const { locale, messages } = await getLandingCopy();
  const t = await landingText();

  return (
    <ContentShell
      className={editorial.variable}
      header={
        <NextIntlClientProvider
          locale={locale}
          messages={{ nav: messages.nav, banner: messages.banner }}
        >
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
            locale={locale}
            messages={{ demo: messages.demo }}
          >
            <DemoVideo />
          </NextIntlClientProvider>
          <AskAi />
          <SupportChat />
          <JsonLd data={organizationJsonLd()} />
          <JsonLd data={webSiteJsonLd()} />
        </>
      }
    >
      {children}
    </ContentShell>
  );
}
