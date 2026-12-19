import { ArrowRight, Plus } from 'lucide-react';
import { cx, landingText } from './copy';
import { LandingLink } from './navigate';
import s from './landing.module.css';

/** The questions the home answers, in its order. */
export const QUESTIONS = [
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

export function Arrow() {
  return <ArrowRight className={s.ic} aria-hidden />;
}

/** "Before you start": the title on the left, the questions on the right. */
export function Faq({
  questions = QUESTIONS
}: {
  questions?: readonly Question[];
}) {
  const t = landingText();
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
          {questions.map((key) => (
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
  );
}
