import { notFound } from 'next/navigation';
import { DetailLayout } from '@/features/marketing/components/detail-layout';
import {
  DetailHero,
  NamedSection,
  RelatedLinks
} from '@/features/marketing/components/detail';
import { GUIDES, getGuide } from '@/features/marketing/content/guides';
import { buildMetadata } from '@/features/marketing/seo';

type Params = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return GUIDES.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Params) {
  const guide = getGuide((await params).slug);
  if (!guide) notFound();
  return buildMetadata({
    title: guide.metaTitle,
    description: guide.description,
    path: `/guides/${guide.slug}`
  });
}

export default async function GuidePage({ params }: Params) {
  const guide = getGuide((await params).slug);
  if (!guide) notFound();

  return (
    <DetailLayout
      items={[
        { name: 'Home', href: '/' },
        { name: 'Guides', href: '/guides' },
        { name: guide.title, href: `/guides/${guide.slug}` }
      ]}
    >
      <DetailHero eyebrow='Guide' title={guide.title} intro={[guide.intro]} />
      {guide.download && (
        <NamedSection title='Download the template'>
          <a
            className='text-primary font-medium underline underline-offset-4'
            href={guide.download.href}
            download
          >
            {guide.download.name}
          </a>
        </NamedSection>
      )}
      {guide.sections.map((section) => (
        <NamedSection key={section.title} title={section.title}>
          <div className='text-muted-foreground max-w-3xl space-y-4'>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
        </NamedSection>
      ))}
      {guide.sources && (
        <RelatedLinks
          title='Sources'
          items={guide.sources.map((source) => ({
            ...source,
            tagline: source.tagline ?? ''
          }))}
        />
      )}
      <RelatedLinks
        title='Related reading'
        items={guide.related.map((link) => ({
          ...link,
          tagline: link.tagline ?? ''
        }))}
      />
    </DetailLayout>
  );
}
