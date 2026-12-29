import type { AssistantPageId, PageHint } from '../types';

/** Where the button goes on the pages that keep their own field below. */
export const TOOLBAR_SLOT = 'assistant-toolbar-slot';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const within = (pathname: string, section: string) =>
  pathname === `/dashboard/${section}` ||
  pathname.startsWith(`/dashboard/${section}/`);

/** What the server is told about where the person is, ids it will check. */
export function pageHintOf(pathname: string): PageHint {
  const [, section, id] = pathname.split('/').filter(Boolean);
  const known = id && UUID.test(id) ? id : undefined;
  return {
    path: pathname,
    ...(known && section === 'contact' ? { contactId: known } : {}),
    ...(known && section === 'call' ? { callId: known } : {}),
    ...(known && section === 'campaigns' ? { campaignId: known } : {})
  };
}

/**
 * How the assistant shows on a page. The bar, unless the page writes at the
 * bottom itself: AI Agents' chat and the Inbox's reply box keep that place and
 * it shrinks to a button. A campaign session has the page to itself.
 */
export function placeOf(pathname: string): 'bar' | 'button' | 'hidden' {
  if (within(pathname, 'dialer')) return 'hidden';
  if (within(pathname, 'ai') || within(pathname, 'inbox')) return 'button';
  return 'bar';
}

/** The pages it can offer. `settings` is a dialog, opened over any page. */
export const PAGE_PATHS: Record<
  Exclude<AssistantPageId, 'settings'>,
  string
> = {
  ai_agents: '/dashboard/ai',
  call: '/dashboard/call',
  contacts: '/dashboard/contact',
  lists: '/dashboard/lists',
  activities: '/dashboard/activities',
  callbacks: '/dashboard/callbacks',
  meetings: '/dashboard/meetings',
  campaigns: '/dashboard/campaigns',
  dnc: '/dashboard/dnc',
  ai_voice_agents: '/dashboard/ai-voice-agents',
  integrations: '/dashboard/settings/integrations',
  numbers: '/dashboard/buy-number',
  billing: '/dashboard/billing'
};
