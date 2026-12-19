import { SpanishNumberPage } from '@/features/marketing/components/spanish-number-page';
import {
  getSpanishNumbers,
  spanishNumberMetadata
} from '@/features/marketing/content/es/numbers';

const catalogEntry = getSpanishNumbers('united-states-of-america');
if (!catalogEntry)
  throw new Error(
    'The U.S. number page requires the published pricing catalog.'
  );

const numbers = catalogEntry;

export const metadata = spanishNumberMetadata(numbers);

export default function Page() {
  return <SpanishNumberPage numbers={numbers} />;
}
