import { notFound } from 'next/navigation';
import { DetailLayout } from '@/features/marketing/components/detail-layout';
import {
  DetailHero,
  NamedSection,
  RelatedLinks
} from '@/features/marketing/components/detail';
import { ScalabilityCalculator } from '@/features/marketing/components/scalability-calculator';
import {
  getPricingGuide,
  PRICING_CHECKED_ON,
  PRICING_GUIDES,
  PRICING_REVIEW_BY,
  type PricingGuide
} from '@/features/marketing/content/pricing-guides';
import { buildMetadata } from '@/features/marketing/seo';
import { PRICING } from '@/features/marketing/site';

type Params = { params: Promise<{ slug: string }> };
const seats = [5, 10, 25];

export function generateStaticParams() {
  return PRICING_GUIDES.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Params) {
  const guide = getPricingGuide((await params).slug);
  if (!guide) notFound();
  return buildMetadata({
    title: guide.title,
    description: guide.description,
    path: `/pricing-guides/${guide.slug}`,
    modified: PRICING_CHECKED_ON
  });
}

function money(value: number, currency = 'USD') {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2
  }).format(value);
}

function CostTable({
  columns,
  rows,
  label
}: {
  columns: string[];
  rows: string[][];
  label: string;
}) {
  return (
    <div className='overflow-x-auto rounded-xl border'>
      <table aria-label={label} className='w-full text-left text-sm'>
        <thead className='bg-muted/50'>
          <tr>
            {columns.map((column) => (
              <th key={column} scope='col' className='p-4'>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, ...values]) => (
            <tr key={name} className='border-t'>
              <th scope='row' className='p-4 font-medium'>
                {name}
              </th>
              {values.map((value, index) => (
                <td key={columns[index + 1]} className='p-4 tabular-nums'>
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Costs({ guide }: { guide: PricingGuide }) {
  const { billing } = guide;
  if (billing.kind === 'usage') {
    return (
      <NamedSection title='Example usage bill' description={billing.unit}>
        <CostTable
          label='Example voice usage bill in USD'
          columns={['Rate', 'Cost per minute', 'Example total']}
          rows={billing.prices.map(({ name, monthly, perMinute }) => [
            name,
            money(perMinute),
            money(monthly + billing.minutes * perMinute)
          ])}
        />
      </NamedSection>
    );
  }

  const teamColumns = [
    'Plan or scenario',
    ...seats.map((count) => `${count} users`)
  ];
  const ringeeRow = [
    'Ringee Organization (USD)',
    ...seats.map(() => money(PRICING.organization.price))
  ];
  if (billing.kind === 'seats') {
    return (
      <NamedSection
        title='Monthly subscription at three team sizes'
        description={billing.terms}
      >
        <CostTable
          label='Monthly subscription examples'
          columns={teamColumns}
          rows={[
            ...billing.plans.map(({ name, monthlyPerSeat }) => [
              name,
              ...seats.map((count) =>
                money(
                  Math.max(count, billing.minimum) * monthlyPerSeat,
                  billing.currency
                )
              )
            ]),
            ringeeRow
          ]}
        />
      </NamedSection>
    );
  }

  return (
    <NamedSection
      title='Budget for 5, 10 or 25 users'
      description='Subscription examples before usage, numbers, taxes or optional services.'
    >
      <CostTable
        label='Team subscription examples'
        columns={teamColumns}
        rows={[
          billing.kind === 'quote'
            ? [guide.name, ...seats.map(() => 'Request a quote')]
            : [
                'Example at $30 per seat',
                ...seats.map((count) => money(count * 30))
              ],
          ringeeRow
        ]}
      />
      {billing.kind === 'quote' && (
        <ul className='text-muted-foreground mt-5 list-disc space-y-2 pl-5'>
          {billing.questions.map((question) => (
            <li key={question}>{question}</li>
          ))}
        </ul>
      )}
    </NamedSection>
  );
}

export default async function PricingGuidePage({ params }: Params) {
  const guide = getPricingGuide((await params).slug);
  if (!guide) notFound();
  const title = guide.title.replace(' | Ringee', '');

  return (
    <DetailLayout
      items={[
        { name: 'Home', href: '/' },
        { name: 'Pricing guides', href: '/pricing-guides' },
        { name: guide.name, href: `/pricing-guides/${guide.slug}` }
      ]}
    >
      <DetailHero
        eyebrow='Pricing guide'
        title={title}
        intro={[guide.overview]}
      />
      <NamedSection title='Official pricing and review date'>
        <p className='text-muted-foreground'>
          Source checked{' '}
          <time dateTime={PRICING_CHECKED_ON}>December 19, 2026</time>. Next
          review by <time dateTime={PRICING_REVIEW_BY}>March 19, 2027</time>.{' '}
          <a
            className='text-primary underline underline-offset-4'
            href={guide.source}
          >
            See {guide.name === 'Power dialer' ? 'Ringee' : guide.name}’s
            official pricing
          </a>
          .
        </p>
      </NamedSection>
      <Costs guide={guide} />
      <NamedSection
        title={`When to choose ${guide.name === 'Power dialer' ? 'a power dialer' : guide.name}`}
      >
        <p className='text-muted-foreground max-w-3xl'>{guide.buyerFit}</p>
      </NamedSection>
      <NamedSection title='Compare a per-seat quote with Ringee'>
        <ScalabilityCalculator teamPlanOnly />
      </NamedSection>
      <RelatedLinks
        title='Continue comparing'
        items={[
          {
            name: 'All pricing guides',
            href: '/pricing-guides',
            tagline: 'Review current billing models side by side.'
          },
          {
            name: 'Calling software alternatives',
            href: '/alternatives',
            tagline: 'Find the right fit for your team’s work.'
          },
          {
            name: 'Ringee pricing',
            href: '/pricing',
            tagline: 'See the subscription and what usage costs separately.'
          }
        ]}
      />
    </DetailLayout>
  );
}
