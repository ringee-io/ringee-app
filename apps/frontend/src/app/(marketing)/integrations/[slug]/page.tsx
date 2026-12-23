import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

import { buildMetadata } from '@/features/marketing/seo';
import { DetailLayout } from '@/features/marketing/components/detail-layout';
import { FaqSection } from '@/features/marketing/components/faq';
import {
  CheckList,
  ButtonLink,
  Card,
  Container,
  Section
} from '@/features/marketing/components/primitives';
import {
  DetailHero,
  DocsCallout,
  NamedSection,
  RelatedLinks,
  WorkflowList
} from '@/features/marketing/components/detail';
import {
  INTEGRATIONS,
  getIntegration
} from '@/features/marketing/content/integrations';

type Params = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  // These own a dedicated landing page at the static sibling route.
  const dedicated = ['n8n', 'hubspot'];
  return INTEGRATIONS.filter(
    (integration) => !dedicated.includes(integration.slug)
  ).map((integration) => ({ slug: integration.slug }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const integration = getIntegration(slug);
  if (!integration) return {};
  return buildMetadata({
    title: integration.metaTitle,
    description: integration.metaDescription,
    path: `/integrations/${integration.slug}`
  });
}

export default async function IntegrationDetailPage({ params }: Params) {
  const { slug } = await params;
  const integration = getIntegration(slug);
  if (!integration) notFound();

  const related = integration.related
    .map((relatedSlug) => getIntegration(relatedSlug))
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .map((item) => ({
      name: item.name,
      href: `/integrations/${item.slug}`,
      tagline: item.tagline
    }));

  if (integration.slug === 'odoo') {
    related.push({
      name: 'Odoo call review in n8n',
      href: '/integrations/n8n/templates/13-odoo-contact-call-review',
      tagline: 'Read a Ringee call and check which Odoo contact it belongs to.'
    });
  }

  const path = `/integrations/${integration.slug}`;

  return (
    <DetailLayout
      items={[
        { name: 'Home', href: '/' },
        { name: 'Integrations', href: '/integrations' },
        { name: integration.name, href: path }
      ]}
    >
      <DetailHero
        eyebrow={integration.category}
        title={integration.h1}
        intro={integration.intro}
        listing={integration.listing}
      />

      <Section>
        <Container>
          <h2 className='text-2xl font-bold tracking-tight'>
            What this integration enables
          </h2>
          <CheckList items={integration.enables} className='mt-6 max-w-2xl' />
        </Container>
      </Section>

      {integration.callingExample ? (
        <NamedSection
          title={integration.callingExample.title}
          description={integration.callingExample.description}
        >
          <div className='grid gap-6 md:grid-cols-2'>
            <Card>
              <h3 className='text-lg font-semibold'>Before you start</h3>
              <CheckList
                items={integration.callingExample.requirements}
                className='mt-4'
              />
            </Card>
            <Card>
              <h3 className='text-lg font-semibold'>Connect your account</h3>
              <p className='text-muted-foreground mt-4 text-sm'>
                {integration.callingExample.connection.description}
              </p>
              <ButtonLink
                href={integration.callingExample.connection.href}
                variant='secondary'
                className='mt-6 h-auto min-h-12 py-3 text-center'
                external
              >
                {integration.callingExample.connection.label}
              </ButtonLink>
            </Card>
          </div>
          {integration.callingExample.connectionExample ? (
            <pre className='border-border/70 bg-muted/40 mt-6 overflow-x-auto rounded-2xl border p-6 text-sm'>
              <code>{integration.callingExample.connectionExample}</code>
            </pre>
          ) : null}
          <div className='mt-8 max-w-3xl'>
            <h3 className='text-lg font-semibold'>Try this request</h3>
            <blockquote className='border-primary/50 text-muted-foreground mt-4 border-l-2 pl-5 text-pretty'>
              {integration.callingExample.prompt}
            </blockquote>
          </div>
        </NamedSection>
      ) : null}

      <WorkflowList
        steps={integration.workflow}
        title={
          integration.callingExample
            ? 'From your request to the call result'
            : undefined
        }
      />

      {integration.callingExample ? (
        <NamedSection
          title='What you get after the call'
          description='Read the existing call’s result after the conversation and analysis finish.'
        >
          <dl className='grid gap-6 sm:grid-cols-2'>
            {integration.callingExample.results.map((result) => (
              <div key={result.name}>
                <dt className='font-semibold'>{result.name}</dt>
                <dd className='text-muted-foreground mt-2 text-sm'>
                  {result.description}
                </dd>
              </div>
            ))}
          </dl>
        </NamedSection>
      ) : null}

      <Section>
        <Container>
          <h2 className='text-2xl font-bold tracking-tight'>Benefits</h2>
          <CheckList items={integration.benefits} className='mt-6 max-w-2xl' />
        </Container>
      </Section>

      {integration.docs ? (
        <DocsCallout
          href={integration.docs.href}
          description={integration.docs.description}
        />
      ) : null}

      <RelatedLinks title='Related integrations' items={related} />
      <FaqSection faqs={integration.faqs} />
    </DetailLayout>
  );
}
