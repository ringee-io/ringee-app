'use client';
import { useLocale } from 'next-intl';

export function useMarketingLocale() {
  const locale = useLocale();
  // Match the page copy from the nearest next-intl provider.
  return locale.startsWith('es') ? 'es' : 'en';
}
