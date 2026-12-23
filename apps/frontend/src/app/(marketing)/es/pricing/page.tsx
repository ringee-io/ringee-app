import { DetailLayout } from '@/features/marketing/components/detail-layout';
import {
  DetailHero,
  NamedSection,
  RelatedLinks
} from '@/features/marketing/components/detail';
import { FaqSection } from '@/features/marketing/components/faq';
import { LanguageLink } from '@/features/marketing/components/language-link';
import { Card, CheckList } from '@/features/marketing/components/primitives';
import { ScalabilityCalculator } from '@/features/marketing/components/scalability-calculator';
import { languageAlternates } from '@/features/marketing/locale';
import { buildMetadata } from '@/features/marketing/seo';
import { PRICING } from '@/features/marketing/site';

const teamPrice = `$${PRICING.organization.price} al mes`;
const path = '/es/pricing';

export const metadata = buildMetadata({
  title: `Precios de Ringee: ${teamPrice}, usuarios ilimitados`,
  description:
    'Freelancer incluye marcador manual y agentes de voz con IA sin cuota. Organization suma campañas y usuarios ilimitados. Las llamadas se pagan por consumo.',
  path,
  locale: 'es',
  languages: languageAlternates(path)
});

const plans = [
  {
    name: PRICING.freelancer.name,
    price: PRICING.freelancer.price,
    detail: 'Para una persona que llama por su cuenta o con un agente de IA.',
    features: [
      'Marcador manual desde el navegador y el móvil',
      'Agentes de voz con IA que llaman, agendan y confirman reuniones',
      'Detección de buzón de voz: el agente cuelga o deja tu mensaje',
      'Historial, grabaciones, transcripciones, notas y resultados',
      'Sincronización con HubSpot, Attio y Odoo'
    ]
  },
  {
    name: PRICING.organization.name,
    price: PRICING.organization.price,
    detail: 'Para todo el equipo. Todo lo de Freelancer, más:',
    features: [
      'Usuarios ilimitados por un precio fijo',
      'Campañas con power dialer',
      'Agentes de voz con detección de buzón, compartidos con tu equipo',
      'Opción de conectar tu operador'
    ]
  }
];

export default function SpanishPricingPage() {
  return (
    <DetailLayout
      items={[
        { name: 'Inicio', href: '/es' },
        { name: 'Precios', href: path }
      ]}
      showToc={false}
    >
      <LanguageLink path={path} locale='es' />
      <DetailHero
        eyebrow='Precios'
        title='Llamadas de ventas sin pagar por usuario'
        intro={[
          `Empieza con el plan Freelancer o reúne a todo el equipo en Organization por ${teamPrice}. Paga los números, las llamadas y el uso de voz y modelo aparte, según el consumo.`
        ]}
        primaryLabel='Solicitar acceso'
        secondaryLabel='Ver precios'
      />
      <NamedSection title='Elige un plan'>
        <div className='grid gap-4 sm:grid-cols-2'>
          {plans.map((plan) => (
            <Card key={plan.name}>
              <h3 className='text-lg font-semibold'>{plan.name}</h3>
              <p className='mt-3 text-3xl font-semibold'>
                {`$${plan.price}`}
                <span className='text-muted-foreground text-base font-normal'>
                  {' '}
                  al mes
                </span>
              </p>
              <p className='text-muted-foreground mt-3'>{plan.detail}</p>
              <CheckList items={plan.features} className='mt-5 text-sm' />
            </Card>
          ))}
        </div>
      </NamedSection>
      <NamedSection title='Compara el costo para tu equipo'>
        <ScalabilityCalculator />
      </NamedSection>
      <FaqSection
        title='Preguntas frecuentes'
        faqs={[
          {
            question: '¿Tengo que pagar por cada persona del equipo?',
            answer: `Organization cuesta ${teamPrice} para toda la organización, con usuarios ilimitados. Las llamadas se cobran según el uso.`
          },
          {
            question: '¿Puedo usar el power dialer en Freelancer?',
            answer:
              'Freelancer incluye marcación manual y listas para trabajar manualmente. Las campañas progresivas requieren Organization.'
          },
          {
            question: '¿Puedo usar agentes de voz con IA en Freelancer?',
            answer:
              'Sí. Freelancer incluye los agentes de voz con IA sin cuota mensual. Tu agente puede llamar a prospectos, agendar reuniones en tu calendario y confirmarlas. Pagas las llamadas y el uso de voz y modelo.'
          },
          {
            question: '¿Cómo funciona la detección de buzón de voz?',
            answer:
              'Cuando contestan la llamada de un agente, Ringee comprueba si es una persona o un buzón de voz. Si es un buzón, el agente cuelga o deja el mensaje que escribiste. Viene activada en las llamadas salientes de los agentes, en ambos planes, y puedes desactivarla. Mientras está activa, cada llamada contestada descuenta de tu crédito un pequeño cargo de detección; el precio aparece en la configuración del agente.'
          },
          {
            question: '¿Cómo se cobran los agentes de voz con IA?',
            answer:
              'Una llamada real consume crédito de telefonía, voz y modelo. La prueba en el navegador sirve para probar el agente sin hacer una llamada telefónica.'
          }
        ]}
      />
      <RelatedLinks
        title='Compara las opciones'
        items={[
          {
            name: 'Número de Estados Unidos para empresas',
            href: '/es/numero-de-estados-unidos',
            tagline: 'Consulta el precio y los tipos de número.'
          },
          {
            name: 'Alternativas a Aircall',
            href: '/es/alternatives/aircall',
            tagline:
              'Compara la facturación y la forma de trabajar con cada marcador.'
          },
          {
            name: 'Ringee frente a JustCall',
            href: '/es/compare/justcall',
            tagline: 'Revisa el precio por usuario frente al precio por equipo.'
          }
        ]}
      />
    </DetailLayout>
  );
}
