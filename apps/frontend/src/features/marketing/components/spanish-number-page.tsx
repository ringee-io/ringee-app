import { DetailLayout } from './detail-layout';
import { DetailHero, NamedSection, RelatedLinks } from './detail';
import { FaqSection } from './faq';
import { JsonLd, productJsonLd } from './json-ld';
import { LanguageLink } from './language-link';
import { Card } from './primitives';
import {
  formatMonthly,
  isAdvanceOrder,
  PRICING_GENERATED_AT
} from '../content/phone-numbers';
import type { getSpanishNumbers } from '../content/es/numbers';
import { SITE_URL } from '../site';

const typeNames = {
  local: 'Número local',
  toll_free: 'Número gratuito',
  mobile: 'Número móvil'
};

export function SpanishNumberPage({
  numbers
}: {
  numbers: NonNullable<ReturnType<typeof getSpanishNumbers>>;
}) {
  const { country, name, path, from, title } = numbers;
  const usNumber = country.countryCode === 'US';
  const intro = usNumber
    ? `Si tu equipo vende a Estados Unidos desde México, Colombia, Argentina o Chile, puede usar un número de EE. UU. y llamar desde Ringee. Hay números desde ${from} al mes. Las llamadas se pagan por consumo.`
    : `Consulta los números virtuales disponibles en ${name}, desde ${from} al mes. Puedes usar la numeración para atender y hacer llamadas de tu negocio desde Ringee. Las llamadas se pagan por consumo.`;

  return (
    <DetailLayout
      items={[
        { name: 'Inicio', href: '/es' },
        { name: title, href: path }
      ]}
    >
      <LanguageLink locale='es' path={path} />
      <DetailHero
        eyebrow='Telefonía empresarial'
        title={title}
        intro={[intro]}
        primaryLabel='Solicitar acceso'
        secondaryLabel='Ver precios'
      />
      <NamedSection
        title='Tipos de número y precios'
        description='Precios mensuales en USD. La disponibilidad, los cargos de alta y los documentos dependen del tipo de número.'
      >
        <div className='grid gap-4 sm:grid-cols-3'>
          {country.offers.map((offer) => (
            <Card key={offer.numberType}>
              <h3 className='font-semibold'>{typeNames[offer.numberType]}</h3>
              <p className='mt-3 font-medium'>
                Desde {formatMonthly(offer.monthlyFromUsd)} al mes
              </p>
              <p className='text-muted-foreground mt-2 text-sm'>
                {isAdvanceOrder(offer)
                  ? 'Disponible por encargo'
                  : 'Consulta el inventario al elegir la ciudad o el código de área'}
              </p>
              {offer.setupUsd != null && offer.setupUsd > 0 && (
                <p className='text-muted-foreground mt-2 text-sm'>
                  Alta desde {formatMonthly(offer.setupUsd)}
                </p>
              )}
            </Card>
          ))}
        </div>
        <p className='text-muted-foreground mt-4 text-sm'>
          Catálogo actualizado el{' '}
          {new Intl.DateTimeFormat('es', {
            dateStyle: 'long',
            timeZone: 'UTC'
          }).format(new Date(PRICING_GENERATED_AT))}
          .
        </p>
      </NamedSection>
      <NamedSection title='Cómo usar el número en tu equipo'>
        <ol className='text-muted-foreground max-w-3xl list-decimal space-y-2 pl-5'>
          <li>
            Solicita acceso y elige un número de una región donde puedas cumplir
            los requisitos.
          </li>
          <li>
            Completa la verificación y asigna el número para que lo use tu
            equipo.
          </li>
          <li>
            Abre el marcador en el navegador, elige el identificador y consulta
            la tarifa del destino antes de llamar.
          </li>
        </ol>
      </NamedSection>
      <FaqSection
        title='Preguntas frecuentes'
        faqs={[
          {
            question:
              '¿Puedo contratar un número si mi equipo está en otro país?',
            answer:
              'Revisa los requisitos del tipo de número, ya que algunos destinos exigen dirección local, identificación de la empresa u otros documentos. Que tu equipo pueda llamar desde otro país no elimina esos requisitos.'
          },
          {
            question: '¿Sirve para WhatsApp o para verificar otras cuentas?',
            answer:
              'Estos números se ofrecen para llamadas empresariales. No cuentes con ellos para registrar WhatsApp, recibir códigos de verificación o sustituir una línea móvil personal.'
          },
          {
            question: '¿El precio incluye las llamadas?',
            answer:
              'La cuota mensual corresponde al número. Las llamadas se cobran por uso de acuerdo con el destino y el tipo de llamada.'
          }
        ]}
      />
      <RelatedLinks
        title='Continúa con tu configuración'
        items={[
          {
            name: 'Marcador de ventas',
            href: '/es/sales-dialer',
            tagline:
              'Llama desde el navegador y guarda notas, resultados y devoluciones de llamada.'
          },
          {
            name: 'Teléfono desde el navegador',
            href: '/es/softphone',
            tagline:
              'Usa un número de Ringee o conecta un operador SIP compatible.'
          },
          {
            name: 'Precios de Ringee',
            href: '/es/pricing',
            tagline: 'Revisa el costo del plan y de las llamadas por separado.'
          }
        ]}
      />
      <JsonLd
        data={productJsonLd({
          name: title,
          description: intro,
          url: `${SITE_URL}${path}`,
          offers: country.offers.map((offer) => ({
            name: typeNames[offer.numberType],
            price: offer.monthlyFromUsd,
            availability: isAdvanceOrder(offer) ? 'BackOrder' : 'InStock'
          }))
        })}
      />
    </DetailLayout>
  );
}
