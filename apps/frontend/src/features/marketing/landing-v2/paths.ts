export { REQUEST_DEMO_URL as LANDING_REQUEST_URL } from '../site';

export const LANDING_HOME = '/';

const PAGES = new Set([
  LANDING_HOME,
  '/about',
  '/apps',
  '/byoc',
  '/dialer-sdk',
  '/machine',
  '/open-source',
  '/pricing',
  '/privacy',
  '/request-demo',
  '/sales-dialer',
  '/security',
  '/self-hosted',
  '/support',
  '/terms',
  '/wall-of-love'
]);

const COLLECTIONS = new Set([
  'ai-voice-agents',
  'alternatives',
  'compare',
  'features',
  'integrations',
  'phone-numbers',
  'use-cases'
]);

/** Paths that render a LandingShell and can take part in its view transition. */
export function isLandingPath(path: string) {
  const [, section] = path.split('/');
  return PAGES.has(path) || COLLECTIONS.has(section);
}
