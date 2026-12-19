import { formatMonthly, getPhoneNumberCountry } from '../phone-numbers';
import { languageAlternates, localizedHref } from '../../locale';
import { buildMetadata, fitDescription, fitTitle } from '../../seo';

const names = {
  'united-states-of-america': 'Estados Unidos',
  mexico: 'México',
  spain: 'España',
  colombia: 'Colombia'
} as const;

export const ES_NUMBER_SLUGS = {
  mexico: 'mexico',
  espana: 'spain',
  colombia: 'colombia'
} as const;

export function getSpanishNumbers(slug: keyof typeof names) {
  const country = getPhoneNumberCountry(slug);
  if (!country) return undefined;
  const name = names[slug];
  const englishPath = `/phone-numbers/${slug}`;
  const path = localizedHref(englishPath, 'es');
  const from = formatMonthly(country.fromMonthlyUsd);
  const title =
    slug === 'united-states-of-america'
      ? 'Número de Estados Unidos para empresas'
      : `Números virtuales de ${name} para empresas`;
  return { country, name, path, englishPath, from, title };
}

export function spanishNumberMetadata(
  numbers: NonNullable<ReturnType<typeof getSpanishNumbers>>
) {
  return buildMetadata({
    title: fitTitle([
      `${numbers.title} desde ${numbers.from}/mes | Ringee`,
      `${numbers.title} desde ${numbers.from}/mes`
    ]),
    description: fitDescription([
      `Consigue un número de ${numbers.name} desde ${numbers.from} al mes. Llama desde el navegador, consulta la disponibilidad y paga las llamadas por uso.`
    ]),
    path: numbers.path,
    locale: 'es',
    languages: languageAlternates(numbers.path)
  });
}
