import type { Metadata } from 'next';
import { metadata as canonicalMetadata } from '@/app/(marketing)/support/page';

export { default } from '@/app/(marketing)/support/page';

export const metadata: Metadata = {
  ...canonicalMetadata,
  robots: { index: false, follow: false }
};
