'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { CreditPopover } from '@/features/credit/components/credit.popover';
import { useCreditStore } from '@/features/credit/store/credit.store';
import { useCommands } from './commands';
import { TOUCH } from './ui';

/**
 * In the place of the field while there is no credit. Whoever can add some does
 * it here; a member is told whom to ask, and never how much there is.
 */
export function OutOfCredit({ canAddCredit }: { canAddCredit: boolean }) {
  const t = useTranslations('assistant.credit');
  const { minimize } = useCommands();
  // Before its first call the credit button offers that call instead.
  const funds = useCreditStore(
    (state) => state.hasLoaded && !state.freeCallTrial
  );
  const add = <Button className={TOUCH}>{t('add')}</Button>;
  return (
    <div className='flex items-center gap-[12px] border-t py-[12px] pr-[12px] pl-[16px] text-[13px] leading-[1.45] max-lg:text-[14px]'>
      <div className='min-w-0 flex-1' role='status'>
        <p className='text-[14px] font-semibold max-lg:text-[15px]'>
          {t(canAddCredit ? 'title' : 'memberTitle')}
        </p>
        <p className='text-muted-foreground'>
          {t(canAddCredit ? 'admin' : 'member')}
        </p>
      </div>
      {!canAddCredit ? null : funds ? (
        <CreditPopover fetch={false} entryPoint='low_balance_prompt'>
          {add}
        </CreditPopover>
      ) : (
        <Button asChild className={TOUCH}>
          <Link href='/dashboard/billing' onClick={minimize}>
            {t('add')}
          </Link>
        </Button>
      )}
    </div>
  );
}
