'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  Loader2,
  Server,
  Sparkles
} from 'lucide-react';
import {
  Alert,
  AlertDescription
} from '@ringee/frontend-shared/components/ui/alert';
import { Badge } from '@ringee/frontend-shared/components/ui/badge';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Input } from '@ringee/frontend-shared/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@ringee/frontend-shared/components/ui/select';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { useSettingsDialogStore } from '@/features/settings/store/settings-dialog.store';
import type { AgentDraft } from '../../hooks/use-agent-draft';
import type { VoiceAgentType } from '../../types';
import { CallerNumberSelect } from '../caller-number-select';
import { Field, controlClass, selectTriggerClass } from '../fields/field';
import { Section } from './section';

/** Sentinel for "use the workspace's global calendar" — an empty selection. */
const GLOBAL_CALENDAR_VALUE = 'global';

/** Who the agent is, which model runs it, and — for booking — where it books. */
export function SetupSection({
  draft,
  type
}: {
  draft: AgentDraft;
  type: VoiceAgentType;
}) {
  const t = useTranslations('aiVoiceAgents.setup');
  const tCommon = useTranslations('aiVoiceAgents.common');
  const openSettings = useSettingsDialogStore((state) => state.openSettings);
  const booking =
    type === 'appointment_booking' || type === 'lead_qualification';
  // A receptionist never places calls, so it has no number to call from. Its
  // incoming numbers are assigned from the agent's header once it is active.
  const receptionist = type === 'receptionist';

  return (
    <div className='space-y-8'>
      <Section title={t('identity')} hint={t('identityHint')}>
        <Field
          label={t('agentName')}
          htmlFor='agent-name'
          required
          error={draft.errors.name}
          hint={t('agentNameHint')}
          className='max-w-md'
        >
          <Input
            id='agent-name'
            value={draft.name}
            onChange={(e) => draft.setName(e.target.value)}
            placeholder='Sofia'
            maxLength={60}
            aria-invalid={Boolean(draft.errors.name)}
            className={controlClass}
          />
        </Field>
      </Section>

      {receptionist ? null : (
        <Section title={t('number')} hint={t('numberHint')}>
          {draft.callerNumbers.length === 0 ? (
            <Alert className='rounded-lg'>
              <AlertTriangle className='size-4' />
              <AlertDescription className='flex flex-wrap items-center gap-2'>
                {t('noNumber')}
                <Button
                  asChild
                  variant='outline'
                  size='sm'
                  className='rounded-lg'
                >
                  <Link href='/dashboard/buy-number'>{t('getNumber')}</Link>
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <Field
              label={t('callerNumber')}
              htmlFor='agent-number'
              error={draft.errors.callerNumberId}
              hint={t('callerNumberHint')}
              className='max-w-md'
            >
              <CallerNumberSelect
                id='agent-number'
                numbers={draft.callerNumbers}
                value={draft.callerNumberId}
                onChange={draft.setCallerNumberId}
                placeholder={t('chooseNumber')}
                unsetLabel={t('askEachCall')}
                invalid={Boolean(draft.errors.callerNumberId)}
              />
            </Field>
          )}
        </Section>
      )}

      <Section title={t('model')} hint={t('modelHint')}>
        <div className='grid gap-3 sm:grid-cols-2'>
          {draft.models.map((model) => {
            const active = draft.modelProvider === model.provider;
            return (
              <button
                key={model.provider}
                type='button'
                onClick={() => draft.chooseModel(model.provider)}
                aria-pressed={active}
                className={cn(
                  'focus-visible:ring-ring rounded-lg border p-4 text-left transition-all focus-visible:ring-2 focus-visible:outline-none',
                  active
                    ? 'border-primary ring-primary/20 bg-primary/5 ring-2'
                    : 'hover:border-primary/40 hover:bg-muted/40'
                )}
              >
                <div className='flex items-center gap-2'>
                  <span className='font-medium'>{model.displayName}</span>
                  {model.recommended ? (
                    <Badge variant='secondary' className='rounded-lg'>
                      <Sparkles className='size-3' />
                      {t('recommended')}
                    </Badge>
                  ) : null}
                  {active ? (
                    <Check className='text-primary ml-auto size-4 shrink-0' />
                  ) : null}
                </div>

                {/* The version is the point: it is what tells someone whether
                    the model they read about is the one they are getting. */}
                <p className='text-muted-foreground mt-2 flex items-center gap-1.5 font-mono text-xs'>
                  <Server className='size-3 shrink-0' />
                  <span className='truncate'>{model.modelId}</span>
                </p>
                <p className='text-muted-foreground mt-1.5 text-xs'>
                  {model.hosting === 'ringee' ? t('selfHosted') : t('ownKey')} ·{' '}
                  {model.summary}
                </p>
              </button>
            );
          })}
        </div>

        {draft.needsKey ? (
          <Field
            label={t('apiKey', {
              provider: draft.selectedModel?.displayName ?? t('provider')
            })}
            htmlFor='agent-key'
            required
            error={draft.errors.apiKey}
            hint={t('apiKeyHint')}
            className='max-w-xl'
          >
            <div className='flex gap-2'>
              <Input
                id='agent-key'
                type='password'
                value={draft.apiKey}
                onChange={(e) => draft.setApiKey(e.target.value)}
                placeholder={draft.keyAlreadySaved ? t('keySaved') : 'sk-…'}
                aria-invalid={Boolean(draft.errors.apiKey)}
                className={controlClass}
              />
              <Button
                type='button'
                variant={draft.keyVerified ? 'secondary' : 'outline'}
                onClick={() => void draft.verifyKey()}
                disabled={draft.verifying || !draft.apiKey}
                className='h-10 shrink-0 rounded-lg'
              >
                {draft.verifying ? (
                  <Loader2 className='size-4 animate-spin' />
                ) : draft.keyVerified ? (
                  <>
                    <Check className='size-4' />
                    {tCommon('verified')}
                  </>
                ) : (
                  tCommon('verify')
                )}
              </Button>
            </div>
          </Field>
        ) : null}
      </Section>

      {booking ? (
        <Section title={t('meetings')} hint={t('meetingsHint')}>
          <Field
            label={t('calendar')}
            error={draft.errors.calendarId}
            hint={t('calendarHint')}
            className='max-w-md'
          >
            <Select
              value={draft.calendarId || GLOBAL_CALENDAR_VALUE}
              onValueChange={(value) =>
                draft.setCalendarId(
                  value === GLOBAL_CALENDAR_VALUE ? '' : value
                )
              }
            >
              <SelectTrigger
                className={selectTriggerClass}
                aria-invalid={Boolean(draft.errors.calendarId)}
              >
                <SelectValue placeholder={t('chooseCalendar')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={GLOBAL_CALENDAR_VALUE}>
                  {t('globalCalendar')}
                </SelectItem>
                {draft.calendars
                  .filter((calendar) => !calendar.isDefault)
                  .map((calendar) => (
                    <SelectItem key={calendar.id} value={calendar.id}>
                      {calendar.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>

          {/*
            The calendar the agent will actually use. Its windows and time zone
            are managed on the calendar itself and shared with every other agent
            pointed at it — which is why they are not editable here.
          */}
          {draft.effectiveCalendar ? (
            <Alert className='rounded-lg'>
              <CalendarDays className='size-4' />
              <AlertDescription className='flex flex-wrap items-center gap-x-2 gap-y-1'>
                <span>
                  {t('effectiveCalendar', {
                    name: draft.effectiveCalendar.name,
                    timezone: draft.effectiveCalendar.timezone
                  })}
                </span>
                {/*
                  The hours live on the calendar, which is a settings pane now —
                  opened here on that exact calendar so the agent's draft is not
                  lost to a navigation.
                */}
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='rounded-lg'
                  onClick={() =>
                    openSettings('calendars', draft.effectiveCalendar!.id)
                  }
                >
                  {t('manageAvailability')}
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}

          <div className='grid gap-4 sm:grid-cols-3'>
            <Field
              label={t('duration')}
              htmlFor='meeting-duration'
              error={draft.errors.meetingDurationMinutes}
              hint={t('durationHint')}
            >
              <Input
                id='meeting-duration'
                type='number'
                min={5}
                max={240}
                value={draft.duration}
                onChange={(e) => draft.setDuration(Number(e.target.value))}
                aria-invalid={Boolean(draft.errors.meetingDurationMinutes)}
                className={controlClass}
              />
            </Field>

            <Field
              label={t('timezone')}
              htmlFor='meeting-timezone'
              error={draft.errors.timezone}
              hint={t('timezoneHint')}
            >
              <Input
                id='meeting-timezone'
                value={draft.timezone}
                onChange={(e) => draft.setTimezone(e.target.value)}
                placeholder='America/New_York'
                aria-invalid={Boolean(draft.errors.timezone)}
                className={controlClass}
              />
            </Field>

            <Field
              label={t('meetingTitle')}
              htmlFor='meeting-title'
              error={draft.errors.meetingTitle}
              hint={t('meetingTitleHint')}
            >
              <Input
                id='meeting-title'
                value={draft.meetingTitle}
                onChange={(e) => draft.setMeetingTitle(e.target.value)}
                placeholder='Product demo'
                maxLength={120}
                aria-invalid={Boolean(draft.errors.meetingTitle)}
                className={controlClass}
              />
            </Field>
          </div>
        </Section>
      ) : null}
    </div>
  );
}
