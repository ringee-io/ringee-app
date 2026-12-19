import { setRequestLocale } from 'next-intl/server';
import {
  HomeEdition,
  homeMetadata
} from '@/features/marketing/landing-v2/home';

export const dynamic = 'force-static';
export const metadata = homeMetadata('en');

export default function HomePage() {
  setRequestLocale('en');
  return <HomeEdition locale='en' />;
}
