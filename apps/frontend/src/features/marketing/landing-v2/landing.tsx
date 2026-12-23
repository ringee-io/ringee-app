import Image from 'next/image';
import type { ReactNode } from 'react';
import { ArrowUpRight, Check, Play, Star } from 'lucide-react';
import { AskAi } from '../components/ask-ai';
import { WALL_OF_LOVE } from '../content/wall-of-love';
import type { MarketingLocale } from '../locale';
import {
  ATTIO_APP_URL,
  HUBSPOT_MARKETPLACE_URL,
  PRICING,
  SOURCE_LICENSE
} from '../site';
import { Assistants } from './assistants';
import { CampaignTabs } from './campaign';
import { cx, LANDING_REQUEST_URL } from './copy';
import { landingText } from './copy.server';
import { CustomerLogos } from './customers';
import { DemoVideo, WatchDemo } from './demo';
import { FollowUpFlow } from './follow-up';
import { Header } from './header';
import { InteractiveTour } from './interactive-tour';
import { LandingLink } from './navigate';
import { IntegrationsDiagram } from './integrations';
import { Arrow, Faq, Heading } from './parts';
import { PricingActions } from './pricing';
import { LandingShell } from './shell';
import { SiteFooter } from './site-footer';
import { TopBanner } from './top-banner';
import { VoiceSample } from './voice';
import { Wordmark } from './wordmark';
import s from './landing.module.css';

/** Where a CRM's own users install Ringee: the partner's logo names its store. */
const STORES = [
  {
    key: 'hubspotStore',
    href: HUBSPOT_MARKETPLACE_URL,
    logo: {
      src: '/companies/hubspot.svg',
      alt: 'HubSpot',
      width: 78,
      height: 22
    }
  },
  {
    key: 'attioStore',
    href: ATTIO_APP_URL,
    logo: { src: '/companies/attio.svg', alt: 'Attio', width: 76, height: 19 }
  }
] as const;

/** What each plan's cell lists. Voice agents and their voicemail detection are in both. */
const PLAN_FEATURES = {
  organization: ['users', 'campaigns', 'agents', 'voicemail'],
  freelancer: ['dialer', 'agents', 'voicemail', 'contacts']
} as const;

/**
 * The new ringee.io home, «Book the meeting before you hang up», from the
 * Bitácora screen `portada-bn` (Ringee-App): the opening shows the moment Ana
 * accepts the demo while the call is still live. Every product picture is a
 * faithful replica with fictitious data until real captures exist.
 */
export async function LandingPage({
  className,
  locale
}: {
  className?: string;
  locale: MarketingLocale;
}) {
  const t = await landingText(locale);
  const bold = { b: (chunks: ReactNode) => <b>{chunks}</b> };
  const review = WALL_OF_LOVE.find(
    (entry) => entry.id === 'trustpilot-muhammad-uzair'
  );
  const quote = review?.source === 'trustpilot' ? review : undefined;
  const planFeatures = (plan: keyof typeof PLAN_FEATURES) => (
    <ul className={s.prL} data-rv=''>
      {PLAN_FEATURES[plan].map((feature) => (
        <li key={feature}>
          <Check className={s.ic} aria-hidden />
          {t(`pricing.features.${feature}`)}
        </li>
      ))}
    </ul>
  );

  return (
    <LandingShell className={className}>
      <TopBanner />
      <Header />
      <main id='top'>
        <section className={cx(s.w, s.hero)}>
          <div className={cx(s.hz, s.rx)}>
            <div className={s.hzL}>
              <h1 className={s.h1}>
                <span className={s.eyb}>{t('hero.eyebrow')}</span>{' '}
                {t('hero.title')} <em>{t('hero.accent')}</em>
              </h1>
              <div className={s.priceL}>
                <a className={cx(s.lk, s.dim)} href='#team-pricing'>
                  <span>
                    {t('hero.price', { price: PRICING.organization.price })}
                  </span>
                  <Arrow />
                </a>
              </div>
            </div>
            <div className={s.hzR}>
              <p className={s.lede}>{t('hero.lede')}</p>
              <div className={s.actsW}>
                <div className={s.acts}>
                  <LandingLink
                    className={s.btn}
                    href={LANDING_REQUEST_URL}
                    data-access
                    data-hero-cta
                  >
                    {t('hero.request')} <Arrow />
                  </LandingLink>
                  <WatchDemo className={s.pl}>
                    <i>
                      <Play className={cx(s.ic, s.f)} aria-hidden />
                    </i>
                    {t('hero.demo')}
                  </WatchDemo>
                </div>
                <p className={s.fine}>{t('hero.fine')}</p>
              </div>
            </div>
          </div>

          <div className={s.tourC} id='product-tour'>
            <InteractiveTour title={t('tour.frame')} label={t('tour.start')} />
            <div className={s.hcCap}>
              <span>{t('tour.caption')}</span>
              <WatchDemo className={s.lk}>
                <span>{t('tour.full')}</span>
                <Arrow />
              </WatchDemo>
            </div>
          </div>

          <CustomerLogos locale={locale} />
          <nav className={s.proof} aria-label={t('clients.proofLabel')}>
            <LandingLink href='/integrations/hubspot'>
              {t('clients.hubspot')}
            </LandingLink>
            <LandingLink href='/open-source'>
              {t('clients.openSource', { license: SOURCE_LICENSE.name })}
            </LandingLink>
            <LandingLink href='/phone-numbers'>
              {t('clients.countries')}
            </LandingLink>
            <LandingLink href='/byoc'>{t('clients.carrier')}</LandingLink>
            <LandingLink href='/integrations/mcp'>
              {t('clients.developer')}
            </LandingLink>
          </nav>
          <p className={s.whof} id='who-its-for' data-rv=''>
            {t.rich('clients.whoFor', {
              sales: (chunks) => (
                <LandingLink href='/use-cases/sdr-teams'>{chunks}</LandingLink>
              ),
              agencies: (chunks) => (
                <LandingLink href='/use-cases/agencies'>{chunks}</LandingLink>
              ),
              solo: (chunks) => (
                <LandingLink href='/use-cases/freelancers'>
                  {chunks}
                </LandingLink>
              )
            })}
          </p>
          <p className={s.language}>
            {locale === 'en' ? (
              <a href='/es' lang='es' hrefLang='es'>
                ¿Prefieres español?
              </a>
            ) : (
              <a href='/' lang='en' hrefLang='en'>
                Read in English
              </a>
            )}
          </p>
        </section>

        <section className={cx(s.w, s.sec)} id='features'>
          <Heading
            eyebrow={t('campaign.eyebrow')}
            title={t('campaign.title')}
            intro={t('campaign.intro')}
          />
          <CampaignTabs />
          <div className={s.more} data-rv=''>
            <LandingLink className={s.lk} href='/power-dialer'>
              <span>{t('campaign.explore')}</span>
              <Arrow />
            </LandingLink>
            <LandingLink
              className={cx(s.lk, s.dim)}
              href='/features/outbound-calling'
            >
              <span>{t('campaign.countries')}</span>
            </LandingLink>
            <LandingLink
              className={cx(s.lk, s.dim)}
              href='/features/caller-id-rotation'
            >
              <span>{t('campaign.numbers')}</span>
            </LandingLink>
            <LandingLink className={cx(s.lk, s.dim)} href='/features'>
              <span>{t('campaign.features')}</span>
            </LandingLink>
          </div>
        </section>

        <VoiceSample />

        <section className={cx(s.w, s.sec)} id='follow-up'>
          <Heading
            eyebrow={t('followUp.eyebrow')}
            title={t('followUp.title')}
            intro={t('followUp.intro')}
          />
          <FollowUpFlow />
          <div className={s.more} data-rv=''>
            <LandingLink
              className={s.lk}
              href='/ai-voice-agents/appointment-reminders'
            >
              {t('followUp.explore')} <Arrow />
            </LandingLink>
          </div>
        </section>

        <section className={cx(s.w, s.sec)} id='integrations'>
          <Heading
            eyebrow={t('integrations.eyebrow')}
            title={t('integrations.title')}
            intro={t('integrations.intro')}
          />
          <IntegrationsDiagram />
          <div className={s.igS} data-rv=''>
            <span>{t('integrations.install')}</span>
            {STORES.map(({ key, href, logo }) => (
              <a
                key={key}
                className={s.store}
                href={href}
                target='_blank'
                rel='noopener noreferrer'
              >
                <Image {...logo} unoptimized />
                <span>{t(`integrations.${key}`)}</span>
                <ArrowUpRight className={s.ic} aria-hidden />
              </a>
            ))}
          </div>
          <div className={s.igA} data-rv=''>
            <LandingLink className={s.lk} href='/integrations/hubspot'>
              <span>{t('integrations.hubspot')}</span>
              <Arrow />
            </LandingLink>
            <LandingLink className={s.lk} href='/integrations/attio'>
              <span>{t('integrations.attio')}</span>
              <Arrow />
            </LandingLink>
            <LandingLink className={cx(s.lk, s.dim)} href='/integrations'>
              <span>{t('integrations.see')}</span>
            </LandingLink>
            <p>{t('integrations.also')}</p>
          </div>
        </section>

        <section className={cx(s.w, s.sec)} id='mcp'>
          <Heading
            eyebrow={t('ai.eyebrow')}
            title={t('ai.title')}
            intro={t('ai.intro')}
          />
          <Assistants />
          <div className={s.iaV}>
            {(['talk', 'endToEnd', 'scale'] as const).map((key) => (
              <div key={key} data-rv=''>
                <b>{t(`ai.${key}`)}</b>
                <p>{t(`ai.${key}Text`)}</p>
              </div>
            ))}
          </div>
        </section>

        {quote && (
          <section className={cx(s.w, s.sec, s.qt)} id='wall-of-love'>
            <figure className={cx(s.qtF, s.rx)}>
              <div className={s.qtQ}>
                <p className={s.eyb} data-rv=''>
                  {t('quote.eyebrow')}
                </p>
                <blockquote lang={quote.lang} data-rv=''>
                  <a href={quote.url} target='_blank' rel='noopener noreferrer'>
                    “{quote.title}”
                  </a>
                </blockquote>
              </div>
              <figcaption className={s.qtB}>
                <span
                  className={s.stars}
                  role='img'
                  aria-label={t('quote.stars', { rating: quote.rating })}
                  data-rv=''
                >
                  {Array.from({ length: quote.rating }, (_, k) => (
                    <Star key={k} className={cx(s.ic, s.f)} aria-hidden />
                  ))}
                </span>
                <span data-rv=''>
                  <strong>{quote.author.name}</strong> · Trustpilot
                  <br />
                  {new Intl.DateTimeFormat(locale, {
                    dateStyle: 'long',
                    timeZone: 'UTC'
                  }).format(new Date(`${quote.date}T00:00:00Z`))}
                </span>
                <a
                  className={s.lk}
                  href={quote.url}
                  target='_blank'
                  rel='noopener noreferrer'
                  data-rv=''
                >
                  <span>{t('quote.read')}</span>
                  <ArrowUpRight className={s.ic} aria-hidden />
                </a>
                <LandingLink
                  className={cx(s.lk, s.dim)}
                  href='/wall-of-love'
                  data-rv=''
                >
                  <span>{t('quote.more')}</span>
                </LandingLink>
              </figcaption>
            </figure>
          </section>
        )}

        <section className={cx(s.w, s.sec)} id='team-pricing'>
          <Heading
            eyebrow={t('pricing.eyebrow', {
              price: PRICING.organization.price
            })}
            title={t('pricing.title')}
            intro={t('pricing.intro')}
          />
          <div className={s.pr}>
            <div className={s.prO}>
              <div className={s.pn} data-rv=''>
                {PRICING.organization.name}
                <span className={s.badge}>{t('pricing.forTeams')}</span>
              </div>
              <div className={s.pv} data-rv=''>
                <strong>${PRICING.organization.price}</strong>
                <span>{t('pricing.perOrganization')}</span>
              </div>
              <p className={s.pd} data-rv=''>
                {t('pricing.organization')}
              </p>
              {planFeatures('organization')}
            </div>
            <div className={s.prF}>
              <div className={s.pn} data-rv=''>
                {PRICING.freelancer.name}
              </div>
              <div className={s.pv} data-rv=''>
                <strong>${PRICING.freelancer.price}</strong>
                <span>{t('pricing.perPerson')}</span>
              </div>
              <p className={s.pd} data-rv=''>
                {t('pricing.freelancer')}
              </p>
              {planFeatures('freelancer')}
            </div>
          </div>
          <div className={s.prN} data-rv=''>
            <p>{t.rich('pricing.usage', bold)}</p>
          </div>
          <PricingActions />
          <div className={s.more} data-rv=''>
            <LandingLink
              className={cx(s.lk, s.dim)}
              href='/alternatives/aircall'
            >
              {t('pricing.aircall')}
            </LandingLink>
            <LandingLink
              className={cx(s.lk, s.dim)}
              href='/alternatives/justcall'
            >
              {t('pricing.justcall')}
            </LandingLink>
            {locale === 'es' && (
              <LandingLink className={cx(s.lk, s.dim)} href='/compare/justcall'>
                {t('pricing.compareJustcall')}
              </LandingLink>
            )}
          </div>
        </section>

        <Faq locale={locale} />

        <section className={cx(s.w, s.cz, s.rx)}>
          <h2 data-rv=''>{t('closing.title')}</h2>
          <p data-rv=''>{t('closing.text')}</p>
          <LandingLink
            className={s.btn}
            href={LANDING_REQUEST_URL}
            data-access
            data-rv=''
          >
            {t('closing.request')} <Arrow />
          </LandingLink>
          <p className={s.fine} data-rv=''>
            {t('closing.fine')}
          </p>
          <Wordmark />
        </section>
      </main>
      <SiteFooter locale={locale} />
      <DemoVideo />
      <AskAi />
    </LandingShell>
  );
}
