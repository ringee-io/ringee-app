'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { MarketingHrefContext } from '../components/marketing-link';
import { PageTocContext } from '../components/page-toc';
import { cx } from './copy';
import { landingHref } from './paths';
import { LandingShell } from './shell';
import s from './landing.module.css';
import styles from './content.module.css';

export function ContentShell({
  className,
  header,
  footer,
  closing,
  children
}: {
  className: string;
  header: ReactNode;
  footer: ReactNode;
  closing: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();

  return (
    <LandingShell key={pathname} className={className}>
      {header}
      <main id='top' className={cx(s.w, s.rx, styles.main)}>
        <MarketingHrefContext.Provider value={landingHref}>
          <PageTocContext.Provider value={false}>
            <div className={styles.content}>{children}</div>
          </PageTocContext.Provider>
        </MarketingHrefContext.Provider>
        {closing}
      </main>
      {footer}
    </LandingShell>
  );
}
