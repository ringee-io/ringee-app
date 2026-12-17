import { OfferForm } from '@/features/backoffice/components/offer-form';

export default async function BackofficeNewOfferPage({
  searchParams
}: {
  searchParams: Promise<{ placement?: string }>;
}) {
  const { placement } = await searchParams;
  return (
    <OfferForm
      initialPlacement={placement === 'SIDEBAR' ? 'SIDEBAR' : undefined}
    />
  );
}
