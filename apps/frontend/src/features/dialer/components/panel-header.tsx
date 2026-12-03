'use client';

import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/** The strip across the top of a workspace column. */
export const PANEL_HEADER_CLASS =
  'flex h-12 w-full shrink-0 items-center justify-between gap-3 border-b px-4';

/**
 * The same quiet heading for contact, script and scheduling columns.
 */
export function PanelHeader({
  icon: Icon,
  title,
  children
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className={PANEL_HEADER_CLASS}>
      <h2 className='inline-flex min-w-0 items-center gap-2 text-sm font-semibold'>
        <Icon className='text-muted-foreground size-4 shrink-0' />
        {title}
      </h2>
      {children}
    </div>
  );
}
