import { COMMERCIAL_N8N_TEMPLATES } from '@/features/marketing/content/n8n-commercial';
import type { MetadataRoute } from 'next';
import { languageAlternates } from '@/features/marketing/locale';
import { ES_MARKETING_ROUTES } from '@/features/marketing/content/es/routes';
import { SPANISH_TOPICS } from '@/features/marketing/content/es/market-pages';
import { GUIDES } from '@/features/marketing/content/guides';
import {
  PRICING_CHECKED_ON,
  PRICING_GUIDES
} from '@/features/marketing/content/pricing-guides';

import { SITE_LAST_MODIFIED, SITE_URL } from '@/features/marketing/site';
import { FEATURES } from '@/features/marketing/content/features';
import { INTEGRATIONS } from '@/features/marketing/content/integrations';
import { USE_CASES } from '@/features/marketing/content/use-cases';
import { COMPARISONS } from '@/features/marketing/content/comparisons';
import { ALTERNATIVES } from '@/features/marketing/content/alternatives';
import { SOLUTIONS } from '@/features/marketing/content/solutions';
import {
  listCountryTypePairs,
  PHONE_NUMBER_COUNTRIES
} from '@/features/marketing/content/phone-numbers';

/**
 * Sitemap for the public marketing site. Only valid, indexable public routes
 * are listed. Include a lastmod only when the content revision is known.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const staticPaths: { path: string; priority: number }[] = [
    { path: '/', priority: 1 },
    { path: '/ai-voice-agents', priority: 0.9 },
    { path: '/pricing', priority: 0.9 },
    { path: '/phone-numbers', priority: 0.9 },
    { path: '/request-demo', priority: 0.9 },
    { path: '/features', priority: 0.8 },
    { path: '/integrations', priority: 0.8 },
    { path: '/apps', priority: 0.8 },
    { path: '/dialer-sdk', priority: 0.8 },
    { path: '/use-cases', priority: 0.8 },
    { path: '/alternatives', priority: 0.8 },
    { path: '/guides', priority: 0.7 },
    { path: '/pricing-guides', priority: 0.8 },
    { path: '/security', priority: 0.7 },
    { path: '/open-source', priority: 0.7 },
    { path: '/self-hosted', priority: 0.7 },
    { path: '/about', priority: 0.6 },
    { path: '/wall-of-love', priority: 0.6 },
    // The machine rendering of the home page — indexable, and the entry point
    // an AI crawler is most likely to quote from.
    { path: '/machine', priority: 0.6 },
    { path: '/privacy', priority: 0.3 },
    { path: '/terms', priority: 0.3 },
    { path: '/support', priority: 0.4 }
  ];

  const featurePaths = FEATURES.map((feature) => ({
    path: `/features/${feature.slug}`,
    priority: 0.7
  }));
  const integrationPaths = INTEGRATIONS.map((integration) => ({
    path: `/integrations/${integration.slug}`,
    priority: 0.7
  }));
  const useCasePaths = USE_CASES.map((useCase) => ({
    path: `/use-cases/${useCase.slug}`,
    priority: 0.7
  }));
  const comparisonPaths = COMPARISONS.map((comparison) => ({
    path: `/compare/${comparison.slug}`,
    priority: 0.7
  }));
  // Solution pages answer a buying search each (sales dialer, AI outbound
  // calling, AI SDR, BYOC), so they rank with the main product pages.
  const solutionPaths = SOLUTIONS.map((solution) => ({
    path: solution.path,
    priority: 0.9
  }));
  const alternativesPaths = ALTERNATIVES.map((page) => ({
    path: `/alternatives/${page.slug}`,
    priority: 0.7
  }));
  // One page per country, then one per country/number-type pair. Both are
  // generated from the committed pricing snapshot, so the sitemap can never
  // list a country page that was not built.
  const countryPaths = PHONE_NUMBER_COUNTRIES.map((country) => ({
    path: `/phone-numbers/${country.slug}`,
    priority: 0.7
  }));
  const numberTypePaths = listCountryTypePairs().map((pair) => ({
    path: `/phone-numbers/${pair.country}/${pair.type}`,
    priority: 0.6
  }));

  return [
    ...Array.from(
      new Set([
        ...Object.values(ES_MARKETING_ROUTES),
        ...SPANISH_TOPICS.map(({ slug }) => `/es/${slug}`)
      ]),
      (path) => ({
        path,
        priority: 0.7
      })
    ),
    ...staticPaths,
    ...GUIDES.map(({ slug }) => ({ path: `/guides/${slug}`, priority: 0.7 })),
    ...PRICING_GUIDES.map(({ slug }) => ({
      path: `/pricing-guides/${slug}`,
      priority: 0.7
    })),
    ...COMMERCIAL_N8N_TEMPLATES.map((template) => ({
      path: '/integrations/n8n/templates/' + template.slug,
      priority: 0.8
    })),
    ...solutionPaths,
    ...featurePaths,
    ...integrationPaths,
    ...useCasePaths,
    ...comparisonPaths,
    ...alternativesPaths,
    ...countryPaths,
    ...numberTypePaths
  ].map(({ path, priority }) => ({
    url: path === '/' ? SITE_URL : `${SITE_URL}${path}`,
    alternates: { languages: languageAlternates(path) },
    ...(path === '/' || path === '/es'
      ? { lastModified: SITE_LAST_MODIFIED }
      : {}),
    ...(path.startsWith('/pricing-guides/')
      ? { lastModified: PRICING_CHECKED_ON }
      : {}),
    changeFrequency: 'weekly',
    priority
  }));
}
