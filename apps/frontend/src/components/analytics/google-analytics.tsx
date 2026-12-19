'use client';

import { usePathname } from 'next/navigation';
import Script from 'next/script';
import { useEffect, useState } from 'react';
import { isLandingPath } from '@/features/marketing/landing-v2/paths';

const interactionEvents = ['pointerdown', 'keydown', 'scroll'] as const;

export function GoogleAnalytics({ measurementId }: { measurementId: string }) {
  const pathname = usePathname();
  const [ready, setReady] = useState(false);
  const protectedUrl = pathname.startsWith('/c/');
  const defer = isLandingPath(pathname);

  useEffect(() => {
    if (protectedUrl || !defer || ready) return;

    const activate = () => setReady(true);
    for (const event of interactionEvents) {
      window.addEventListener(event, activate, { passive: true });
    }
    return () => {
      for (const event of interactionEvents)
        window.removeEventListener(event, activate);
    };
  }, [protectedUrl, defer, ready]);

  if (protectedUrl || (defer && !ready)) return null;

  return (
    <>
      <Script id='gtag-init' strategy='afterInteractive'>
        {`window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', ${JSON.stringify(measurementId)}, { page_path: window.location.pathname });`}
      </Script>
      <Script
        strategy='afterInteractive'
        src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}`}
      />
    </>
  );
}
