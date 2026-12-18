import type { Metadata } from 'next';
import { metadata as canonicalMetadata } from '@/app/(marketing)/privacy/page';

export { default } from '@/app/(marketing)/privacy/page';

export const metadata: Metadata = {
  ...canonicalMetadata,
  robots: { index: false, follow: false }
};
