'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CreateOrganization, useClerk } from '@clerk/nextjs';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@ringee/frontend-shared/components/ui/dialog';
import { useOrganizationCreationStore } from '@ringee/frontend-shared/hooks/use-organization-creation';
import { useOrganizationPurchaseReturn } from '../hooks/use-organization-purchase-return';

/**
 * Where an organization is created: Clerk's form (logo, name, then
 * invitations) in a dialog. The workspace switcher and the locked Campaigns
 * tab open it through `useOrganizationCreationStore`, and it opens by itself
 * when the buyer of an Organization plan is back from Stripe.
 *
 * Mounted once in the dashboard shell: Clerk activates the organization before
 * the invitations, and what opened the dialog may be gone by then. The sidebar
 * would not do either, a phone only mounts it while it is open.
 *
 * Clerk navigates when the invitations are done, but leaves its form on
 * screen. So from the moment the organization exists, every way out of the
 * dialog opens the new workspace with a full load, as switching to it does:
 * each workspace-scoped store starts over in it.
 */
export function CreateOrganizationDialog() {
  const t = useTranslations('organizations');
  const clerk = useClerk();
  const open = useOrganizationCreationStore((state) => state.dialogOpen);
  const afterCreateUrl = useOrganizationCreationStore(
    (state) => state.afterCreateUrl
  );
  const closeDialog = useOrganizationCreationStore(
    (state) => state.closeDialog
  );
  const purchase = useOrganizationPurchaseReturn({
    title: t('purchaseReturn.paidTitle'),
    description: t('purchaseReturn.paidDescription')
  });
  const [leaving, setLeaving] = useState(false);

  // The workspace it was opened from: creating one makes another active.
  const openedFrom = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (open) openedFrom.current = clerk.organization?.id;
  }, [open, clerk]);

  const openWorkspace = () => {
    setLeaving(true);
    window.location.assign(afterCreateUrl);
    return afterCreateUrl;
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        if (clerk.organization?.id !== openedFrom.current) openWorkspace();
        else closeDialog();
      }}
    >
      <DialogContent
        className='border-none bg-transparent p-0 shadow-none sm:max-w-[425px]'
        aria-describedby={undefined}
        // A stray click must not throw away the name being typed.
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className='sr-only'>
          <DialogTitle>{t('switcher.createOrganization')}</DialogTitle>
        </DialogHeader>
        {leaving ? (
          <Notice busy title={t('switcher.opening')} />
        ) : purchase.awaiting === 'confirming' ? (
          <Notice
            busy
            title={t('purchaseReturn.confirmingTitle')}
            description={t('purchaseReturn.confirmingDescription')}
          />
        ) : purchase.awaiting === 'delayed' ? (
          <Notice
            title={t('purchaseReturn.delayedTitle')}
            description={t('purchaseReturn.delayedDescription')}
          >
            <Button variant='outline' onClick={purchase.retry}>
              {t('purchaseReturn.checkAgain')}
            </Button>
          </Notice>
        ) : (
          <CreateOrganization afterCreateOrganizationUrl={openWorkspace} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What the dialog says while there is no form in it. */
function Notice({
  busy = false,
  title,
  description,
  children
}: {
  busy?: boolean;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div
      role='status'
      className='bg-background flex flex-col items-center gap-4 rounded-xl border px-6 py-10 text-center shadow-lg'
    >
      {busy ? (
        <Loader2 className='size-6 animate-spin text-emerald-500' />
      ) : null}
      <div className='space-y-1.5'>
        <p className='text-base font-semibold'>{title}</p>
        {description ? (
          <p className='text-muted-foreground text-sm'>{description}</p>
        ) : null}
      </div>
      {children}
    </div>
  );
}
