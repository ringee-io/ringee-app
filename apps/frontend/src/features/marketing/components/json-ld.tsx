import {
  SAME_AS,
  SITE_LAST_MODIFIED,
  SITE_NAME,
  SITE_URL,
  SOURCE_LICENSE
} from '../site';

const ORG_ID = `${SITE_URL}/#organization`;
const WEBSITE_ID = `${SITE_URL}/#website`;

/**
 * Renders a JSON-LD <script>. Safe to use in server components; the payload is
 * serialized at render time so the structured data ships in the initial HTML.
 */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type='application/ld+json'
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  );
}

/**
 * Canonical Organization entity. Rendered once per marketing page (from the
 * marketing layout) and referenced by `@id` from the WebSite/Product schema so
 * every page resolves to a single, consistent company entity.
 */
export function organizationJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': ORG_ID,
    name: `${SITE_NAME}.io`,
    alternateName: SITE_NAME,
    url: SITE_URL,
    logo: {
      '@type': 'ImageObject',
      url: `${SITE_URL}/android-chrome-512x512.png`,
      width: 512,
      height: 512
    },
    description:
      'Open-source, self-hostable calling infrastructure where human teams and AI voice agents place outbound calls from the same stack, with shared history, recordings, transcripts, outcomes, and integrations.',
    sameAs: SAME_AS,
    contactPoint: {
      '@type': 'ContactPoint',
      telephone: '+18094055531',
      contactType: 'customer support',
      availableLanguage: 'English'
    }
  };
}

/**
 * WebSite entity (sitelinks/entity anchor). No SearchAction — Ringee's marketing
 * site has no public search endpoint, and an unbacked SearchAction is worse than
 * none.
 */
export function webSiteJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': WEBSITE_ID,
    name: SITE_NAME,
    alternateName: `${SITE_NAME}.io`,
    url: SITE_URL,
    inLanguage: 'en-US',
    publisher: { '@id': ORG_ID },
    dateModified: SITE_LAST_MODIFIED
  };
}

/** BreadcrumbList structured data from an ordered list of crumbs. */
export function breadcrumbJsonLd(items: { name: string; href: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: `${SITE_URL}${item.href === '/' ? '' : item.href}`
    }))
  };
}

/**
 * FAQPage structured data from question/answer pairs. `speakable` marks the
 * Q&A region as voice-assistant readable (FAQPage extends WebPage).
 */
export function faqJsonLd(faqs: { question: string; answer: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    speakable: {
      '@type': 'SpeakableSpecification',
      cssSelector: ['#faq']
    },
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: { '@type': 'Answer', text: faq.answer }
    }))
  };
}

/**
 * Product entity for something with a real, published price — a phone number
 * in one country. `offers` carry the monthly price the pricing snapshot was
 * generated with, so regenerating the snapshot regenerates the markup.
 */
export function productJsonLd({
  name,
  description,
  url,
  offers
}: {
  name: string;
  description: string;
  url: string;
  offers: {
    name: string;
    price: number;
    priceCurrency?: string;
    /** Schema wants a URL; the number type's own page is the right one. */
    url?: string;
    /**
     * `BackOrder` for a number type the carrier sources to order rather than
     * holding in stock. Claiming `InStock` for one would be a false claim in
     * the markup even where the page itself says "on request".
     */
    availability?: 'InStock' | 'BackOrder';
  }[];
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${url}#product`,
    name,
    description,
    url,
    brand: { '@id': ORG_ID },
    offers: offers.map((offer) => ({
      '@type': 'Offer',
      name: offer.name,
      price: offer.price.toFixed(2),
      priceCurrency: offer.priceCurrency ?? 'USD',
      availability: `https://schema.org/${offer.availability ?? 'InStock'}`,
      ...(offer.url ? { url: offer.url } : {}),
      priceSpecification: {
        '@type': 'UnitPriceSpecification',
        price: offer.price.toFixed(2),
        priceCurrency: offer.priceCurrency ?? 'USD',
        billingDuration: 1,
        billingIncrement: 1,
        unitCode: 'MON'
      }
    })),
    publisher: { '@id': ORG_ID }
  };
}

/** ItemList for an index page, so the set of countries is readable as a list. */
export function itemListJsonLd({
  name,
  items
}: {
  name: string;
  items: { name: string; href: string }[];
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    numberOfItems: items.length,
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      url: `${SITE_URL}${item.href}`
    }))
  };
}

/** Two standard offers (Freelancer free, Organization $20/mo), both in stock. */
function planOffers() {
  return [
    {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
      name: 'Freelancer',
      availability: 'https://schema.org/InStock'
    },
    {
      '@type': 'Offer',
      price: '20',
      priceCurrency: 'USD',
      name: 'Organization',
      availability: 'https://schema.org/InStock'
    }
  ];
}

/**
 * SoftwareSourceCode entity for a published Ringee package (the Dialer SDK).
 * Distinct from the `#software` product entity: this describes shippable
 * source, so it carries the repository, language, and license instead of
 * offers.
 */
export function softwareSourceCodeJsonLd({
  name,
  description,
  url,
  codeRepository,
  id
}: {
  name: string;
  description: string;
  url: string;
  codeRepository: string;
  id: string;
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareSourceCode',
    '@id': id,
    name,
    description,
    url,
    codeRepository,
    programmingLanguage: 'TypeScript',
    runtimePlatform: 'Web browser',
    license: 'https://opensource.org/licenses/MIT',
    dateModified: SITE_LAST_MODIFIED,
    isPartOf: { '@id': `${SITE_URL}/#software` },
    publisher: { '@id': ORG_ID }
  };
}

/**
 * SoftwareApplication structured data for the product. Declared once (homepage);
 * feature pages link back to it rather than redeclaring the whole app.
 */
export function softwareAppJsonLd({
  name,
  description,
  url
}: {
  name: string;
  description: string;
  url: string;
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    '@id': `${SITE_URL}/#software`,
    name,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web, iOS, Android',
    url,
    image: `${SITE_URL}/og-image.png`,
    description,
    isAccessibleForFree: true,
    license: SOURCE_LICENSE.url,
    dateModified: SITE_LAST_MODIFIED,
    offers: planOffers(),
    publisher: { '@id': ORG_ID }
  };
}
