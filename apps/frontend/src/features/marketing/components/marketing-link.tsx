'use client';

import Link from 'next/link';
import type { ComponentProps } from 'react';
import { localizedHref, marketingLocaleFromPath } from '../locale';
import { useMarketingLocale } from '../locale.client';
import { REQUEST_DEMO_URL } from '../site';

/**
 * App Router preserves layouts on client navigation. Crossing the marketing
 * language boundary must reload the document so html.lang, the server footer
 * and the root next-intl provider resolve from the new URL together.
 */
export function MarketingLink({ href, ...props }: ComponentProps<typeof Link>) {
  const locale = useMarketingLocale();
  if (
    typeof href === 'string' &&
    href.startsWith('/') &&
    !href.startsWith('//')
  ) {
    const path = href.split(/[?#]/, 1)[0];
    const target =
      props.hrefLang || marketingLocaleFromPath(path) === 'es'
        ? href
        : localizedHref(href, locale);
    const destination = target.split(/[?#]/, 1)[0];
    const targetLocale = marketingLocaleFromPath(destination);
    if (targetLocale !== locale) {
      return (
        <a {...props} href={target}>
          {props.children}
          {locale === 'es' &&
            destination !== REQUEST_DEMO_URL &&
            !props.hrefLang && <small className='ml-1 opacity-70'>(EN)</small>}
        </a>
      );
    }
    return <Link {...props} href={target} />;
  }
  return <Link {...props} href={href} />;
}
