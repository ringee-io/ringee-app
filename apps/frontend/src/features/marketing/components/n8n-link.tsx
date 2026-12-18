'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { captureClientEvent } from '@ringee/frontend-shared/lib/analytics/posthog';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { MarketingLink } from './marketing-link';
import { REQUEST_DEMO_URL, SIGN_UP_URL } from '../site';

type N8nAction =
  | 'access_request'
  | 'registration'
  | 'agency_inquiry'
  | 'template_download'
  | 'npm'
  | 'documentation'
  | 'repository'
  | 'templates'
  | 'pricing'
  | 'demo';

/**
 * A link on the n8n page that records which call to action was used. Uses
 * Ringee's existing analytics client, without requiring Clerk on marketing.
 * The button variants are the site's `ButtonLink`, so the page's buttons match
 * every other marketing page; `plain` leaves the styling to the caller.
 */
export function N8nLink({
  href,
  action,
  placement,
  templateId,
  variant = 'text',
  size = 'default',
  children,
  className,
  download,
  external = false
}: {
  href: string;
  action: N8nAction;
  placement: string;
  templateId?: string;
  variant?: 'primary' | 'secondary' | 'text' | 'plain';
  /** `lg` for the closing call to action, as on `ButtonLink`. */
  size?: 'default' | 'lg';
  children: ReactNode;
  className?: string;
  download?: string;
  external?: boolean;
}) {
  const isAccount =
    action === 'access_request' ||
    action === 'agency_inquiry' ||
    action === 'registration';
  const templateCampaign = templateId
    ? '&utm_source=n8n&utm_medium=template&utm_campaign=ringee_workflows&utm_content=' +
      encodeURIComponent(templateId)
    : '';
  const initialHref = isAccount
    ? `${action === 'registration' ? SIGN_UP_URL : REQUEST_DEMO_URL}?ref=n8n&integration=n8n${action === 'agency_inquiry' ? '&interest=agency' : ''}${templateCampaign}`
    : href;
  const [destination, setDestination] = useState(initialHref);

  useEffect(() => {
    if (!isAccount) return;
    const url = new URL(initialHref, window.location.origin);
    const current = new URLSearchParams(window.location.search);
    // Only existing campaign/referral fields travel to the account form.
    // Never copy arbitrary query parameters, credentials, or personal data.
    for (const key of [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_content',
      'utm_term',
      'ref'
    ]) {
      const value = current.get(key);
      if (value) url.searchParams.set(key, value.slice(0, 80));
    }
    url.searchParams.set('integration', 'n8n');
    setDestination(`${url.pathname}${url.search}`);
  }, [initialHref, isAccount]);

  return (
    <MarketingLink
      href={destination}
      data-marketing-action={variant === 'plain' ? undefined : variant}
      download={download}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      onClick={() =>
        captureClientEvent('integration_action_clicked', {
          integration: 'n8n',
          action,
          placement,
          ...(templateId ? { template_id: templateId } : {})
        })
      }
      className={cn(
        (variant === 'primary' || variant === 'secondary') && [
          'focus-visible:ring-offset-background inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-all focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:outline-none active:scale-[0.98]',
          size === 'lg' ? 'h-14 px-8 text-base' : 'h-12 px-6 text-sm'
        ],
        variant === 'primary' &&
          'bg-emerald-700 text-white shadow-lg shadow-emerald-700/20 hover:bg-emerald-700/90 hover:shadow-xl hover:shadow-emerald-700/30',
        variant === 'secondary' &&
          'border-border/80 hover:bg-muted/60 border bg-transparent',
        variant === 'text' &&
          'inline-flex items-center gap-1.5 rounded-md text-sm font-semibold text-emerald-700 underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:outline-none dark:text-emerald-400',
        className
      )}
    >
      {children}
    </MarketingLink>
  );
}
