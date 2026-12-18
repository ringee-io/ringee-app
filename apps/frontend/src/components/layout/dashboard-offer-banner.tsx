'use client';

import { OfferBanner } from '@/features/offers';

function observeBannerHeight(banner: HTMLDivElement | null) {
  const inset = banner?.parentElement;
  if (!banner || !inset) return;

  const observer = new ResizeObserver(([entry]) => {
    inset.style.setProperty(
      '--dashboard-banner-height',
      `${entry.contentRect.height}px`
    );
  });
  observer.observe(banner);

  return () => {
    observer.disconnect();
    inset.style.removeProperty('--dashboard-banner-height');
  };
}

export function DashboardOfferBanner() {
  return (
    <div ref={observeBannerHeight} className='shrink-0'>
      <OfferBanner placement='TOP_BANNER' />
    </div>
  );
}
