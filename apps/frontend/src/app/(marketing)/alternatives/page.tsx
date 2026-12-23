import { MarketingLink as Link } from '@/features/marketing/components/marketing-link';
import type { Metadata } from 'next';
import { ArrowRight } from 'lucide-react';

import { buildMetadata } from '@/features/marketing/seo';
import { DetailLayout } from '@/features/marketing/components/detail-layout';
import {
  Card,
  Container,
  Section,
  SectionHeading
} from '@/features/marketing/components/primitives';
import { FaqSection } from '@/features/marketing/components/faq';
import { ALTERNATIVES } from '@/features/marketing/content/alternatives';
import { COMPARISONS } from '@/features/marketing/content/comparisons';
import { CALL_RATE_FROM } from '@/features/marketing/content/phone-numbers';
import { PRICING, SOURCE_LICENSE } from '@/features/marketing/site';

export const metadata: Metadata = buildMetadata({
  title: 'Calling Software Alternatives & Comparisons | Ringee',
  description:
    'Compare calling software alternatives by pricing model, sales dialer, AI voice agents, CRM integration and the work required to switch.',
  path: '/alternatives'
});

const DIFFERENTIATORS = [
  {
    title: 'Flat pricing, no per-user tax',
    body: `Free for one person, then a flat $${PRICING.organization.price}/month per organization with unlimited users. A subscription at $30 per seat would cost a 12-person team $360 per month before usage.`
  },
  {
    title: 'Open source & self-hostable',
    body: `Ringee’s platform code is on GitHub under ${SOURCE_LICENSE.name}. You can audit it and run it on your own infrastructure.`
  },
  {
    title: 'Human + AI calling',
    body: 'Ringee is one calling stack for both operators: teammates can dial from its apps and SDK, while configured AI voice agents place outbound calls and hold conversations. MCP connects the whole workflow.'
  },
  {
    title: 'Pay-as-you-go calling',
    body: `Calling credits are billed separately from ${CALL_RATE_FROM}/min, so you only pay for the minutes you actually use instead of bundled-minute tiers.`
  }
];

const ALTERNATIVES_FAQS = [
  {
    question: 'What is the best alternative to per-user calling software?',
    answer:
      'If you want to avoid per-user pricing, Ringee offers a free plan for individuals and a flat $20/month organization plan with unlimited users, plus pay-as-you-go calling. It is also open source and self-hostable, unlike Aircall, JustCall, Kixie, and Orum.'
  },
  {
    question: 'How should I compare calling software prices?',
    answer:
      'Estimate the price for your calling team and usage separately. Check seat minimums, annual commitments, included minutes and the add-ons you need. The pricing guides show examples using each vendor’s published rates or quote policy.'
  },
  {
    question: 'Is there a free Ringee plan?',
    answer:
      'Yes. The Freelancer plan is $0/month for one person and includes the manual dialer, AI voice agents, recording, transcription, meetings, integrations, and AI orchestration. Campaigns require an Organization workspace.'
  }
];

export default function AlternativesPage() {
  return (
    <DetailLayout
      items={[
        { name: 'Home', href: '/' },
        { name: 'Alternatives', href: '/alternatives' }
      ]}
    >
      <Section className='pt-8 pb-4'>
        <Container className='max-w-3xl'>
          <h1 className='text-4xl font-bold tracking-tight text-balance sm:text-5xl'>
            Calling software alternatives and comparisons
          </h1>
          <p className='text-muted-foreground mt-6 text-lg text-pretty'>
            Looking for a different sales dialer or AI calling platform? Start
            with alternatives to the tool you use today. Each shortlist compares
            pricing models, calling capabilities and who the options fit. For a
            closer look at Ringee, use the direct comparisons below.
          </p>
          <p className='mt-4 text-sm'>
            <Link className='text-primary underline' href='/pricing-guides'>
              Browse dated pricing guides
            </Link>
          </p>
        </Container>
      </Section>

      <Section>
        <Container>
          <SectionHeading
            title='Choose the tool you want to replace'
            description='Shortlists for each provider, with Ringee listed first because we make it. Compare the options against the way your team calls.'
            align='left'
          />
          <div className='mt-10 grid gap-6 sm:grid-cols-2'>
            {ALTERNATIVES.map((page) => (
              <Link key={page.slug} href={`/alternatives/${page.slug}`}>
                <Card className='hover:border-foreground/30 flex h-full flex-col transition-colors'>
                  <div className='flex items-center justify-between gap-2'>
                    <h3 className='text-lg font-semibold'>
                      {page.competitor} alternatives
                    </h3>
                    <ArrowRight className='text-muted-foreground h-4 w-4' />
                  </div>
                  <p className='text-muted-foreground mt-2 text-sm text-pretty'>
                    {page.options
                      .slice(1)
                      .map((option) => option.name)
                      .join(', ')}{' '}
                    and Ringee, compared on pricing model and fit.
                  </p>
                </Card>
              </Link>
            ))}
          </div>
        </Container>
      </Section>

      <Section className='pt-0'>
        <Container>
          <SectionHeading
            title='Compare Ringee with your current calling platform'
            description='Check the differences in pricing, dialer modes, AI voice agents and integrations before switching.'
            align='left'
          />
          <div className='mt-10 grid gap-6 sm:grid-cols-2'>
            {COMPARISONS.map((comparison) => (
              <Link key={comparison.slug} href={`/compare/${comparison.slug}`}>
                <Card className='hover:border-foreground/30 flex h-full flex-col transition-colors'>
                  <div className='flex items-center justify-between gap-2'>
                    <h3 className='text-xl font-semibold'>
                      Ringee vs {comparison.competitor}
                    </h3>
                    <ArrowRight className='text-muted-foreground h-4 w-4' />
                  </div>
                  <p className='text-muted-foreground mt-2 text-sm text-pretty'>
                    {comparison.competitorBlurb}
                  </p>
                </Card>
              </Link>
            ))}
          </div>
        </Container>
      </Section>

      <Section className='bg-muted/20'>
        <Container>
          <SectionHeading
            eyebrow='Why switch'
            title='What sets Ringee apart'
            description='The differences that show up no matter which tool you compare against.'
          />
          <div className='mt-10 grid gap-6 md:grid-cols-2'>
            {DIFFERENTIATORS.map((item) => (
              <Card key={item.title} className='h-full'>
                <h3 className='text-lg font-semibold'>{item.title}</h3>
                <p className='text-muted-foreground mt-2 text-sm text-pretty'>
                  {item.body}
                </p>
              </Card>
            ))}
          </div>
        </Container>
      </Section>

      <FaqSection faqs={ALTERNATIVES_FAQS} />
    </DetailLayout>
  );
}
