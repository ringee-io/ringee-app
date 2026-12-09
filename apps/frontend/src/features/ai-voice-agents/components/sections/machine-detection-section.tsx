'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Switch } from '@ringee/frontend-shared/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@ringee/frontend-shared/components/ui/select';
import { Textarea } from '@ringee/frontend-shared/components/ui/textarea';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { useVoiceAgentApi } from '../../api';
import type { AgentDraft } from '../../hooks/use-agent-draft';
import type {
  MachineDetectionOffer,
  VoiceAgentAmdMode,
  VoiceAgentVoicemailAction
} from '../../types';
import { Field, selectTriggerClass, textAreaClass } from '../fields/field';
import { Section } from './section';

const ACTIONS: VoiceAgentVoicemailAction[] = [
  'end_call',
  'leave_message',
  'continue_conversation'
];
const MODES: VoiceAgentAmdMode[] = ['standard', 'premium'];

/**
 * Answering-machine detection for the calls this agent places.
 *
 * Shown only where the deployment offers it: the server says so, together
 * with the price of one detection, which is the price it charges — never a
 * figure typed into the page. A failed request is said so, with a retry:
 * detection is on by default, so hiding the section would also hide the only
 * way to turn it off.
 */
export function MachineDetectionSection({ draft }: { draft: AgentDraft }) {
  const t = useTranslations('aiVoiceAgents.machineDetection');
  const tCommon = useTranslations('aiVoiceAgents.common');
  const locale = useLocale();
  const api = useVoiceAgentApi();
  const [offer, setOffer] = useState<MachineDetectionOffer | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api
      .machineDetectionOffer()
      .then((loaded) => {
        if (!active) return;
        setOffer(loaded);
        setFailed(false);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [api, attempt]);

  if (failed && !offer) {
    return (
      <Section
        title={t('title')}
        hint={t('hint')}
        action={
          // Turning detection off never waits for the price; turning it on
          // does, so it is only offered once the price has loaded.
          draft.amdEnabled ? (
            <label className='flex items-center gap-2 text-sm'>
              <Switch
                checked
                onCheckedChange={(on) => {
                  if (!on) draft.setAmdEnabled(false);
                }}
                aria-label={t('enable')}
              />
              <span>{t('enable')}</span>
            </label>
          ) : undefined
        }
      >
        <div
          role='status'
          className='flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm'
        >
          <span>{t('loadError')}</span>
          <Button
            type='button'
            variant='outline'
            onClick={() => {
              setFailed(false);
              setAttempt((count) => count + 1);
            }}
          >
            {tCommon('tryAgain')}
          </Button>
        </div>
      </Section>
    );
  }

  if (!offer?.available) return null;

  const price = (mode: VoiceAgentAmdMode) =>
    new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 3,
      maximumFractionDigits: 5
    }).format(offer.pricePerDetection[mode]);

  return (
    <Section
      title={t('title')}
      hint={t('hint')}
      action={
        <label className='flex items-center gap-2 text-sm'>
          <Switch
            checked={draft.amdEnabled}
            onCheckedChange={draft.setAmdEnabled}
            aria-label={t('enable')}
          />
          <span>{t('enable')}</span>
        </label>
      }
    >
      {draft.amdEnabled ? (
        <>
          <Field
            label={t('action')}
            htmlFor='agent-voicemail-action'
            hint={t(`actionHints.${draft.voicemailAction}`)}
            className='max-w-md'
          >
            <Select
              value={draft.voicemailAction}
              onValueChange={(value) =>
                draft.setVoicemailAction(value as VoiceAgentVoicemailAction)
              }
            >
              <SelectTrigger
                id='agent-voicemail-action'
                className={selectTriggerClass}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ACTIONS.map((action) => (
                  <SelectItem key={action} value={action}>
                    {t(`actions.${action}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          {draft.voicemailAction === 'leave_message' ? (
            <Field
              label={t('message')}
              htmlFor='agent-voicemail-message'
              required
              error={draft.errors.voicemailMessage}
              hint={t('messageHint')}
              className='max-w-xl'
            >
              <Textarea
                id='agent-voicemail-message'
                value={draft.voicemailMessage}
                onChange={(e) => draft.setVoicemailMessage(e.target.value)}
                placeholder={t('messagePlaceholder')}
                maxLength={1000}
                rows={3}
                aria-invalid={Boolean(draft.errors.voicemailMessage)}
                className={textAreaClass}
              />
            </Field>
          ) : null}

          <Field label={t('mode')}>
            <div className='grid gap-3 sm:grid-cols-2'>
              {MODES.map((mode) => {
                const active = draft.amdMode === mode;
                return (
                  <button
                    key={mode}
                    type='button'
                    onClick={() => draft.setAmdMode(mode)}
                    aria-pressed={active}
                    className={cn(
                      'focus-visible:ring-ring rounded-lg border p-4 text-left transition-all focus-visible:ring-2 focus-visible:outline-none',
                      active
                        ? 'border-primary ring-primary/20 bg-primary/5 ring-2'
                        : 'hover:border-primary/40 hover:bg-muted/40'
                    )}
                  >
                    <div className='flex items-center gap-2'>
                      <span className='font-medium'>{t(`modes.${mode}`)}</span>
                      {active ? (
                        <Check className='text-primary ml-auto size-4 shrink-0' />
                      ) : null}
                    </div>
                    <p className='mt-1 text-sm'>
                      {t('pricePerDetection', { price: price(mode) })}
                    </p>
                    <p className='text-muted-foreground mt-1 text-xs'>
                      {t(`modeHints.${mode}`)}
                    </p>
                  </button>
                );
              })}
            </div>
          </Field>

          <p className='text-muted-foreground text-xs'>{t('billingNote')}</p>
        </>
      ) : (
        <p className='text-muted-foreground text-sm'>{t('disabledHint')}</p>
      )}
    </Section>
  );
}
