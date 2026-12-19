import type { ReactNode } from 'react';
import { SupportChat } from '@/components/layout/support-chat';
import {
  JsonLd,
  organizationJsonLd,
  webSiteJsonLd
} from '@/features/marketing/components/json-ld';

export default function LandingLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <SupportChat />
      <JsonLd data={organizationJsonLd()} />
      <JsonLd data={webSiteJsonLd()} />
    </>
  );
}
