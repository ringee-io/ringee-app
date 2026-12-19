export { REQUEST_DEMO_URL as LANDING_REQUEST_URL } from '../site';

export const LANDING_HOME = '/';

const PAGES = new Set([
  LANDING_HOME,
  '/about',
  '/apps',
  '/ai-cold-calling',
  '/byoc',
  '/cold-calling-software',
  '/dialer-sdk',
  '/machine',
  '/open-source',
  '/power-dialer',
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
  'guides',
  'integrations',
  'phone-numbers',
  'pricing-guides',
  'use-cases'
]);

/** Paths that render a LandingShell and can take part in its view transition. */
export function isLandingPath(path: string) {
  const englishPath = path === '/es' ? '/' : path.replace(/^\/es(?=\/)/, '');
  const [, section] = englishPath.split('/');
  return (
    path.startsWith('/es/') ||
    PAGES.has(englishPath) ||
    COLLECTIONS.has(section)
  );
}
