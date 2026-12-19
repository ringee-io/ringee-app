import { notFound } from 'next/navigation';
import { SpanishNumberPage } from '@/features/marketing/components/spanish-number-page';
import {
  ES_NUMBER_SLUGS,
  getSpanishNumbers,
  spanishNumberMetadata
} from '@/features/marketing/content/es/numbers';

type Params = { params: Promise<{ country: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(ES_NUMBER_SLUGS).map((country) => ({ country }));
}

async function load(params: Params['params']) {
  const { country } = await params;
  const slug = ES_NUMBER_SLUGS[country as keyof typeof ES_NUMBER_SLUGS];
  const numbers = slug && getSpanishNumbers(slug);
  if (!numbers) notFound();
  return numbers;
}

export async function generateMetadata({ params }: Params) {
  return spanishNumberMetadata(await load(params));
}

export default async function Page({ params }: Params) {
  return <SpanishNumberPage numbers={await load(params)} />;
}
