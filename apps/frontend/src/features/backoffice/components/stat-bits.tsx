'use client';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@ringee/frontend-shared/components/ui/card';

/** What the backoffice's analytics pages are made of. */

export function StatCard({
  label,
  value,
  hint
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
}) {
  return (
    <Card className='gap-3 py-4 sm:gap-6 sm:py-6'>
      <CardHeader className='px-4 pb-0 sm:px-6 sm:pb-2'>
        <CardDescription className='text-xs sm:text-sm'>
          {label}
        </CardDescription>
        <CardTitle className='text-xl sm:text-2xl'>{value}</CardTitle>
        {hint && <p className='text-muted-foreground text-xs'>{hint}</p>}
      </CardHeader>
    </Card>
  );
}

export function SectionCard({
  title,
  description,
  action,
  children
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <Card className='gap-4 py-4 sm:gap-6 sm:py-6'>
      <CardHeader className='flex flex-col gap-3 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6'>
        <div>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
        {action}
      </CardHeader>
      {children && (
        <CardContent className='overflow-x-auto px-4 sm:px-6'>
          {children}
        </CardContent>
      )}
    </Card>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className='text-muted-foreground py-6 text-center text-sm'>{children}</p>
  );
}

/** A part of a whole, 0-100. The number itself goes beside it, as text. */
export function ShareBar({ percent }: { percent: number }) {
  return (
    <div className='bg-muted h-2 w-full overflow-hidden rounded-full'>
      <div
        className='h-full rounded-full'
        style={{
          width: `${Math.min(Math.max(percent, 0), 100)}%`,
          backgroundColor: 'var(--chart-1)'
        }}
      />
    </div>
  );
}
