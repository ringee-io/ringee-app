import PrivacyPageView from '@/features/landing/components/privacy.page.view';
import { Metadata } from 'next';
import { DetailLayout } from '@/features/marketing/components/detail-layout';

export const metadata: Metadata = {
  title: 'Privacy Policy | Ringee',
  description:
    'Read how Ringee collects, uses and protects personal information and call data across its calling services, apps and website.',
  keywords: [
    'Ringee privacy policy',
    'data protection',
    'user privacy',
    'VoIP app privacy',
    'data security',
    'Ringee.io'
  ],
  alternates: {
    canonical: 'https://www.ringee.io/privacy'
  },
  robots: {
    index: true,
    follow: true
  },
  openGraph: {
    title: 'Privacy Policy — Ringee',
    description:
      'Read how Ringee ensures your data privacy and security while using our communication and calling services.',
    url: 'https://www.ringee.io/privacy',
    type: 'article',
    siteName: 'Ringee.io',
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Ringee Privacy Policy'
      }
    ]
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Ringee Privacy Policy',
    description:
      'Your privacy matters. Learn how Ringee collects, uses, and protects your personal information and call data.',
    images: ['/og-image.png']
  }
};

export default function Page() {
  return (
    <DetailLayout
      items={[
        { name: 'Home', href: '/' },
        { name: 'Privacy', href: '/privacy' }
      ]}
    >
      <PrivacyPageView />
    </DetailLayout>
  );
}
