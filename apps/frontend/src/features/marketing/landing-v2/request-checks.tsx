'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { useTranslations } from 'next-intl';
import {
  formatPhoneNumberIntl,
  type Value as E164Number
} from 'react-phone-number-input';
import type {
  RequestDemoIssue,
  RequestDemoValues
} from '../components/request-demo-form';
import s from './landing.module.css';

/** What is on show while the review runs, and the issue each row can have. */
const ROWS = [
  { key: 'name', field: 'name' },
  { key: 'email', field: 'email' },
  { key: 'website', field: 'company_website' },
  { key: 'phone', field: 'phone' }
] as const;

/** How long the eye rests on a row before moving to the next. */
const LOOK_MS = 1300;
/** Past this the panel says it is taking longer. */
const LONG_MS = 11_000;

/** How the review ended: nothing to correct, or what. */
export type ChecksResult = { issues: RequestDemoIssue[] };

/**
 * The wait. The visitor's own details, one after another, while the server
 * checks them; a row is only marked once the answer is in, with its own
 * result.
 */
export function RequestChecks({
  person,
  result
}: {
  person: RequestDemoValues;
  result: ChecksResult | null;
}) {
  const t = useTranslations('request.checking');
  const [looking, setLooking] = useState(0);
  const [long, setLong] = useState(false);

  useEffect(() => {
    if (result) return;
    const eye = setInterval(
      () => setLooking((row) => (row + 1) % ROWS.length),
      LOOK_MS
    );
    const clock = setTimeout(() => setLong(true), LONG_MS);
    return () => {
      clearInterval(eye);
      clearTimeout(clock);
    };
  }, [result]);

  const value = {
    name: `${person.firstName} ${person.lastName}`,
    email: person.email,
    website: person.companyWebsite.replace(
      /^(https?:\/\/)?(www\.)?|\/+$/gi,
      ''
    ),
    phone:
      formatPhoneNumberIntl(person.phoneNumber as E164Number) ||
      person.phoneNumber
  };
  const [title, text] = !result
    ? [t('title'), long ? t('long') : t('text')]
    : result.issues.length
      ? [t('fix'), t('fixText')]
      : [t('done'), t('doneText')];

  return (
    <>
      <div role='status' tabIndex={-1}>
        <h2 key={title} className={s.rqTitle}>
          {title}
        </h2>
        <p key={text} className={s.rqNote}>
          {text}
        </p>
      </div>
      <ul className={s.rqChecks}>
        {ROWS.map(({ key, field }, index) => {
          const state = result
            ? result.issues.some((issue) => issue.field === field)
              ? 'fix'
              : 'ok'
            : index === looking
              ? 'look'
              : 'wait';
          return (
            <li
              key={key}
              data-state={state}
              style={{ '--i': index } as CSSProperties}
            >
              <Mark />
              <span>{t(key)}</span>
              <b>{value[key]}</b>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** A ring that turns while its row is looked at, then holds a tick or a "!". */
function Mark() {
  return (
    <svg className={s.rqMark} viewBox='0 0 24 24' aria-hidden>
      <circle cx='12' cy='12' r='10' />
      <circle className={s.rqArc} cx='12' cy='12' r='10' pathLength='100' />
      <path className={s.rqTick} d='m7.6 12.4 3 3 5.8-6.2' pathLength='1' />
      <path className={s.rqBang} d='M12 7.4v5.4M12 16.5v.1' pathLength='1' />
    </svg>
  );
}
