import { ArrowRight, Plus } from 'lucide-react';
import { faqJsonLd, JsonLd } from '../components/json-ld';
import type { MarketingLocale } from '../locale';
import { PRICING, SOURCE_LICENSE } from '../site';
import { cx } from './copy';
import { landingText } from './copy.server';
import { LandingLink } from './navigate';
import s from './landing.module.css';

/** The questions the home answers, in its order. */
export const QUESTIONS = [
  'definition',
  'powerDialer',
  'comparison',
  'openSource',
  'solo',
  'cost',
  'ai',
  'carrier',
  'install',
  'access'
] as const;

export type Question = (typeof QUESTIONS)[number];

/** A section's opening: eyebrow and title on the left, its intro on the right. */
export function Heading({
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
        <h2 className={s.h2} data-rv=''>
          <span className={s.eyb}>{eyebrow}</span> {title}
        </h2>
      </div>
      <p className={s.intro} data-rv='140'>
        {intro}
      </p>
    </div>
  );
}

export function Arrow() {
  return <ArrowRight className={s.ic} aria-hidden />;
}

/** "Before you start": the title on the left, the questions on the right. */
export async function Faq({
  questions = QUESTIONS,
  locale
}: {
  questions?: readonly Question[];
  locale?: MarketingLocale;
}) {
  const t = await landingText(locale);
  const faqs = questions.map((key) => ({
    question: t(`faq.${key}`),
    answer: t(`faq.${key}Answer`, {
      price: PRICING.organization.price,
      license: SOURCE_LICENSE.name
    })
  }));
  return (
    <section className={cx(s.w, s.sec)} id='faq'>
      <div className={cx(s.fq, s.rx)}>
        <div className={s.fqL}>
          <p className={s.eyb} data-rv=''>
            {t('faq.eyebrow')}
          </p>
          <h2 className={s.h2} data-rv=''>
            {t('faq.title')}
          </h2>
          <LandingLink className={s.lk} href='/support' data-rv=''>
            <span>{t('faq.support')}</span>
            <Arrow />
          </LandingLink>
        </div>
        <div>
          {faqs.map(({ question, answer }) => (
            <details key={question} data-rv=''>
              <summary>
                {question}
                <Plus className={s.ic} aria-hidden />
              </summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </div>
      <JsonLd data={faqJsonLd(faqs)} />
    </section>
  );
}
