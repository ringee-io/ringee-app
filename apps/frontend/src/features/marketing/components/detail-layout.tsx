import type { ReactNode } from 'react';

import { PageTocLayout } from './page-toc';
import { Breadcrumbs } from './breadcrumbs';

type DetailBreadcrumbItem = {
  name: string;
  href: string;
};

type DetailLayoutProps = {
  children: ReactNode;
  items?: DetailBreadcrumbItem[];
  cta?: ReactNode;
  showToc?: boolean;
};

/**
 * Shared frame for marketing detail pages with breadcrumbs and an optional
 * table of contents on large screens.
 */
export function DetailLayout({
  children,
  items,
  cta,
  showToc = true
}: DetailLayoutProps) {
  return (
    <>
      {items?.length ? <Breadcrumbs items={items} /> : null}
      <div
        data-marketing-detail
        className='mx-auto w-full max-w-6xl px-4 pb-14 sm:px-4 lg:px-6'
      >
        {showToc ? (
          <PageTocLayout>{children}</PageTocLayout>
        ) : (
          <div className='min-w-0'>{children}</div>
        )}
      </div>
      {cta && cta}
    </>
  );
}

export default DetailLayout;
