import { setRequestLocale } from 'next-intl/server';
import {
  HomeEdition,
  homeMetadata
} from '@/features/marketing/landing-v2/home';

export const metadata = homeMetadata('es');

export default function SpanishHomePage() {
  setRequestLocale('es');
  return <HomeEdition locale='es' />;
}
