import type { ReactNode } from 'react';
import type { MarketingLocale } from '../locale';
import { MarketingLink as Link } from './marketing-link';
import {
  IconBrandGithub,
  IconBrandReddit,
  IconBrandX
} from '@tabler/icons-react';

import { Container } from './primitives';
import { CtaSection } from './cta-section';
import { FooterWordmark } from './footer-wordmark';
import { GITHUB_URL, SITE_NAME, siteText } from '../site';
import { getMarketingLocale } from '../locale.server';
import { marketingNavigation } from '../navigation';

export async function MarketingFooter({
  closing,
  locale: requestedLocale
}: {
  closing?: ReactNode;
  locale?: MarketingLocale;
} = {}) {
  const locale = requestedLocale ?? (await getMarketingLocale());
  const text = (value: string) => siteText(value, locale);
  const { footerColumns } = marketingNavigation(locale);
  const year = new Date().getFullYear();
  return (
    <footer>
      {/* The call to action stands on the giant logo, which sinks behind the
          border below. A page with its own CtaSection replaces this one. */}
      {closing ?? <CtaSection placement='footer' />}
      <FooterWordmark />
      <div className='border-border/40 border-t'>
        <Container className='py-14'>
          <div className='grid grid-cols-2 gap-10 md:grid-cols-3 lg:grid-cols-7 lg:gap-8'>
            <div className='col-span-2 md:col-span-3 lg:col-span-1'>
              <Link
                href='/'
                className='text-lg font-bold tracking-tight'
                aria-label={text('Ringee home')}
              >
                Ringee
              </Link>
              <p className='text-muted-foreground mt-3 max-w-xs text-sm text-pretty'>
                {text(
                  'Open calling infrastructure for human teams and AI voice agents.'
                )}
              </p>
            </div>

            {footerColumns.map((column) => (
              <nav key={column.title} aria-label={column.title}>
                {/* Not a heading: keeps the per-page heading outline focused on
                  page content. The nav's aria-label provides the group name. */}
                <p className='text-sm font-semibold'>{column.title}</p>
                <ul className='mt-4 flex flex-col gap-2.5'>
                  {column.links.map((link) => {
                    const external = link.href.startsWith('http');
                    return (
                      <li key={link.href + link.label}>
                        <Link
                          href={link.href}
                          className='text-muted-foreground hover:text-foreground text-sm'
                          {...(external
                            ? { target: '_blank', rel: 'noreferrer noopener' }
                            : {})}
                        >
                          {link.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </nav>
            ))}
          </div>

          <div className='border-border/40 mt-12 flex flex-col-reverse items-center justify-between gap-5 border-t pt-8 sm:flex-row'>
            <p className='text-muted-foreground text-sm'>
              &copy; {year} {SITE_NAME}.{' '}
              {text('One calling stack for humans and AI.')}
            </p>
            <div className='text-muted-foreground flex items-center gap-5'>
              <Link
                href={GITHUB_URL}
                target='_blank'
                rel='noreferrer noopener'
                aria-label={text('Ringee on GitHub')}
                className='hover:text-foreground'
              >
                <IconBrandGithub className='h-5 w-5' />
              </Link>
              <Link
                href='https://x.com/ringeeio'
                target='_blank'
                rel='noreferrer noopener'
                aria-label={text('Ringee on X')}
                className='hover:text-foreground'
              >
                <IconBrandX className='h-5 w-5' />
              </Link>
              <Link
                href='https://www.reddit.com/r/ringee/'
                target='_blank'
                rel='noreferrer noopener'
                aria-label={text('Ringee on Reddit')}
                className='hover:text-foreground'
              >
                <IconBrandReddit className='h-5 w-5' />
              </Link>
            </div>
          </div>
        </Container>
      </div>
    </footer>
  );
}
