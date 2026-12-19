import { notFound } from 'next/navigation';
import { DetailLayout } from '@/features/marketing/components/detail-layout';
import {
  DetailHero,
  NamedSection,
  RelatedLinks
} from '@/features/marketing/components/detail';
import { FaqSection } from '@/features/marketing/components/faq';
import { LanguageLink } from '@/features/marketing/components/language-link';
import { SPANISH_TOPICS } from '@/features/marketing/content/es/market-pages';
import { languageAlternates } from '@/features/marketing/locale';
import { buildMetadata } from '@/features/marketing/seo';
import es from '@/i18n/locales/es/landingV2.json';

type Params = { params: Promise<{ topic: string }> };
const getTopic = (slug: string) =>
  SPANISH_TOPICS.find((topic) => topic.slug === slug);

export const dynamicParams = false;

export function generateStaticParams() {
  return SPANISH_TOPICS.map(({ slug }) => ({ topic: slug }));
}

export async function generateMetadata({ params }: Params) {
  const topic = getTopic((await params).topic);
  if (!topic) notFound();
  const path = `/es/${topic.slug}`;
  return buildMetadata({
    title: topic.title,
    description: topic.description,
    path,
    locale: 'es',
    languages: languageAlternates(path)
  });
}

export default async function SpanishTopicPage({ params }: Params) {
  const topic = getTopic((await params).topic);
  if (!topic) notFound();
  const path = `/es/${topic.slug}`;

  return (
    <DetailLayout
      items={[
        { name: 'Inicio', href: '/es' },
        { name: topic.h1, href: path }
      ]}
    >
      <LanguageLink path={path} locale='es' />
      <DetailHero
        eyebrow='Ringee'
        title={topic.h1}
        intro={[topic.intro]}
        primaryLabel='Solicitar acceso'
        secondaryLabel='Ver precios'
      />
      {topic.slug === 'agentes-de-voz-ia' && (
        <NamedSection
          title='Escucha un ejemplo en español'
          description='Ejemplo simulado de una llamada para agendar una demostración.'
        >
          <audio
            controls
            preload='none'
            src='/landing-v2/agent-es.mp3'
            aria-label='Muestra de un agente de voz en español'
          />
          <details className='mt-4 max-w-2xl'>
            <summary>Leer la transcripción</summary>
            <p className='mt-3'>{es.voice.greeting}</p>
            <p>{es.voice.offer.replace(/<\/?stk>/g, '')}</p>
            <p>{es.voice.agree.replace(/<\/?stk>/g, '')}</p>
            <p>{es.voice.confirm}</p>
          </details>
        </NamedSection>
      )}
      {topic.sections.map((section) => (
        <NamedSection key={section.title} title={section.title}>
          <p className='text-muted-foreground max-w-3xl'>{section.text}</p>
        </NamedSection>
      ))}
      <RelatedLinks title='Contenido relacionado' items={topic.related} />
      <FaqSection faqs={topic.faq} title='Preguntas frecuentes' />
    </DetailLayout>
  );
}
