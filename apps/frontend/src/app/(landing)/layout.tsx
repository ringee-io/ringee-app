import type { ReactNode } from 'react';
import {
  JsonLd,
  organizationJsonLd,
  webSiteJsonLd
} from '@/features/marketing/components/json-ld';

export default function LandingLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <JsonLd data={organizationJsonLd()} />
      <JsonLd data={webSiteJsonLd()} />
    </>
  );
}
