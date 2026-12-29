'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import {
  analyticsVisitorId,
  captureClientEvent
} from '@ringee/frontend-shared/lib/analytics/posthog';
import {
  RequestDemoForm,
  type RequestDemoIssue,
  type RequestDemoValues
} from '../components/request-demo-form';
import { marketingAttribution } from '../attribution';
import { motionReduced } from './navigate';
import { RequestChecks, type ChecksResult } from './request-checks';
import { useStage } from './use-stage';
import s from './landing.module.css';

const ConfirmEmail = dynamic(
  () =>
    import('./confirm-email')
      .then((module) => module.ConfirmEmail)
      // A page older than the site's last deploy: the account exists all the
      // same, and its password is in their inbox.
      .catch(() => SignInByPassword),
  { ssr: false }
);

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000/api';
const CONTACT_EMAIL = 'edisonpadilla.dev@gmail.com';

/** The checks stay on show at least this long, so they never just flash by. */
const MIN_CHECK_MS = 1500;
/** Then every row gets its mark, and there is time to read them. */
const RESULT_MS = 1700;

/** What the review answered: `POST /demo-requests`. */
type Answer =
  | { outcome: 'account_created' }
  | { outcome: 'needs_info'; issues: RequestDemoIssue[] }
  | { outcome: 'pending' };

type Failure = 'failed' | 'tooMany';
type Step = 'form' | 'checking' | 'code' | 'pending';

const NO_ISSUES: RequestDemoIssue[] = [];

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The access card, from the form to the app: the details are checked while the
 * visitor watches, and they go on to the code that opens their account, back
 * to the form with what to correct, or wait for an email.
 */
export function RequestAccess() {
  const t = useTranslations('request');
  const [step, setStep] = useState<Step>('form');
  const [person, setPerson] = useState<RequestDemoValues | null>(null);
  const [result, setResult] = useState<ChecksResult | null>(null);
  const [issues, setIssues] = useState(NO_ISSUES);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const { box, shown, panel } = useStage(step);
  const busy = useRef(false);

  // The button that had the focus is gone with the form.
  useEffect(() => {
    if (shown !== 'checking' && shown !== 'pending') return;
    box.current
      ?.querySelector<HTMLElement>('[tabindex="-1"][role="status"]')
      ?.focus({ preventScroll: true });
  }, [box, shown]);

  const submit = async (values: RequestDemoValues) => {
    if (busy.current) return;
    busy.current = true;
    setPerson(values);
    setResult(null);
    setAccount(null);
    setStep('checking');

    const [answer] = await Promise.all([send(values), pause(MIN_CHECK_MS)]);
    setFailure(typeof answer === 'string' ? answer : null);
    if (typeof answer === 'string') {
      setIssues(NO_ISSUES);
      setStep('form');
    } else if (answer.outcome === 'pending') {
      setStep('pending');
    } else {
      const found = answer.outcome === 'needs_info' ? answer.issues : NO_ISSUES;
      setResult({ issues: found });
      // The code is on its way while the marks are still being read.
      if (answer.outcome === 'account_created') setAccount(values.email);
      await pause(motionReduced() ? RESULT_MS / 2 : RESULT_MS);
      setIssues(found);
      setStep(answer.outcome === 'account_created' ? 'code' : 'form');
    }
    busy.current = false;
  };

  return (
    <div ref={box}>
      <div className={s.rqPanel} {...panel('form')}>
        <h2 className={s.rqTitle}>
          {issues.length ? t('fix.title') : t('formTitle')}
        </h2>
        <p className={s.rqNote}>
          {issues.length ? t('fix.text') : t('formNote')}
        </p>
        <div className={s.rqForm}>
          <RequestDemoForm
            classNames={{
              input: s.rqInput,
              phone: s.rqPhone,
              invalid: s.rqInvalid,
              submit: s.rqSubmit
            }}
            submitLabel={t('submit')}
            notice={t('notice')}
            issues={shown === 'form' ? issues : NO_ISSUES}
            error={failure ? t(failure, { email: CONTACT_EMAIL }) : undefined}
            onSubmit={(values) => void submit(values)}
          />
        </div>
      </div>

      {person && shown === 'checking' ? (
        <div className={s.rqPanel} {...panel('checking')}>
          <RequestChecks person={person} result={result} />
        </div>
      ) : null}

      {account ? (
        <div className={s.rqPanel} {...panel('code')}>
          <ConfirmEmail
            key={account}
            email={account}
            shown={shown === 'code'}
            onChangeEmail={() => {
              setIssues(NO_ISSUES);
              setStep('form');
            }}
          />
        </div>
      ) : null}

      {person && shown === 'pending' ? (
        <div className={s.rqPanel} {...panel('pending')}>
          <div role='status' tabIndex={-1}>
            <h2 className={s.rqTitle}>{t('pending.title')}</h2>
            <p className={s.rqNote}>
              {t.rich('pending.text', {
                email: person.email,
                b: (chunks) => <b>{chunks}</b>
              })}
            </p>
          </div>
          <div className={s.rqAside}>
            <p>
              {t.rich('pending.signIn', {
                a: (chunks) => <a href='/auth/sign-in'>{chunks}</a>
              })}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SignInByPassword({ email }: { email: string }) {
  const t = useTranslations('request.code');
  return (
    <>
      <h2 className={s.rqTitle}>{t('title')}</h2>
      <p className={s.rqNote}>
        {t.rich('account', { email, b: (chunks) => <b>{chunks}</b> })}
      </p>
      <div className={s.rqAside}>
        <p>
          {t.rich('password', {
            a: (chunks) => <a href='/auth/sign-in'>{chunks}</a>
          })}
        </p>
      </div>
    </>
  );
}

/** Public: the visitor has no session. The review runs before the answer. */
async function send(values: RequestDemoValues): Promise<Answer | Failure> {
  try {
    const response = await fetch(`${API_URL}/demo-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...values,
        ...marketingAttribution(),
        // The account this opens continues the visit that asked for it.
        visitorId: analyticsVisitorId()
      })
    });
    if (response.status === 429) return 'tooMany';
    if (!response.ok) return 'failed';
    reportSubmission();
    const answer = (await response.json()) as Partial<Answer>;
    // An API that does not say reviews the request on its own time.
    return answer.outcome ? (answer as Answer) : { outcome: 'pending' };
  } catch {
    return 'failed';
  }
}

let reported = false;

/** Once per visit: a correction is the same person's request. */
function reportSubmission() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('integration') !== 'n8n' && params.get('ref') !== 'n8n') {
    return;
  }
  if (reported) return;
  reported = true;
  captureClientEvent('integration_access_request_submitted', {
    integration: 'n8n',
    intent: params.get('interest') === 'agency' ? 'agency' : 'account'
  });
}
