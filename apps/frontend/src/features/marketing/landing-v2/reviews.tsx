import Image from 'next/image';
import { ArrowUpRight, Mail, Star } from 'lucide-react';
import { ScreenshotLightbox } from '../components/wall-of-love-media';
import { TrustpilotMark } from '../components/wall-of-love-marks';
import {
  WALL_OF_LOVE,
  type WallAuthor,
  type WallEntry
} from '../content/wall-of-love';
import { TRUSTPILOT_URL } from '../site';
import { cx } from './copy';
import { getLandingCopy, landingText } from './copy.server';
import { LandingLink } from './navigate';
import { Arrow, Heading } from './parts';
import s from './landing.module.css';

type EntryOf<S extends WallEntry['source']> = Extract<WallEntry, { source: S }>;

/** The words that open the section: an email a customer sent the team. */
const FEATURED_ID = 'email-ray-massey';

const isEmail = (entry: WallEntry): entry is EntryOf<'email'> =>
  entry.source === 'email';
const isReview = (entry: WallEntry): entry is EntryOf<'trustpilot'> =>
  entry.source === 'trustpilot';

const longDate = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'long',
  timeZone: 'UTC'
});
const countries = new Intl.DisplayNames('en', { type: 'region' });

function day(date: string) {
  return longDate.format(new Date(`${date}T00:00:00Z`));
}

function Avatar({ author }: { author: WallAuthor }) {
  if (author.avatar)
    return (
      <Image
        className={s.tmAv}
        src={author.avatar}
        alt=''
        width={88}
        height={88}
        sizes='44px'
      />
    );
  const initials = author.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <span className={s.tmAv} aria-hidden>
      {initials}
    </span>
  );
}

function Stars({ rating, label }: { rating: number; label: string }) {
  return (
    <span className={s.stars} role='img' aria-label={label}>
      {Array.from({ length: rating }, (_, k) => (
        <Star key={k} className={cx(s.ic, s.f)} aria-hidden />
      ))}
    </span>
  );
}

/**
 * What customers wrote, from the wall of love (`content/wall-of-love.ts`) and
 * under its rules: every word as its author wrote it, in its own language,
 * linked to the original when there is one. An email opens the section with
 * its screenshot as proof; the Trustpilot reviews follow as cards. Other
 * networks stay on `/wall-of-love`.
 */
export async function Reviews() {
  const t = await landingText();
  const { locale } = await getLandingCopy();
  const featured = WALL_OF_LOVE.filter(isEmail).find(
    (entry) => entry.id === FEATURED_ID
  );
  // The page's own language first, then the wall's order.
  const reviews = WALL_OF_LOVE.filter(isReview).sort(
    (a, b) => Number(b.lang === locale) - Number(a.lang === locale)
  );

  return (
    <section className={cx(s.w, s.sec)} id='reviews'>
      <Heading
        eyebrow={t('reviews.eyebrow')}
        title={t('reviews.title')}
        intro={t('reviews.intro')}
      />

      {featured && (
        <figure className={s.tmF}>
          <div className={s.tmQ}>
            <p className={s.tmSrc} data-rv=''>
              <Mail className={s.ic} aria-hidden />
              <span>{t('reviews.email')}</span>
              {featured.subject && (
                <span lang={featured.lang}>
                  · {t('reviews.subject', { subject: featured.subject })}
                </span>
              )}
            </p>
            <blockquote lang={featured.lang} data-rv=''>
              {featured.text.split(/\n{2,}/).map((paragraph, k) => (
                <p key={k}>{paragraph}</p>
              ))}
            </blockquote>
          </div>
          <figcaption className={s.tmB}>
            <div className={s.tmWho} data-rv=''>
              <Avatar author={featured.author} />
              <span>
                <strong>{featured.author.name}</strong>
                {featured.author.title}
                <br />
                {day(featured.date)}
              </span>
            </div>
            {featured.screenshot && (
              <div className={s.tmShot} data-rv=''>
                <ScreenshotLightbox
                  image={featured.screenshot}
                  title={t('reviews.emailTitle', {
                    name: featured.author.name
                  })}
                  openLabel={t('reviews.viewEmail')}
                  closeLabel={t('reviews.close')}
                />
              </div>
            )}
          </figcaption>
        </figure>
      )}

      {reviews.length > 0 && (
        <ul className={s.tmG}>
          {reviews.map((review) => (
            <li key={review.id} data-rv=''>
              <article className={s.tmC}>
                <div className={s.tmTop}>
                  <Stars
                    rating={review.rating}
                    label={t('quote.stars', { rating: review.rating })}
                  />
                  <span className={s.tmTp}>
                    <TrustpilotMark className={s.tmTpM} />
                    Trustpilot
                  </span>
                </div>
                <h3 lang={review.lang}>{review.title}</h3>
                <p lang={review.lang}>{review.text}</p>
                <footer>
                  <div className={s.tmWho}>
                    <Avatar author={review.author} />
                    <span>
                      <strong>{review.author.name}</strong>
                      {[
                        review.country && countries.of(review.country),
                        day(review.date)
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                  {review.url && (
                    <a
                      className={s.lk}
                      href={review.url}
                      target='_blank'
                      rel='noopener noreferrer'
                      aria-label={t('reviews.readLabel', {
                        name: review.author.name
                      })}
                    >
                      <span>{t('reviews.read')}</span>
                      <ArrowUpRight className={s.ic} aria-hidden />
                    </a>
                  )}
                </footer>
              </article>
            </li>
          ))}
        </ul>
      )}

      <div className={s.more} data-rv=''>
        <LandingLink className={s.lk} href='/wall-of-love'>
          <span>{t('reviews.all')}</span>
          <Arrow />
        </LandingLink>
        <a
          className={cx(s.lk, s.dim)}
          href={TRUSTPILOT_URL}
          target='_blank'
          rel='noopener noreferrer'
        >
          <span>{t('reviews.trustpilot')}</span>
          <ArrowUpRight className={s.ic} aria-hidden />
        </a>
      </div>
    </section>
  );
}
