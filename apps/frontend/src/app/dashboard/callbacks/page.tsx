import PageContainer from '@/components/layout/page-container';
import { CallbacksView } from '@/features/callbacks/components/callbacks-view';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata() {
  const t = await getTranslations('calls.callbacks');
  return {
    title: t('metaTitle'),
    description: t('metaDescription')
  };
}

export default function CallbacksPage() {
  return (
    <PageContainer scrollable>
      <div className='flex min-w-0 flex-1 flex-col'>
        <CallbacksView />
      </div>
    </PageContainer>
  );
}
