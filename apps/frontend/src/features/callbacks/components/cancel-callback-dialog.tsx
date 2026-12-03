'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { ApiError } from '@ringee/frontend-shared/lib/api';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@ringee/frontend-shared/components/ui/dialog';
import type { HistoryFormat } from '@/components/history/history-format';
import type { CallbackRecord } from '../types';

/**
 * "Cancel callback" asks first and says what happens: it leaves the call
 * queue and stays in the history as Cancelled. A second press while the
 * first is on its way does nothing.
 */
export function CancelCallbackDialog({
  callback,
  name,
  fmt,
  onClose,
  onCancelled
}: {
  callback: CallbackRecord;
  name: string;
  fmt: HistoryFormat;
  onClose: () => void;
  onCancelled: (callback: CallbackRecord) => void;
}) {
  const t = useTranslations('calls.callbacks.page.cancel');
  const api = useApi();
  const [cancelling, setCancelling] = useState(false);

  const confirm = async () => {
    if (cancelling) return;
    setCancelling(true);
    try {
      await api.patch(`/callbacks/${encodeURIComponent(callback.id)}/cancel`);
      toast.success(t('done'), { description: t('doneHint') });
      onCancelled({ ...callback, status: 'cancelled' });
    } catch (error) {
      toast.error(
        error instanceof ApiError && error.status === 409
          ? t('beingPlaced')
          : t('failed')
      );
      setCancelling(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !cancelling && onClose()}>
      <DialogContent
        role='alertdialog'
        showCloseButton={false}
        className='gap-3.5 rounded-xl p-[21px] text-base sm:max-w-[400px]'
      >
        <div className='grid gap-[3px] border-b pb-3.5'>
          <DialogTitle className='text-[16.8px] leading-snug font-semibold'>
            {t('title')}
          </DialogTitle>
          <DialogDescription className='text-[12.8px]'>
            {t('description')}
          </DialogDescription>
        </div>
        <p className='bg-muted/30 rounded-lg border px-3.5 py-3 text-[13px] leading-relaxed whitespace-pre-wrap'>
          {`${name} · ${fmt.whenLong(new Date(callback.scheduledAt))}`}
          {callback.note?.trim() ? `\n${callback.note.trim()}` : ''}
        </p>
        <div className='flex justify-end gap-[7px] border-t pt-3.5'>
          <Button
            type='button'
            variant='outline'
            onClick={onClose}
            disabled={cancelling}
          >
            {t('keep')}
          </Button>
          <Button
            type='button'
            variant='destructive'
            onClick={() => void confirm()}
            disabled={cancelling}
          >
            {cancelling ? <Loader2 className='animate-spin' /> : null}
            {t('confirm')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
