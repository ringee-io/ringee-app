'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, Copy, X } from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { SideDrawer } from '@ringee/frontend-shared/components/ui/side-drawer';
import { cn } from '@ringee/frontend-shared/lib/utils';

/** Is a dialog, a popover or a menu open over the page? It owns Escape. */
export function layerOpen(): boolean {
  return !!document.querySelector(
    '[data-slot="dialog-content"],[data-slot="alert-dialog-content"],[data-slot="popover-content"],[data-slot="select-content"],[data-slot="dropdown-menu-content"]'
  );
}

/**
 * The detail of one record, on the right: fixed header and footer, the body
 * scrolls. The footer closes it and walks to the previous or next record of
 * the list behind it, which stays as it was.
 */
export function HistoryDrawerShell({
  id,
  eyebrow,
  title,
  subtitle,
  meta,
  actions,
  recordId,
  position,
  onPrevious,
  onNext,
  onClose,
  children
}: {
  id: string;
  eyebrow: string;
  title: string;
  subtitle?: string | null;
  meta?: ReactNode;
  /** Controls of this record, before copying its id and closing. */
  actions?: ReactNode;
  recordId: string;
  /** Where the record is in the list; null when it is not in this page. */
  position: { index: number; total: number } | null;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useTranslations('common.history.drawer');
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);

  // A new record starts at its top, with the focus on its name.
  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [recordId]);

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(recordId);
      toast.success(t('idCopied'));
    } catch {
      toast.error(t('idCopyFailed'));
    }
  };

  return (
    <SideDrawer labelledBy={`${id}-title`}>
      <header className='grid gap-2.5 border-b px-5 pt-3.5 pb-[18px]'>
        <div className='flex items-center justify-between gap-2'>
          <span className='text-muted-foreground text-xs'>{eyebrow}</span>
          <div className='flex items-center gap-[3px]'>
            {actions}
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='size-[30px]'
              onClick={() => void copyId()}
              aria-label={t('copyId')}
              title={t('copyId')}
            >
              <Copy />
            </Button>
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='size-[30px]'
              onClick={onClose}
              aria-label={t('closeDetails')}
            >
              <X />
            </Button>
          </div>
        </div>
        <h2
          ref={heading}
          id={`${id}-title`}
          tabIndex={-1}
          className='text-[20px] leading-tight font-semibold tracking-[-0.02em] outline-none'
        >
          {title}
        </h2>
        {subtitle ? (
          <p className='text-muted-foreground -mt-1 text-[13px]'>{subtitle}</p>
        ) : null}
        {meta ? (
          <div className='flex flex-wrap items-center gap-[7px] text-xs'>
            {meta}
          </div>
        ) : null}
      </header>

      <div
        ref={body}
        className='grid min-h-0 flex-1 content-start gap-[21px] overflow-y-auto p-5'
      >
        {children}
      </div>

      <footer className='flex items-center justify-between gap-[7px] border-t px-5 pt-3.5 pb-4'>
        <Button type='button' variant='ghost' onClick={onClose}>
          {t('close')}
        </Button>
        <div className='flex items-center gap-[5px]'>
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='size-[30px]'
            onClick={onPrevious ?? undefined}
            disabled={!onPrevious}
            aria-label={t('previous')}
          >
            <ChevronLeft />
          </Button>
          {position ? (
            <span className='text-muted-foreground text-xs tabular-nums'>
              {t('position', position)}
            </span>
          ) : null}
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='size-[30px]'
            onClick={onNext ?? undefined}
            disabled={!onNext}
            aria-label={t('next')}
          >
            <ChevronRight />
          </Button>
        </div>
      </footer>
    </SideDrawer>
  );
}

export function DrawerSection({
  label,
  children
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <section className='grid gap-2.5'>
      <h3 className='text-muted-foreground text-xs font-semibold tracking-[0.06em] uppercase'>
        {label}
      </h3>
      {children}
    </section>
  );
}

/** Labelled facts, each on its own line; an empty one says "Not set". */
export function DrawerFacts({
  items
}: {
  items: { label: string; value: ReactNode; mono?: boolean }[];
}) {
  const t = useTranslations('common.history.drawer');
  return (
    <dl className='grid gap-3'>
      {items.map((item) => (
        <div key={item.label} className='flex gap-3 text-[13px] leading-snug'>
          <dt className='text-muted-foreground w-[92px] shrink-0'>
            {item.label}
          </dt>
          <dd
            className={cn(
              'min-w-0 [overflow-wrap:anywhere]',
              item.mono && 'font-mono text-xs tabular-nums'
            )}
          >
            {item.value || (
              <span className='text-muted-foreground font-sans text-[13px]'>
                {t('notSet')}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function DrawerNote({ children }: { children: ReactNode }) {
  return (
    <p className='bg-muted/30 rounded-lg border px-3.5 py-3 text-[13px] leading-relaxed whitespace-pre-wrap'>
      {children}
    </p>
  );
}

/** What this record led to, with the way to go there. */
export function DrawerRelated({
  title,
  text,
  action
}: {
  title: string;
  text?: string | null;
  action?: ReactNode;
}) {
  return (
    <div className='grid gap-[7px] rounded-lg border bg-emerald-500/[0.05] px-3.5 py-[13px]'>
      <strong className='text-[13px] font-medium'>{title}</strong>
      {text ? (
        <p className='text-muted-foreground text-xs leading-normal'>{text}</p>
      ) : null}
      {action ? (
        <div className='mt-[3px] justify-self-start'>{action}</div>
      ) : null}
    </div>
  );
}
