import PageContainer from '@/components/layout/page-container';
import { ActivitiesView } from '@/features/activities/components/activities-view';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata() {
  const t = await getTranslations('activities');
  return {
    title: t('metaTitle'),
    description: t('metaDescription')
  };
}

export default function ActivitiesPage() {
  return (
    <PageContainer scrollable={true}>
      <div className='flex min-w-0 flex-1 flex-col'>
        <ActivitiesView />
      </div>
    </PageContainer>
  );
}
