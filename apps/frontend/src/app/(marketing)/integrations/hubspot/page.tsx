import type { Metadata } from 'next';
import { HubspotIntegrationPage } from '@/features/marketing/components/hubspot-page';
import { JsonLd } from '@/features/marketing/components/json-ld';
import {
  HUBSPOT,
  HUBSPOT_METADATA
} from '@/features/marketing/content/hubspot';
import { MARKETING_VIDEOS } from '@/features/marketing/content/videos';
import { buildMetadata } from '@/features/marketing/seo';
import { SITE_URL } from '@/features/marketing/site';

const path = '/integrations/hubspot';
const url = `${SITE_URL}${path}`;
const demo = MARKETING_VIDEOS['ringee-for-hubspot'];

export const metadata: Metadata = buildMetadata({
  ...HUBSPOT_METADATA,
  path
});

export default function HubspotPage() {
  return (
    <>
      <HubspotIntegrationPage />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          '@id': `${url}#webpage`,
          url,
          name: HUBSPOT_METADATA.title,
          description: HUBSPOT_METADATA.description,
          inLanguage: 'en',
          isPartOf: { '@id': `${SITE_URL}/#website` },
          about: { '@id': `${SITE_URL}/#software` },
          mentions: {
            '@type': 'SoftwareApplication',
            name: 'HubSpot',
            applicationCategory: 'BusinessApplication',
            url: 'https://www.hubspot.com'
          },
          significantLink: HUBSPOT.marketplaceUrl,
          video: { '@id': `${url}#demo` }
        }}
      />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'VideoObject',
          '@id': `${url}#demo`,
          name: 'How to call a HubSpot contact with Ringee',
          description: demo.label,
          thumbnailUrl: `${SITE_URL}${demo.src}-poster.jpg`,
          contentUrl: `${SITE_URL}${demo.src}.mp4`,
          uploadDate: `${demo.version}T00:00:00Z`,
          duration: 'PT34S',
          inLanguage: 'en',
          publisher: { '@id': `${SITE_URL}/#organization` }
        }}
      />
    </>
  );
}
