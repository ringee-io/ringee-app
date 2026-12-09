import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { SharedCallPage } from '@/features/call-share/components/shared-call-page';

/**
 * A shared call (CALL-017): `ringee.io/c/<token>`. The token is the only
 * credential, so the page is never indexed, sends no referrer, and names
 * nobody until it is opened — a link preview shows Ringee, not the call.
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('activities.sharedCall');
  const title = t('metaTitle');
  const description = t('metaDescription');
  return {
    title,
    description,
    referrer: 'no-referrer',
    robots: {
      index: false,
      follow: false,
      nocache: true,
      googleBot: { index: false, follow: false }
    },
    alternates: { canonical: null },
    openGraph: { type: 'website', siteName: 'Ringee', title, description },
    twitter: { card: 'summary', title, description }
  };
}

export default async function SharedCallRoute({
  params
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <SharedCallPage token={token} />;
}
