'use client';

import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@ringee/frontend-shared/lib/utils';

/*
 * The small parts of the assistant. Sizes are in pixels on purpose: the
 * dashboard's scaled theme changes the spacing and text scales on a desktop,
 * and the bar has to measure the same on every page.
 */

export const FOCUS =
  'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50';

/** On a phone or a tablet every button is something a thumb can hit. */
export const TOUCH = 'max-lg:h-[44px] max-lg:px-[16px]';

/** The same for one that has to look smaller: only its edges reach further. */
export const TOUCH_AROUND =
  "relative max-lg:before:absolute max-lg:before:-inset-[6px] max-lg:before:content-['']";

export function IconButton({
  label,
  className,
  ...props
}: ComponentProps<'button'> & { label: string }) {
  return (
    <button
      type='button'
      aria-label={label}
      title={label}
      className={cn(
        'text-muted-foreground hover:bg-accent dark:hover:bg-accent/60 hover:text-foreground aria-pressed:bg-accent dark:aria-pressed:bg-accent/60 aria-pressed:text-foreground grid size-[28px] shrink-0 cursor-pointer place-items-center rounded-md transition-colors motion-reduce:transition-none max-lg:size-[44px]',
        '[&_svg]:size-[14px] max-lg:[&_svg]:size-[18px]',
        FOCUS,
        className
      )}
      {...props}
    />
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'border-foreground/20 border-t-foreground inline-block size-[12px] shrink-0 animate-spin rounded-full border-[1.75px] motion-reduce:[animation-duration:3s]',
        className
      )}
    />
  );
}

const TONES = {
  success: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  warning: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  neutral: 'bg-muted text-muted-foreground'
} as const;

export function Chip({
  tone,
  children
}: {
  tone: keyof typeof TONES;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'mr-[6px] inline-flex h-[22px] shrink-0 items-center rounded-full px-[10px] text-[12px] leading-none font-semibold whitespace-nowrap max-lg:mr-[2px]',
        TONES[tone]
      )}
    >
      {children}
    </span>
  );
}

// ── Cards ─────────────────────────────────────────────────────────

export function Card({ children }: { children: ReactNode }) {
  return (
    <section className='bg-background/55 min-w-0 rounded-xl border text-[13px] leading-[1.5]'>
      {children}
    </section>
  );
}

export function CardHead({
  icon,
  title,
  children
}: {
  icon?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className='text-muted-foreground flex min-h-[44px] items-center gap-[9px] py-[6px] pr-[8px] pl-[14px] [&>svg]:size-[16px] [&>svg]:shrink-0'>
      {icon}
      <h3 className='text-foreground min-w-0 flex-1 text-[14px] leading-[1.4] font-semibold break-words'>
        {title}
      </h3>
      {children}
    </header>
  );
}

export function CardRows({ children }: { children: ReactNode }) {
  return (
    <dl className='grid gap-[8px] border-t px-[14px] py-[11px]'>{children}</dl>
  );
}

export function CardRow({
  label,
  small,
  action,
  children
}: {
  label: string;
  /** What helps to read the value, quieter and beside it. */
  small?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className='grid grid-cols-[74px_minmax(0,1fr)] gap-[10px]'>
      <dt className='text-muted-foreground break-words'>{label}</dt>
      <dd className='flex min-w-0 items-start gap-[8px]'>
        <span className='min-w-0 flex-1 break-words whitespace-pre-line'>
          {children}
          {small ? (
            <small className='text-muted-foreground ml-[7px] text-[12px] max-lg:ml-0 max-lg:block max-lg:text-[13px]'>
              {small}
            </small>
          ) : null}
        </span>
        {action}
      </dd>
    </div>
  );
}

export function CardFoot({
  note,
  children
}: {
  note?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <footer className='flex items-center gap-[7px] border-t py-[9px] pr-[9px] pl-[14px] max-lg:flex-wrap max-lg:p-[12px]'>
      <div className='text-muted-foreground min-w-0 flex-1 text-[12px] leading-[1.45] break-words max-lg:flex-[1_0_100%] max-lg:text-[13px] empty:max-lg:hidden'>
        {note}
      </div>
      {children}
    </footer>
  );
}

/** Why the server refused, where the person was looking when it did. */
export function Refusal({ children }: { children: ReactNode }) {
  return (
    <p
      role='alert'
      className='border-t px-[14px] py-[9px] text-[12px] leading-[1.45] break-words text-red-600 max-lg:text-[13px] dark:text-red-300'
    >
      {children}
    </p>
  );
}

export const Mono = ({ children }: { children: ReactNode }) => (
  <span className='font-mono text-[12.5px]'>{children}</span>
);
