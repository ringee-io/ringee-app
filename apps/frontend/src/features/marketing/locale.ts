import { ES_MARKETING_ROUTES } from './content/es/routes';
import { SITE_URL } from './site';

export type MarketingLocale = 'en' | 'es';

const spanishByEnglish: Readonly<Record<string, string>> = ES_MARKETING_ROUTES;
const englishBySpanish = new Map(
  Object.entries(ES_MARKETING_ROUTES).map(([en, es]) => [es as string, en])
);

export function marketingLocaleFromPath(path: string): MarketingLocale {
  return path === '/es' || path.startsWith('/es/') ? 'es' : 'en';
}

export function localizedHref(href: string, locale: MarketingLocale): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href;
  const [, path, suffix] = href.match(/^([^?#]*)(.*)$/)!;
  const english = englishBySpanish.get(path) ?? path;
  const localized =
    locale === 'es' ? (spanishByEnglish[english] ?? path) : english;
  return `${localized}${suffix}`;
}

export function languageAlternates(path: string) {
  const english = englishBySpanish.get(path) ?? path;
  const spanish = spanishByEnglish[english];
  if (!spanish) return undefined;
  const englishUrl = english === '/' ? SITE_URL : `${SITE_URL}${english}`;
  return {
    en: englishUrl,
    es: `${SITE_URL}${spanish}`,
    'x-default': englishUrl
  };
}
