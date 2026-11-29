import { cn } from '@ringee/frontend-shared/lib/utils';

import { RINGEE_LOGO_GLYPHS, RINGEE_LOGO_VIEW_BOX } from './ringee-logo';

/**
 * The n8n logo, from n8n's own design system (n8n-io/n8n,
 * `@n8n/design-system/src/components/N8nLogo/logo-icon.svg` and
 * `logo-text.svg`, which share one coordinate space). The mark keeps n8n's
 * brand colour and the wordmark takes the current text colour, so the logo
 * reads in both themes. Used under nominative fair use to identify the
 * integration, like the partner marks in `company-logos.tsx`.
 */
export const N8N_BRAND_COLOR = '#EA4B71';

const N8N_ICON_PATH =
  'M48 96C52.5 96 54 94.5 54 90V78C54 60 60 54 78 54H90C108 54 114 60 114 78V90C114 94.5 115.5 96 120 96C124.5 96 126 94.5 126 90V78C126 60 132 54 150 54H162C180 54 186 60 186 78V90C186 94.5 187.5 96 192 96C196.5 96 198 94.5 198 90V78C198 60 204 54 222 54H234C238.5 54 240 52.5 240 48C240 43.5 238.5 42 234 42H222C204 42 198 36 198 18V6C198 1.5 196.5 0 192 0C187.5 0 186 1.5 186 6V18C186 36 180 42 162 42H150C132 42 126 36 126 18V6C126 1.5 124.5 0 120 0C115.5 0 114 1.5 114 6V18C114 36 108 42 90 42H78C60 42 54 36 54 18V6C54 1.5 52.5 0 48 0C43.5 0 42 1.5 42 6V18C42 36 36 42 18 42H6C1.5 42 0 43.5 0 48C0 52.5 1.5 54 6 54H18C36 54 42 60 42 78V90C42 94.5 43.5 96 48 96Z';

const N8N_TEXT_PATH =
  'M396 85.5C411.75 85.5 422.25 77.1562 422.25 64.5938C422.25 55.7812 417.562 49.3125 409.312 46.125C416.156 43.125 420 37.5 420 30.0938C420 18.375 410.438 10.5 396 10.5C381.562 10.5 372 18.375 372 30.0938C372 37.5 375.844 43.125 382.688 46.125C374.438 49.3125 369.75 55.7812 369.75 64.5938C369.75 77.1562 380.25 85.5 396 85.5ZM312 84H324V60.2812C324 46.6875 329.531 42.1875 337.688 42.1875C344.719 42.1875 348 45.4688 348 55.2188V84H360V51C360 39 353.625 31.5 340.969 31.5C332.625 31.5 327 34.9688 323.625 40.875V33H312V84ZM396 75C387.656 75 382.5 70.5938 382.5 63.2812C382.5 55.9688 387.656 51.5625 396 51.5625C404.344 51.5625 409.5 55.9688 409.5 63.2812C409.5 70.5938 404.344 75 396 75ZM396 41.625C388.781 41.625 384 37.5 384 31.3125C384 25.125 388.781 21 396 21C403.219 21 408 25.125 408 31.3125C408 37.5 403.219 41.625 396 41.625ZM432 84H444V60.2812C444 46.6875 449.531 42.1875 457.688 42.1875C464.719 42.1875 468 45.4688 468 55.2188V84H480V51C480 39 473.625 31.5 460.969 31.5C452.625 31.5 447 34.9688 443.625 40.875V33H432V84Z';

/** The full n8n logo: the mark and the "n8n" wordmark. Height via `className`. */
export function N8nLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox='0 0 480 96'
      role='img'
      aria-label='n8n'
      focusable='false'
      className={cn('w-auto', className)}
    >
      <path d={N8N_ICON_PATH} fill={N8N_BRAND_COLOR} />
      <path d={N8N_TEXT_PATH} fill='currentColor' />
    </svg>
  );
}

/** The n8n mark alone, for a node tile. Decorative: its tile names itself. */
export function N8nMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox='0 0 240 96'
      aria-hidden
      focusable='false'
      className={cn('w-auto', className)}
    >
      <path d={N8N_ICON_PATH} fill={N8N_BRAND_COLOR} />
    </svg>
  );
}

/** The Ringee.io wordmark in the current text colour, from the traced logo. */
export function RingeeWordmark({ className }: { className?: string }) {
  return (
    <svg
      viewBox={`0 0 ${RINGEE_LOGO_VIEW_BOX.width} ${RINGEE_LOGO_VIEW_BOX.height}`}
      role='img'
      aria-label='Ringee'
      focusable='false'
      fill='currentColor'
      className={cn('w-auto', className)}
    >
      {RINGEE_LOGO_GLYPHS.map((glyph) => (
        <path key={glyph.slice(0, 32)} d={glyph} fillRule='evenodd' />
      ))}
    </svg>
  );
}

/** "Ringee × n8n", both real logos at a matched optical size. */
export function RingeeN8nLockup({
  className,
  size = 'default'
}: {
  className?: string;
  size?: 'default' | 'lg';
}) {
  const large = size === 'lg';
  return (
    <div
      className={cn(
        'flex items-center',
        large ? 'gap-4 sm:gap-5' : 'gap-3',
        className
      )}
    >
      <RingeeWordmark className={large ? 'h-8 sm:h-9' : 'h-6'} />
      <span
        aria-hidden
        className={cn(
          'text-muted-foreground font-light',
          large ? 'text-2xl' : 'text-lg'
        )}
      >
        ×
      </span>
      <N8nLogo className={large ? 'h-[22px] sm:h-[26px]' : 'h-[17px]'} />
    </div>
  );
}
