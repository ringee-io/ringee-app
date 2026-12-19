import type { ReactNode } from 'react';
import { Mail, Phone, Play, ScanSearch } from 'lucide-react';
import { SupportChat } from '@/components/layout/support-chat';
import { AskAi } from '../components/ask-ai';
import { RequestDemoForm } from '../components/request-demo-form';
import { PRICING } from '../site';
import { cx, enterDelay as delay, landingText, LANDING_HOME } from './copy';
import { CustomerLogos } from './customers';
import { DemoVideo, WatchDemo } from './demo';
import { Header } from './header';
import { LandingLink } from './navigate';
import { Arrow, Faq } from './parts';
import { Reviews } from './reviews';
import { LandingShell } from './shell';
import { SiteFooter } from './site-footer';
import { TopBanner } from './top-banner';
import { Wordmark } from './wordmark';
import s from './landing.module.css';

/** The access questions first: this page is where people ask them. */
const QUESTIONS = [
  'access',
  'install',
  'cost',
  'solo',
  'carrier',
  'ai'
] as const;

const STEPS: Array<{ key: 'review' | 'email' | 'call'; icon: ReactNode }> = [
  { key: 'review', icon: <ScanSearch className={s.ic} aria-hidden /> },
  { key: 'email', icon: <Mail className={s.ic} aria-hidden /> },
  { key: 'call', icon: <Phone className={s.ic} aria-hidden /> }
];

/**
 * The preview's request page: the real `/request-demo` form, which posts the
 * same request, in the home's frame but dark: the light home fades into it
 * and back (`@view-transition` in the stylesheet). The opening holds the form
 * beside what happens after it is sent, then the customers, their own words,
 * the access questions and a way back to the form.
 */
export function RequestPage({ className }: { className?: string }) {
  const t = landingText();

  return (
    <LandingShell className={className} theme='dark' arriveAt='request'>
      <TopBanner />
      <Header home={LANDING_HOME} request={false} />
      <main id='top'>
        <section className={cx(s.w, s.hero)}>
          <div className={s.rq}>
            <div className={s.rqL}>
              <p className={cx(s.eyb, s.enter)} style={delay(0)}>
                {t('request.eyebrow')}
              </p>
              <h1 className={cx(s.h1, s.enter)} style={delay(70)}>
                {t('request.title')} <em>{t('request.accent')}</em>
              </h1>
              <p className={cx(s.lede, s.enter)} style={delay(140)}>
                {t('request.lede')}
              </p>

              <h2 className={cx(s.rqH, s.enter)} style={delay(210)}>
                {t('request.next')}
              </h2>
              <ol className={s.rqSteps}>
                {STEPS.map(({ key, icon }, k) => (
                  <li key={key} className={s.enter} style={delay(260 + k * 70)}>
                    <i>{icon}</i>
                    <div>
                      <b>{t(`request.${key}`)}</b>
                      <p>{t(`request.${key}Text`)}</p>
                    </div>
                  </li>
                ))}
              </ol>

              <div className={cx(s.rqMore, s.enter)} style={delay(470)}>
                <WatchDemo className={s.pl}>
                  <i>
                    <Play className={cx(s.ic, s.f)} aria-hidden />
                  </i>
                  {t('hero.demo')}
                </WatchDemo>
                <LandingLink
                  className={cx(s.lk, s.dim)}
                  href={`${LANDING_HOME}#team-pricing`}
                >
                  <span>
                    {t('hero.price', { price: PRICING.organization.price })}
                  </span>
                  <Arrow />
                </LandingLink>
              </div>
            </div>

            <div className={s.rqR}>
              <div
                className={cx(s.rqCard, s.enterShot)}
                style={delay(180)}
                id='request'
              >
                <h2>{t('request.formTitle')}</h2>
                <p>{t('request.formNote')}</p>
                <div className={s.rqForm}>
                  <RequestDemoForm
                    classNames={{
                      input: s.rqInput,
                      phone: s.rqPhone,
                      invalid: s.rqInvalid,
                      submit: s.rqSubmit
                    }}
                    submitLabel={t('request.submit')}
                    notice={t('request.notice')}
                  />
                </div>
              </div>
            </div>
          </div>

          <CustomerLogos enterAt={560} />
        </section>

        <Reviews />

        <Faq questions={QUESTIONS} />

        <section className={cx(s.w, s.cz, s.rx)}>
          <h2 data-rv=''>{t('request.closingTitle')}</h2>
          <p data-rv=''>{t('request.closingText')}</p>
          <a className={s.btn} href='#request' data-rv=''>
            {t('request.back')} <Arrow />
          </a>
          <Wordmark />
        </section>
      </main>
      <SiteFooter />
      <DemoVideo />
      <AskAi />
      <SupportChat />
    </LandingShell>
  );
}
