'use client';

import { useOrganization } from '@clerk/nextjs';
import { zodResolver } from '@hookform/resolvers/zod';
import { FormInput } from '@ringee/frontend-shared/components/forms/form-input';
import { FormSelect } from '@ringee/frontend-shared/components/forms/form-select';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@ringee/frontend-shared/components/ui/dialog';
import { Form } from '@ringee/frontend-shared/components/ui/form';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  PROVIDER_META,
  type CrmAuthorize,
  type CrmConnectionScope,
  type CrmProviderType
} from '../types/crm';

export function needsCrmConnectionSettings(provider: CrmProviderType) {
  return (
    PROVIDER_META[provider].authKind === 'api_key' ||
    provider === 'bitrix24' ||
    provider === 'monday'
  );
}

export function CrmConnectDialog({
  provider,
  onConnected,
  onAuthorize,
  connectionScope,
  trigger
}: {
  provider: CrmProviderType;
  onConnected: () => void;
  onAuthorize: CrmAuthorize;
  connectionScope?: CrmConnectionScope;
  trigger?: ReactNode;
}) {
  const api = useApi();
  const t = useTranslations('crm');
  const { organization } = useOrganization();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const { name, authKind } = PROVIDER_META[provider];
  const usesApiKey = authKind === 'api_key';
  const usesBoards = provider === 'monday';
  const boardId = z
    .string()
    .trim()
    .regex(/^[1-9]\d{0,19}$/, t('oauthSettings.invalidBoard'));
  const form = useForm({
    resolver: zodResolver(
      z.object({
        accountHost: usesBoards
          ? z.literal('')
          : z
              .string()
              .trim()
              .min(1, t('apiKey.accountRequired'))
              .max(253, t('apiKey.accountRequired')),
        apiKey: usesApiKey
          ? z
              .string()
              .trim()
              .min(1, t('apiKey.keyRequired'))
              .max(2048, t('apiKey.keyRequired'))
          : z.literal(''),
        contactBoardId: usesBoards ? boardId : z.literal(''),
        companyBoardId: usesBoards ? boardId : z.literal(''),
        taskBoardId: z.union([z.literal(''), boardId]),
        scope: z.enum(['personal', 'organization'])
      })
    ),
    defaultValues: {
      accountHost: '',
      apiKey: '',
      contactBoardId: '',
      companyBoardId: '',
      taskBoardId: '',
      scope:
        connectionScope ??
        (organization ? ('organization' as const) : ('personal' as const))
    }
  });

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) {
      form.resetField('apiKey');
      setError('');
    }
  };

  const connect = form.handleSubmit(async (values) => {
    setError('');
    try {
      if (!usesApiKey) {
        const {
          accountHost,
          contactBoardId,
          companyBoardId,
          taskBoardId,
          scope
        } = values;
        await onAuthorize(
          provider,
          scope,
          usesBoards
            ? {
                contactBoardId,
                companyBoardId,
                ...(taskBoardId ? { taskBoardId } : {})
              }
            : { accountHost }
        );
        return;
      }
      const result = await api.post<{ ok: boolean }>(
        `/crm/${provider}/api-key/connect`,
        {
          accountHost: values.accountHost,
          apiKey: values.apiKey,
          scope: values.scope
        }
      );
      if (!result?.ok) throw new Error(t('toasts.connectionFailed'));
      changeOpen(false);
      toast.success(t('toasts.providerConnected', { provider: name }));
      onConnected();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : t('toasts.connectionFailed')
      );
    }
  });

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size='sm' className='w-full'>
            {t('apiKey.connect', { provider: name })}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('apiKey.connect', { provider: name })}</DialogTitle>
          <DialogDescription>
            {usesApiKey
              ? t('apiKey.description', { provider: name })
              : t(
                  usesBoards
                    ? 'oauthSettings.boardDescription'
                    : 'oauthSettings.portalDescription'
                )}
          </DialogDescription>
        </DialogHeader>
        <Form form={form} onSubmit={connect} className='grid gap-3'>
          {usesBoards ? (
            <>
              <FormInput
                control={form.control}
                name='contactBoardId'
                label={t('oauthSettings.contacts')}
                required
              />
              <FormInput
                control={form.control}
                name='companyBoardId'
                label={t('oauthSettings.accounts')}
                required
              />
              <FormInput
                control={form.control}
                name='taskBoardId'
                label={t('oauthSettings.tasks')}
              />
            </>
          ) : (
            <FormInput
              control={form.control}
              name='accountHost'
              label={t('apiKey.account')}
              required
            />
          )}
          {usesApiKey && (
            <FormInput
              control={form.control}
              name='apiKey'
              type='password'
              label={t('apiKey.key')}
              required
            />
          )}
          {organization && !connectionScope && (
            <FormSelect
              control={form.control}
              name='scope'
              label={t('apiKey.workspace')}
              options={[
                { value: 'organization', label: organization.name },
                { value: 'personal', label: t('scope.personal') }
              ]}
            />
          )}
          {error && (
            <p role='alert' className='text-destructive text-sm'>
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type='submit' disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting
                ? t('apiKey.connecting')
                : t('connect')}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
