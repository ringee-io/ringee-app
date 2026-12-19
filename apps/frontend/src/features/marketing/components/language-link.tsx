import { MarketingLink as Link } from './marketing-link';
import {
  languageAlternates,
  localizedHref,
  type MarketingLocale
} from '../locale';
import { Container } from './primitives';

export function LanguageLink({
  path,
  locale
}: {
  path: string;
  locale: MarketingLocale;
}) {
  if (!languageAlternates(path)) return null;
  const alternate = locale === 'es' ? 'en' : 'es';
  return (
    <Container className='pt-4'>
      <Link
        className='text-muted-foreground hover:text-foreground text-sm underline underline-offset-4'
        href={localizedHref(path, alternate)}
        hrefLang={alternate}
        lang={alternate}
      >
        {locale === 'es' ? 'Read in English' : 'Leer en español'}
      </Link>
    </Container>
  );
}
