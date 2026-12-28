'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react';
import { createPortal } from 'react-dom';
import { ClerkProvider, useSignIn } from '@clerk/nextjs';
import { OTPInput, REGEXP_ONLY_DIGITS } from 'input-otp';
import { useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { RingeeLogo } from './logo';
import s from './landing.module.css';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 30;
/** Without an answer by then, the code is taken as not sent. */
const SEND_TIMEOUT_MS = 15_000;
/** The digits turn green before the page gives way to the app. */
const DONE_MS = 520;
/** Past this, the browser is not going to open the session by itself. */
const ENTER_TIMEOUT_MS = 8_000;
const SIGN_IN_URL = '/auth/sign-in';
const CALL_URL = '/dashboard/call';

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

type CodeState =
  | 'sending'
  | 'ready'
  | 'verifying'
  | 'wrong'
  | 'expired'
  | 'unchecked'
  | 'unsent'
  | 'signedIn'
  | 'done'
  | 'opening';

type ConfirmEmailProps = {
  email: string;
  /** Whether it is the panel on show: it is mounted, and sends, before that. */
  shown: boolean;
  onChangeEmail: () => void;
};

/**
 * The way into a new account: a code sent to its mailbox, which is what proves
 * the mailbox is theirs (LIFE-004). Clerk sends it, counts the attempts and
 * opens the session. Loaded only once an account exists, so the marketing
 * pages stay without Clerk; the form is ours, so its UI is not loaded either.
 */
export function ConfirmEmail(props: ConfirmEmailProps) {
  return (
    <ClerkProvider prefetchUI={false}>
      <CodeForm {...props} />
    </ClerkProvider>
  );
}

function CodeForm({ email, shown, onChangeEmail }: ConfirmEmailProps) {
  const t = useTranslations('request.code');
  const { signIn } = useSignIn();
  const [state, setState] = useState<CodeState>('sending');
  const [code, setCode] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const started = useRef(false);
  const noteId = useId();

  const send = useCallback(async () => {
    setState('sending');
    setCode('');
    const { error } = await Promise.race([
      signIn.emailCode.sendCode({ emailAddress: email }),
      pause(SEND_TIMEOUT_MS).then(() => ({ error: new Error('timed out') }))
    ]);
    if (error) {
      setState(codeOf(error) === 'session_exists' ? 'signedIn' : 'unsent');
      return;
    }
    setState('ready');
    setResendIn(RESEND_SECONDS);
  }, [email, signIn]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void send();
  }, [send]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn(resendIn - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  const writable =
    state === 'ready' || state === 'wrong' || state === 'unchecked';
  useEffect(() => {
    if (shown && writable) field.current?.focus({ preventScroll: true });
  }, [shown, writable]);

  const verify = async (typed: string) => {
    setState('verifying');
    const { error } = await signIn.emailCode.verifyCode({ code: typed });
    if (signIn.status !== 'complete') {
      const refusal = codeOf(error);
      setCode('');
      if (refusal.includes('incorrect')) setState('wrong');
      else if (/expired|failed/.test(refusal)) {
        setState('expired');
        setResendIn(0);
      } else if (error || signIn.status === 'needs_first_factor') {
        // It was never checked. Offline, Clerk does not even call it an error.
        setState('unchecked');
      } else {
        // A login that asks for more than the code finishes on its own page.
        window.location.assign(SIGN_IN_URL);
      }
      return;
    }
    setState('done');
    await pause(DONE_MS);
    setState('opening');
    // In the history's place: going back from the app is not going back here.
    const entered = await Promise.race([
      signIn
        .finalize({
          navigate: ({ decorateUrl }) =>
            window.location.replace(decorateUrl(CALL_URL))
        })
        .then(({ error: refused }) => !refused),
      pause(ENTER_TIMEOUT_MS).then(() => false)
    ]);
    // The code was right, so the session exists: the app finds it, or asks
    // them to sign in. Nobody is left looking at the cover.
    if (!entered) window.location.replace(CALL_URL);
  };

  const strong = (chunks: ReactNode) => <b>{chunks}</b>;
  const noCode = state === 'unsent' || state === 'signedIn';
  const note = state === 'sending' ? 'sending' : noCode ? 'account' : 'text';
  const problem =
    noCode || state === 'wrong' || state === 'expired' || state === 'unchecked'
      ? t(state)
      : null;
  /** From here on the code is being used: nothing may change under it. */
  const settling =
    state === 'verifying' || state === 'done' || state === 'opening';

  return (
    <>
      <h2 className={s.rqTitle}>{t('title')}</h2>
      <p id={noteId} className={s.rqNote}>
        {t.rich(note, { email, b: strong })}
      </p>
      <OTPInput
        ref={field}
        value={code}
        onChange={(typed) => {
          setCode(typed);
          if (state !== 'ready') setState('ready');
        }}
        onComplete={(typed: string) => void verify(typed)}
        maxLength={CODE_LENGTH}
        pattern={REGEXP_ONLY_DIGITS}
        pasteTransformer={(pasted) => pasted.replace(/\D/g, '')}
        inputMode='numeric'
        autoComplete='one-time-code'
        aria-label={t('label')}
        aria-describedby={noteId}
        aria-invalid={state === 'wrong'}
        disabled={!writable}
        containerClassName={s.rqCode}
        render={({ slots }) =>
          slots.map(({ char, isActive }, index) => (
            <span
              key={index}
              className={s.rqDigit}
              data-state={state}
              data-active={(isActive && writable) || undefined}
              data-filled={char !== null || undefined}
              style={{ '--i': index } as CSSProperties}
            >
              {char}
            </span>
          ))
        }
      />
      <div className={s.rqCodeFoot}>
        <div className={s.rqProblem} role='alert'>
          {problem ? <p>{problem}</p> : null}
        </div>
        {state === 'signedIn' ? (
          <a className={s.rqLink} href={CALL_URL}>
            {t('open')}
          </a>
        ) : (
          <button
            type='button'
            className={s.rqLink}
            onClick={() => void send()}
            disabled={resendIn > 0 || state === 'sending' || settling}
          >
            {resendIn > 0 ? t('resendIn', { seconds: resendIn }) : t('resend')}
          </button>
        )}
        <button
          type='button'
          className={s.rqLink}
          onClick={onChangeEmail}
          disabled={settling}
        >
          {t('change')}
        </button>
      </div>
      <div className={s.rqAside}>
        <p>
          {t.rich('password', {
            a: (chunks) => <a href={SIGN_IN_URL}>{chunks}</a>
          })}
        </p>
      </div>
      {state === 'opening' ? <Opening /> : null}
    </>
  );
}

/**
 * Covers the page while the app loads, on the app's own background, so its
 * first paint continues this one instead of flashing.
 */
function Opening() {
  const t = useTranslations('request');
  const { resolvedTheme } = useTheme();
  return createPortal(
    <div
      role='status'
      className={s.rqVeil}
      data-app={resolvedTheme === 'light' ? 'light' : 'dark'}
    >
      <div>
        <RingeeLogo />
        <i aria-hidden />
        <p>{t('opening')}</p>
      </div>
    </div>,
    document.body
  );
}

/** Clerk's code for a refusal, wherever this error carries it. */
function codeOf(error: unknown): string {
  const { errors, code } = (error ?? {}) as {
    errors?: Array<{ code?: string }>;
    code?: string;
  };
  return errors?.[0]?.code ?? code ?? '';
}
