import { DetailLayout } from '@/features/marketing/components/detail-layout';
import {
  DetailHero,
  RelatedLinks
} from '@/features/marketing/components/detail';
import { GUIDES } from '@/features/marketing/content/guides';
import { buildMetadata } from '@/features/marketing/seo';

export const metadata = buildMetadata({
  title: 'Outbound Calling and AI Voice Agent Guides | Ringee',
  description:
    'Read guides to power dialing, call labeling, contact permissions, AI voice agents and cold calling scripts.',
  path: '/guides'
});

export default function GuidesPage() {
  return (
    <DetailLayout
      items={[
        { name: 'Home', href: '/' },
        { name: 'Guides', href: '/guides' }
      ]}
    >
      <DetailHero
        eyebrow='Guides'
        title='Outbound calling and AI voice agent guides'
        intro={[
          'Prepare your calls, choose a dialing mode, and check which rules apply before you start.'
        ]}
      />
      <RelatedLinks
        title='Read the guides'
        items={GUIDES.map((guide) => ({
          name: guide.title,
          href: `/guides/${guide.slug}`,
          tagline: guide.description
        }))}
      />
    </DetailLayout>
  );
}
