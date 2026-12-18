import Image from 'next/image';
import type { CSSProperties, ReactNode } from 'react';
import { ArrowRight, ArrowUpRight, Play, Plus, Star } from 'lucide-react';
import { SupportChat } from '@/components/layout/support-chat';
import { AskAi } from '../components/ask-ai';
import { TRUSTED_COMPANIES } from '../components/trusted-by';
import { WALL_OF_LOVE } from '../content/wall-of-love';
import { PRICING, REQUEST_DEMO_URL } from '../site';
import { Assistants } from './assistants';
import { CampaignTabs } from './campaign';
import { cx, landingText } from './copy';
import { DemoVideo, WatchDemo } from './demo';
import { FollowUpFlow } from './follow-up';
import { Header } from './header';
import { IntegrationsDiagram } from './integrations';
import { PricingActions } from './pricing';
import { LandingShell } from './shell';
import { SiteFooter } from './site-footer';
import { TopBanner } from './top-banner';
import { VoiceSample } from './voice';
import { Wordmark } from './wordmark';
import s from './landing.module.css';

/** The Supademo click-through of a call that ends with a demo booked. */
const TOUR_URL =
  'https://app.supademo.com/embed/cmxsv4xya0bs1qmigl1kg5cwy?embed_v=2';

/** The opening rises in on first paint, each block a little after the last. */
const delay = (ms: number) => ({ '--rv-d': `${ms}ms` }) as CSSProperties;

/** Customers on the strip, each at the height that matches the others optically. */
const CUSTOMERS: Array<{ name: string; maxHeight: number; maxWidth?: number }> =
  [
    { name: 'Addiuva', maxHeight: 32 },
    { name: 'Digital Cambium', maxHeight: 34 },
    { name: 'FraudOps', maxHeight: 28 },
    { name: 'HandelNine', maxHeight: 28 },
    { name: 'Isle Cebu', maxHeight: 18, maxWidth: 190 }
  ];

const QUESTIONS = [
  'solo',
  'cost',
  'ai',
  'carrier',
  'install',
  'access'
] as const;

function Heading({
  eyebrow,
  title,
  intro
}: {
  eyebrow: string;
  title: string;
  intro: string;
}) {
  return (
    <div className={cx(s.sh, s.rx)}>
      <div>
        <p className={s.eyb} data-rv=''>
          {eyebrow}
        </p>
        <h2 className={s.h2} data-rv=''>
          {title}
        </h2>
      </div>
      <p className={s.intro} data-rv='140'>
        {intro}
      </p>
    </div>
  );
}

function Arrow() {
  return <ArrowRight className={s.ic} aria-hidden />;
}

/**
 * The new ringee.io home, «Book the meeting before you hang up», from the
 * Bitácora screen `portada-bn` (Ringee-App): the opening shows the moment Ana
 * accepts the demo while the call is still live. Every product picture is a
 * faithful replica with fictitious data until real captures exist.
 */
export function LandingPage({ className }: { className?: string }) {
  const t = landingText();
  const bold = { b: (chunks: ReactNode) => <b>{chunks}</b> };
  const review = WALL_OF_LOVE.find(
    (entry) => entry.id === 'trustpilot-muhammad-uzair'
  );
  const quote = review?.source === 'trustpilot' ? review : undefined;

  return (
    <LandingShell className={className}>
      <TopBanner />
      <Header />
      <main id='top'>
        <section className={cx(s.w, s.hero)}>
          <div className={cx(s.hz, s.rx)}>
            <div className={s.hzL}>
              <p className={cx(s.eyb, s.enter)} style={delay(0)}>
                {t('hero.eyebrow')}
              </p>
              <h1 className={cx(s.h1, s.enter)} style={delay(70)}>
                {t('hero.title')} <em>{t('hero.accent')}</em>
              </h1>
              <div className={cx(s.priceL, s.enter)} style={delay(140)}>
                <a className={cx(s.lk, s.dim)} href='#team-pricing'>
                  <span>
                    {t('hero.price', { price: PRICING.organization.price })}
                  </span>
                  <Arrow />
                </a>
              </div>
            </div>
            <div className={s.hzR}>
              <p className={cx(s.lede, s.enter)} style={delay(140)}>
                {t('hero.lede')}
              </p>
              <div className={cx(s.actsW, s.enter)} style={delay(210)}>
                <div className={s.acts}>
                  <a
                    className={s.btn}
                    href={REQUEST_DEMO_URL}
                    data-access
                    data-hero-cta
                  >
                    {t('hero.request')} <Arrow />
                  </a>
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

          <div className={s.tourC}>
            <div className={cx(s.sdmP, s.enterShot)} style={delay(280)}>
              <iframe
                src={TOUR_URL}
                title={t('tour.frame')}
                allow='fullscreen'
                allowFullScreen
              />
            </div>
            <div className={cx(s.hcCap, s.enter)} style={delay(520)}>
              <span>{t('tour.caption')}</span>
              <WatchDemo className={s.lk}>
                <span>{t('tour.full')}</span>
                <Arrow />
              </WatchDemo>
            </div>
          </div>

          <div
            className={cx(s.cl, s.rx)}
            role='group'
            aria-label={t('clients.label')}
          >
            <p className={s.enter} style={delay(600)}>
              {t('clients.teams')}
            </p>
            <ul>
              {CUSTOMERS.map((customer, k) => {
                const company = TRUSTED_COMPANIES.find(
                  (item) => item.name === customer.name
                );
                if (!company) return null;
                return (
                  <li
                    key={customer.name}
                    className={s.enter}
                    style={delay(640 + k * 70)}
                  >
                    <Image
                      src={company.darkLogo}
                      alt={company.name}
                      width={company.width}
                      height={company.height}
                      sizes='190px'
                      style={{
                        maxHeight: customer.maxHeight,
                        maxWidth: customer.maxWidth
                      }}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
          <p
            className={cx(s.whof, s.enter)}
            style={delay(900)}
            id='who-its-for'
          >
            {t.rich('clients.whoFor', {
              sales: (chunks) => <a href='/use-cases/sdr-teams'>{chunks}</a>,
              agencies: (chunks) => <a href='/use-cases/agencies'>{chunks}</a>,
              solo: (chunks) => <a href='/use-cases/freelancers'>{chunks}</a>
            })}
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
            <a className={s.lk} href='/sales-dialer'>
              <span>{t('campaign.explore')}</span>
              <Arrow />
            </a>
            <a className={cx(s.lk, s.dim)} href='/features/outbound-calling'>
              <span>{t('campaign.countries')}</span>
            </a>
            <a className={cx(s.lk, s.dim)} href='/phone-numbers'>
              <span>{t('campaign.numbers')}</span>
            </a>
            <a className={cx(s.lk, s.dim)} href='/features'>
              <span>{t('campaign.features')}</span>
            </a>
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
        </section>

        <section className={cx(s.w, s.sec)} id='integrations'>
          <Heading
            eyebrow={t('integrations.eyebrow')}
            title={t('integrations.title')}
            intro={t('integrations.intro')}
          />
          <IntegrationsDiagram />
          <div className={s.igA} data-rv=''>
            <a className={s.lk} href='/integrations'>
              <span>{t('integrations.see')}</span>
              <Arrow />
            </a>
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
                  {new Intl.DateTimeFormat('en-US', {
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
                <a className={cx(s.lk, s.dim)} href='/wall-of-love' data-rv=''>
                  <span>{t('quote.more')}</span>
                </a>
              </figcaption>
            </figure>
          </section>
        )}

        <section className={cx(s.w, s.sec)} id='team-pricing'>
          <Heading
            eyebrow={t('pricing.eyebrow')}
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
              <p className={s.pw} data-rv=''>
                {t('pricing.organizationWho')}
              </p>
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
              <p className={s.pw} data-rv=''>
                {t('pricing.freelancerWho')}
              </p>
            </div>
          </div>
          <div className={s.prN} data-rv=''>
            <p>{t.rich('pricing.usage', bold)}</p>
          </div>
          <PricingActions />
        </section>

        <section className={cx(s.w, s.sec)} id='faq'>
          <div className={cx(s.fq, s.rx)}>
            <div className={s.fqL}>
              <p className={s.eyb} data-rv=''>
                {t('faq.eyebrow')}
              </p>
              <h2 className={s.h2} data-rv=''>
                {t('faq.title')}
              </h2>
              <a className={s.lk} href='/support' data-rv=''>
                <span>{t('faq.support')}</span>
                <Arrow />
              </a>
            </div>
            <div>
              {QUESTIONS.map((key) => (
                <details key={key} data-rv=''>
                  <summary>
                    {t(`faq.${key}`)}
                    <Plus className={s.ic} aria-hidden />
                  </summary>
                  <p>{t(`faq.${key}Answer`)}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className={cx(s.w, s.cz, s.rx)}>
          <h2 data-rv=''>{t('closing.title')}</h2>
          <p data-rv=''>{t('closing.text')}</p>
          <a className={s.btn} href={REQUEST_DEMO_URL} data-access data-rv=''>
            {t('closing.request')} <Arrow />
          </a>
          <p className={s.fine} data-rv=''>
            {t('closing.fine')}
          </p>
          <Wordmark />
        </section>
      </main>
      <SiteFooter />
      <DemoVideo />
      {/* The same floating controls as the rest of the marketing site:
          Ask AI centred at the bottom, the support chat in its corner. */}
      <AskAi />
      <SupportChat />
    </LandingShell>
  );
}
