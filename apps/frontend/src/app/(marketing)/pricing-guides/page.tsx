import { DetailLayout } from '@/features/marketing/components/detail-layout';
import {
  DetailHero,
  RelatedLinks
} from '@/features/marketing/components/detail';
import { PRICING_GUIDES } from '@/features/marketing/content/pricing-guides';
import { buildMetadata } from '@/features/marketing/seo';

export const metadata = buildMetadata({
  title: 'Sales Dialer & AI Voice Agent Pricing Guides | Ringee',
  description:
    'Compare subscription, quote and per-minute pricing for sales dialers and AI voice agents. Each guide links to a dated official source.',
  path: '/pricing-guides'
});

export default function PricingGuidesPage() {
  return (
    <DetailLayout
      items={[
        { name: 'Home', href: '/' },
        { name: 'Pricing guides', href: '/pricing-guides' }
      ]}
    >
      <DetailHero
        eyebrow='Pricing guides'
        title='Pricing guides for dialers and AI voice agents'
        intro={[
          'See how team size, calling volume and provider terms change the cost of outbound calling.'
        ]}
      />
      <RelatedLinks
        title='Browse the pricing guides'
        items={PRICING_GUIDES.map((guide) => ({
          name: `${guide.name} pricing`,
          href: `/pricing-guides/${guide.slug}`,
          tagline: guide.description
        }))}
      />
    </DetailLayout>
  );
}
