'use client';

import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowRight, ChevronDown } from 'lucide-react';
import PhoneInput, {
  type Country,
  type Value as E164Number,
  getCountries,
  isValidPhoneNumber
} from 'react-phone-number-input';
import 'react-phone-number-input/style.css';

import { cn } from '@ringee/frontend-shared/lib/utils';

const NUMBER_OF_USERS_OPTIONS = [
  'Just me',
  '2–5',
  '6–20',
  '21–50',
  '51–200',
  '200+'
];

const REFERRAL_SOURCE_OPTIONS = [
  'n8n',
  'n8n agency inquiry',
  'Google or another search engine',
  'ChatGPT or another AI assistant',
  'GitHub / open source',
  'LinkedIn',
  'X (Twitter)',
  'Product Hunt',
  'A friend or colleague',
  'Other'
];

const schema = z.object({
  firstName: z
    .string()
    .trim()
    .min(1, { message: 'First name is required' })
    .max(100),
  lastName: z
    .string()
    .trim()
    .min(1, { message: 'Last name is required' })
    .max(100),
  email: z
    .string()
    .trim()
    .email({ message: 'Enter a valid work email' })
    .max(255),
  phoneNumber: z
    .string()
    .min(1, { message: 'Phone number is required' })
    .refine((value) => isValidPhoneNumber(value), {
      message: 'Enter a valid phone number for the selected country'
    }),
  companyWebsite: z
    .string()
    .trim()
    .max(255)
    .regex(/^(https?:\/\/)?[\w-]+(\.[\w-]+)+\S*$/i, {
      message: 'Enter a valid website, e.g. acme.com'
    }),
  numberOfUsers: z.string().min(1, { message: 'Select your team size' }),
  referralSource: z.string().min(1, { message: 'Tell us how you found us' }),
  // Honeypot — hidden from real users, only bots fill it.
  fax: z.string().max(255).optional()
});

type FormValues = z.infer<typeof schema>;

/** What the visitor sends: the form, and the country their browser is in. */
export type RequestDemoValues = FormValues & { country?: string };

/** One thing the review could not verify, as `POST /demo-requests` says it. */
export type RequestDemoIssue = {
  field: 'name' | 'email' | 'phone' | 'company_website' | 'team_size' | 'other';
  problem: string;
  request: string;
};

/** The field each issue is corrected in; `other` belongs to none. */
const ISSUE_FIELD = {
  name: 'firstName',
  email: 'email',
  phone: 'phoneNumber',
  company_website: 'companyWebsite',
  team_size: 'numberOfUsers',
  other: null
} as const satisfies Record<RequestDemoIssue['field'], keyof FormValues | null>;

/** The fields in the order they are read, to land on the first one marked. */
const FIELD_IDS = [
  ['firstName', 'demo-first-name'],
  ['email', 'demo-email'],
  ['phoneNumber', 'demo-phone'],
  ['companyWebsite', 'demo-website'],
  ['numberOfUsers', 'demo-users']
] as const;

const inputClass =
  'border-border/80 bg-background placeholder:text-muted-foreground/70 h-12 w-full rounded-xl border px-4 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none';

/**
 * PhoneInput renders a flag/country select plus an inner <input>, so the box
 * chrome lives on the container (focus-within instead of focus-visible) and
 * the inner input is stripped bare via arbitrary-variant selectors.
 */
const phoneInputClass =
  'border-border/80 bg-background h-12 w-full rounded-xl border px-4 text-sm transition-colors focus-within:ring-2 focus-within:ring-emerald-500 focus-within:ring-offset-2 focus-within:ring-offset-background ' +
  '[&_.PhoneInputInput]:h-full [&_.PhoneInputInput]:w-full [&_.PhoneInputInput]:bg-transparent [&_.PhoneInputInput]:text-sm [&_.PhoneInputInput]:outline-none [&_.PhoneInputInput]:placeholder:text-muted-foreground/70';

const errorInputClass =
  'border-red-500/70 focus-visible:ring-red-500 focus-within:ring-red-500';

/**
 * Best-effort ISO 3166-1 alpha-2 country from the browser's language tags
 * (e.g. "es-DO" -> "DO"). Used to preselect the phone country and stored with
 * the request so the team knows where the visitor is calling from.
 */
function detectBrowserCountry(): Country | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const tags = [...(navigator.languages ?? []), navigator.language];
  for (const tag of tags) {
    if (!tag) continue;
    try {
      const region = new Intl.Locale(tag).maximize().region?.toUpperCase();
      if (region && (getCountries() as string[]).includes(region)) {
        return region as Country;
      }
    } catch {
      // Malformed language tag — try the next one.
    }
  }
  return undefined;
}

function Field({
  label,
  htmlFor,
  error,
  needed,
  hint,
  children
}: {
  label: string;
  htmlFor: string;
  error?: string;
  /** What to enter instead, when the review sent it back. */
  needed?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className='flex flex-col gap-1.5'>
      <label htmlFor={htmlFor} className='text-sm font-medium'>
        {label}
      </label>
      {children}
      {error ? (
        <div role='alert' className='text-sm'>
          <p className='text-red-600 dark:text-red-400'>{error}</p>
          {needed ? <p className='text-muted-foreground'>{needed}</p> : null}
        </div>
      ) : hint ? (
        <p className='text-muted-foreground text-xs'>{hint}</p>
      ) : null}
    </div>
  );
}

/**
 * Class names that dress the form for another page, like the new home's
 * request page. Each one replaces the default it names.
 */
export type RequestDemoFormClassNames = {
  input?: string;
  phone?: string;
  invalid?: string;
  submit?: string;
};

/**
 * The /request-demo form: the fields and what is wrong with them. Whoever
 * renders it sends the values; what the review could not verify comes back as
 * `issues`, each marked on its field.
 */
export function RequestDemoForm({
  classNames,
  submitLabel,
  notice,
  issues,
  error,
  onSubmit
}: {
  classNames?: RequestDemoFormClassNames;
  submitLabel: string;
  notice: string;
  issues: RequestDemoIssue[];
  /** Why the request could not be sent. */
  error?: string;
  onSubmit: (values: RequestDemoValues) => void;
}) {
  const input = classNames?.input ?? inputClass;
  const invalid = classNames?.invalid ?? errorInputClass;
  // Detected after mount: `navigator` doesn't exist during SSR, and resolving
  // it in an effect keeps the server and first client render identical.
  const [detectedCountry, setDetectedCountry] = useState<Country | undefined>();
  useEffect(() => {
    setDetectedCountry(detectBrowserCountry());
  }, []);

  const {
    register,
    control,
    setValue,
    setError,
    handleSubmit,
    formState: { errors }
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      firstName: '',
      lastName: '',
      email: '',
      phoneNumber: '',
      companyWebsite: '',
      numberOfUsers: '',
      referralSource: '',
      fax: ''
    }
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('integration') === 'n8n' || params.get('ref') === 'n8n') {
      setValue(
        'referralSource',
        params.get('interest') === 'agency' ? 'n8n agency inquiry' : 'n8n'
      );
    }
  }, [setValue]);

  useEffect(() => {
    if (!issues.length) return;
    for (const { field, problem } of issues) {
      const name = ISSUE_FIELD[field];
      if (name) setError(name, { type: 'review', message: problem });
    }
    const [, id] =
      FIELD_IDS.find(([name]) =>
        issues.some(({ field }) => ISSUE_FIELD[field] === name)
      ) ?? [];
    if (id) document.getElementById(id)?.focus({ preventScroll: true });
  }, [issues, setError]);

  /** What the review asked for on a field it sent back, until it is edited. */
  const needed = (name: keyof FormValues) =>
    errors[name]?.type === 'review'
      ? issues.find(({ field }) => ISSUE_FIELD[field] === name)?.request
      : undefined;
  const general = issues.filter(({ field }) => !ISSUE_FIELD[field]);

  return (
    <form
      onSubmit={handleSubmit((values) =>
        onSubmit({ ...values, country: detectedCountry })
      )}
      noValidate
      className='grid gap-5'
    >
      {error ? (
        <p
          role='alert'
          className='rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-600 dark:text-red-400'
        >
          {error}
        </p>
      ) : null}
      {general.map(({ problem, request }) => (
        <div
          key={problem}
          role='alert'
          className='rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm'
        >
          <p className='text-red-600 dark:text-red-400'>{problem}</p>
          <p className='text-muted-foreground'>{request}</p>
        </div>
      ))}

      <div className='grid gap-5 sm:grid-cols-2'>
        <Field
          label='First name'
          htmlFor='demo-first-name'
          error={errors.firstName?.message}
          needed={needed('firstName')}
        >
          <input
            id='demo-first-name'
            type='text'
            autoComplete='given-name'
            placeholder='Jane'
            className={cn(input, errors.firstName && invalid)}
            {...register('firstName')}
          />
        </Field>
        <Field
          label='Last name'
          htmlFor='demo-last-name'
          error={errors.lastName?.message}
        >
          <input
            id='demo-last-name'
            type='text'
            autoComplete='family-name'
            placeholder='Doe'
            className={cn(input, errors.lastName && invalid)}
            {...register('lastName')}
          />
        </Field>
      </div>

      <Field
        label='Work email'
        htmlFor='demo-email'
        error={errors.email?.message}
        needed={needed('email')}
      >
        <input
          id='demo-email'
          type='email'
          autoComplete='email'
          placeholder='jane@acme.com'
          className={cn(input, errors.email && invalid)}
          {...register('email')}
        />
      </Field>

      <Field
        label='Phone number'
        htmlFor='demo-phone'
        error={errors.phoneNumber?.message}
        needed={needed('phoneNumber')}
      >
        <Controller
          name='phoneNumber'
          control={control}
          render={({ field }) => (
            <PhoneInput
              // Remount once detection resolves so the preselected country
              // updates; the controlled value survives the remount.
              key={detectedCountry ?? 'detecting'}
              id='demo-phone'
              international
              defaultCountry={detectedCountry}
              value={(field.value || undefined) as E164Number | undefined}
              onChange={(value) => field.onChange(value ?? '')}
              onBlur={field.onBlur}
              placeholder='Enter your phone number'
              className={cn(
                classNames?.phone ?? phoneInputClass,
                errors.phoneNumber && invalid
              )}
            />
          )}
        />
      </Field>

      <Field
        label='Company website'
        htmlFor='demo-website'
        error={errors.companyWebsite?.message}
        needed={needed('companyWebsite')}
        hint='Your company’s own site, on the same domain as your work email.'
      >
        <input
          id='demo-website'
          type='text'
          autoComplete='url'
          inputMode='url'
          placeholder='acme.com'
          className={cn(input, errors.companyWebsite && invalid)}
          {...register('companyWebsite')}
        />
      </Field>

      <div className='grid gap-5 sm:grid-cols-2'>
        <Field
          label='Number of users'
          htmlFor='demo-users'
          error={errors.numberOfUsers?.message}
          needed={needed('numberOfUsers')}
        >
          <div className='relative'>
            <select
              id='demo-users'
              className={cn(
                input,
                'appearance-none pr-10',
                errors.numberOfUsers && invalid
              )}
              defaultValue=''
              {...register('numberOfUsers')}
            >
              <option value='' disabled>
                Select team size
              </option>
              {NUMBER_OF_USERS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <ChevronDown
              className='text-muted-foreground pointer-events-none absolute top-1/2 right-4 h-4 w-4 -translate-y-1/2'
              aria-hidden
            />
          </div>
        </Field>
        <Field
          label='How did you find us?'
          htmlFor='demo-referral'
          error={errors.referralSource?.message}
        >
          <div className='relative'>
            <select
              id='demo-referral'
              className={cn(
                input,
                'appearance-none pr-10',
                errors.referralSource && invalid
              )}
              defaultValue=''
              {...register('referralSource')}
            >
              <option value='' disabled>
                Select an option
              </option>
              {REFERRAL_SOURCE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <ChevronDown
              className='text-muted-foreground pointer-events-none absolute top-1/2 right-4 h-4 w-4 -translate-y-1/2'
              aria-hidden
            />
          </div>
        </Field>
      </div>

      {/* Honeypot — visually hidden and skipped by keyboard/screen readers. */}
      <div
        aria-hidden
        className='absolute top-0 -left-[9999px] h-0 w-0 overflow-hidden'
      >
        <label htmlFor='demo-fax'>Fax</label>
        <input
          id='demo-fax'
          type='text'
          tabIndex={-1}
          autoComplete='off'
          {...register('fax')}
        />
      </div>

      <button
        type='submit'
        className={
          classNames?.submit ??
          'focus-visible:ring-offset-background inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-6 text-sm font-semibold text-white shadow-lg shadow-emerald-700/20 transition-all hover:bg-emerald-700/90 hover:shadow-xl hover:shadow-emerald-700/30 focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:outline-none active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60'
        }
      >
        {submitLabel}
        <ArrowRight className='h-4 w-4' aria-hidden />
      </button>

      <p className='text-muted-foreground text-center text-xs text-pretty'>
        {notice}
      </p>
    </form>
  );
}
