'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Input } from '@ringee/frontend-shared/components/ui/input';
import { Textarea } from '@ringee/frontend-shared/components/ui/textarea';
import {
  Alert,
  AlertDescription
} from '@ringee/frontend-shared/components/ui/alert';
import type { AgentDraft } from '../../hooks/use-agent-draft';
import type {
  LeadQualificationConfig,
  QualificationQuestion
} from '../../types';
import { QualificationQuestionEditor, SELECT_CLASS } from './question-editor';
import { QualificationSimulation } from './qualification-simulation';

export function QualificationBuilder({ draft }: { draft: AgentDraft }) {
  const t = useTranslations('aiVoiceAgents.qualification');
  const [section, setSection] = useState('business');
  const c = draft.qualificationConfig;
  if (!c)
    return (
      <Alert>
        <AlertDescription>
          {draft.qualificationLoadError ?? t('loading')}
          {draft.qualificationLoadError ? (
            <Button variant='outline' onClick={draft.retryQualification}>
              {t('refresh')}
            </Button>
          ) : null}
        </AlertDescription>
      </Alert>
    );
  const update = (patch: Partial<LeadQualificationConfig>) =>
    draft.setQualificationConfig((current) =>
      current ? { ...current, ...patch } : current
    );
  const questions = c.questions;
  const replaceQuestions = (
    next: QualificationQuestion[],
    templateId = c.templateId
  ) => {
    const enabledIds = new Set(next.filter((q) => q.enabled).map((q) => q.id));
    const schedulingChanged = c.scheduling.requiredQuestionIds.some(
      (id) => !enabledIds.has(id)
    );
    const dependenciesChanged =
      schedulingChanged ||
      c.classifications.some((v) =>
        v.requiredQuestionIds.some((id) => !enabledIds.has(id))
      );
    if (dependenciesChanged && !window.confirm(t('requiredQuestionsChanged')))
      return;
    update({
      templateId,
      questions: next,
      classifications: c.classifications.map((v) => ({
        ...v,
        requiredQuestionIds: v.requiredQuestionIds.filter((id) =>
          enabledIds.has(id)
        )
      })),
      scheduling: {
        ...c.scheduling,
        enabled: schedulingChanged ? false : c.scheduling.enabled,
        requiredQuestionIds: c.scheduling.requiredQuestionIds.filter((id) =>
          enabledIds.has(id)
        )
      }
    });
  };
  const questionSelection = (
    value: string[],
    onChange: (ids: string[]) => void
  ) => (
    <select
      multiple
      className={`${SELECT_CLASS} h-28`}
      value={value}
      onChange={(e) =>
        onChange(Array.from(e.target.selectedOptions, (o) => o.value))
      }
    >
      {questions
        .filter((q) => q.enabled)
        .map((q) => (
          <option key={q.id} value={q.id}>
            {q.text}
          </option>
        ))}
    </select>
  );
  return (
    <div className='space-y-6'>
      <div>
        <h2 className='text-lg font-semibold'>{t('title')}</h2>
        <p className='text-muted-foreground mt-1 text-sm'>{t('intro')}</p>
      </div>
      {draft.qualificationLoadError ? (
        <Alert>
          <AlertDescription>
            {draft.qualificationLoadError}
            <Button variant='outline' onClick={draft.retryQualification}>
              {t('refresh')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      <nav aria-label={t('title')} className='flex flex-wrap gap-2'>
        {['business', 'questions', 'scoring', 'actions', 'testing'].map((s) => (
          <Button
            key={s}
            variant={section === s ? 'default' : 'outline'}
            aria-pressed={section === s}
            onClick={() => setSection(s)}
          >
            {t(`sections.${s}`)}
          </Button>
        ))}
      </nav>
      {section === 'business' ? (
        <div className='space-y-4'>
          {(
            [
              'productsServices',
              'idealCustomerProfile',
              'targetIndustries',
              'tone'
            ] as const
          ).map((key) => (
            <label key={key} className='block space-y-1 text-sm'>
              <span>{t(`business.${key}`)}</span>
              <Textarea
                value={c.business[key]}
                maxLength={
                  key === 'tone'
                    ? 300
                    : key === 'targetIndustries'
                      ? 2000
                      : 4000
                }
                onChange={(e) =>
                  update({ business: { ...c.business, [key]: e.target.value } })
                }
              />
            </label>
          ))}
          <h3 className='pt-4 font-medium'>{t('conversation')}</h3>
          {(
            [
              'greeting',
              'reason',
              'objectives',
              'additionalInstructions',
              'closing',
              'objectionHandling'
            ] as const
          ).map((key) => (
            <label key={key} className='block space-y-1 text-sm'>
              <span>{t(`conversationFields.${key}`)}</span>
              <Textarea
                value={c.conversation[key]}
                maxLength={
                  key === 'greeting'
                    ? 3000
                    : ['reason', 'closing'].includes(key)
                      ? 2000
                      : 4000
                }
                placeholder={
                  key === 'greeting' ? t('greetingDefault') : undefined
                }
                onChange={(e) =>
                  update({
                    conversation: { ...c.conversation, [key]: e.target.value }
                  })
                }
              />
            </label>
          ))}
          <label className='block max-w-xs space-y-1 text-sm'>
            <span>{t('maxDuration')}</span>
            <Input
              type='number'
              min={60}
              max={3600}
              value={c.conversation.maxCallSeconds}
              onChange={(e) =>
                update({
                  conversation: {
                    ...c.conversation,
                    maxCallSeconds: Number(e.target.value)
                  }
                })
              }
            />
          </label>
        </div>
      ) : null}
      {section === 'questions' ? (
        <div className='space-y-4'>
          <label className='block space-y-1 text-sm'>
            <span>{t('template')}</span>
            <select
              className={SELECT_CLASS}
              value={c.templateId}
              onChange={(e) => {
                const template = draft.qualificationTemplates.find(
                  (v) => v.id === e.target.value
                );
                if (template) {
                  replaceQuestions(
                    structuredClone(template.config.questions),
                    template.id
                  );
                }
              }}
            >
              <option value={c.templateId} hidden>
                {draft.qualificationTemplates.find((v) => v.id === c.templateId)
                  ?.name ?? c.templateId}
              </option>
              {draft.qualificationTemplates.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <p className='text-muted-foreground text-sm'>{t('templateHint')}</p>
          {questions.map((q, i) => (
            <QualificationQuestionEditor
              key={q.id}
              question={q}
              index={i}
              total={questions.length}
              fields={draft.qualificationOptions.fields}
              onChange={(next) =>
                replaceQuestions(questions.map((v, n) => (n === i ? next : v)))
              }
              onRemove={() =>
                replaceQuestions(questions.filter((v) => v.id !== q.id))
              }
              onMove={(offset) => {
                const reordered = [...questions];
                [reordered[i], reordered[i + offset]] = [
                  reordered[i + offset]!,
                  reordered[i]!
                ];
                update({ questions: reordered });
              }}
            />
          ))}
          <Button
            variant='outline'
            disabled={questions.length >= 40}
            onClick={() => {
              let fieldNumber = questions.length + 1;
              while (
                questions.some((q) => q.fieldName === `question_${fieldNumber}`)
              )
                fieldNumber++;
              const q: QualificationQuestion = {
                id: crypto.randomUUID(),
                fieldName: `question_${fieldNumber}`,
                text: '',
                description: '',
                answerType: 'short_text',
                options: [],
                enabled: true,
                required: false,
                weight: 0,
                followUpInstructions: '',
                rules: []
              };
              update({ questions: [...questions, q], templateId: 'custom' });
            }}
          >
            <Plus className='size-4' />
            {t('addQuestion')}
          </Button>
        </div>
      ) : null}
      {section === 'scoring' ? (
        <div className='space-y-4'>
          <p className='text-muted-foreground text-sm'>{t('scoringHint')}</p>
          {c.classifications.map((classification, i) => (
            <div
              key={classification.id}
              className='space-y-3 rounded-lg border p-4'
            >
              <div className='grid items-end gap-3 sm:grid-cols-4'>
                {(['name', 'minScore', 'maxScore', 'color'] as const).map(
                  (key) => (
                    <label key={key} className='space-y-1 text-sm'>
                      <span>{t(key)}</span>
                      <Input
                        type={
                          key === 'name'
                            ? 'text'
                            : key === 'color'
                              ? 'color'
                              : 'number'
                        }
                        min={0}
                        max={100}
                        value={classification[key]}
                        onChange={(e) =>
                          update({
                            classifications: c.classifications.map((v, n) =>
                              n === i
                                ? {
                                    ...v,
                                    [key]: ['minScore', 'maxScore'].includes(
                                      key
                                    )
                                      ? Number(e.target.value)
                                      : e.target.value
                                  }
                                : v
                            )
                          })
                        }
                      />
                    </label>
                  )
                )}
              </div>
              <label className='flex min-h-11 items-center gap-2 text-sm'>
                <input
                  type='checkbox'
                  checked={classification.qualified}
                  onChange={(e) =>
                    update({
                      classifications: c.classifications.map((v, n) =>
                        n === i ? { ...v, qualified: e.target.checked } : v
                      )
                    })
                  }
                />
                {t('countsAsQualified')}
              </label>
              <Button
                variant='ghost'
                disabled={c.classifications.length <= 1}
                onClick={() => {
                  const sorted = [...c.classifications].sort(
                    (a, b) => a.minScore - b.minScore
                  );
                  const position = sorted.findIndex(
                    (v) => v.id === classification.id
                  );
                  const neighbor = sorted[position - 1] ?? sorted[position + 1];
                  update({
                    classifications: c.classifications
                      .filter((v) => v.id !== classification.id)
                      .map((v) =>
                        v.id === neighbor?.id
                          ? {
                              ...v,
                              minScore: Math.min(
                                v.minScore,
                                classification.minScore
                              ),
                              maxScore: Math.max(
                                v.maxScore,
                                classification.maxScore
                              )
                            }
                          : v
                      ),
                    actions: c.actions.filter(
                      (a) => a.classificationId !== classification.id
                    )
                  });
                }}
              >
                <Trash2 className='size-4' />
                {t('deleteClassification')}
              </Button>
              <label className='block space-y-1 text-sm'>
                <span>{t('requiredAnswers')}</span>
                {questionSelection(classification.requiredQuestionIds, (ids) =>
                  update({
                    classifications: c.classifications.map((v, n) =>
                      n === i ? { ...v, requiredQuestionIds: ids } : v
                    )
                  })
                )}
              </label>
            </div>
          ))}
          <Button
            variant='outline'
            disabled={c.classifications.length >= 12}
            onClick={() => {
              const original = [...c.classifications]
                .filter((v) => v.maxScore > v.minScore)
                .sort((a, b) => b.maxScore - a.maxScore)[0];
              if (!original) return;
              const split = Math.floor(
                (original.minScore + original.maxScore) / 2
              );
              update({
                classifications: [
                  ...c.classifications.map((v) =>
                    v.id === original.id ? { ...v, maxScore: split } : v
                  ),
                  {
                    ...original,
                    id: crypto.randomUUID(),
                    name: t('newClassification'),
                    minScore: split + 1,
                    requiredQuestionIds: []
                  }
                ]
              });
            }}
          >
            <Plus className='size-4' />
            {t('addClassification')}
          </Button>
          <div className='grid gap-4 sm:grid-cols-3'>
            <label className='space-y-1 text-sm'>
              <span>{t('minimumCoverage')}</span>
              <Input
                type='number'
                min={1}
                max={100}
                value={c.minimumAnsweredPercent}
                onChange={(e) =>
                  update({ minimumAnsweredPercent: Number(e.target.value) })
                }
              />
            </label>
            <label className='space-y-1 text-sm'>
              <span>{t('incompleteLabel')}</span>
              <Input
                value={c.incompleteLabel}
                onChange={(e) => update({ incompleteLabel: e.target.value })}
              />
            </label>
            <label className='space-y-1 text-sm'>
              <span>{t('disqualifiedLabel')}</span>
              <Input
                value={c.disqualifiedLabel}
                onChange={(e) => update({ disqualifiedLabel: e.target.value })}
              />
            </label>
          </div>
        </div>
      ) : null}
      {section === 'actions' ? (
        <div className='space-y-5'>
          <p className='text-muted-foreground text-sm'>{t('actionsHint')}</p>
          <label className='flex min-h-11 items-center gap-2 text-sm'>
            <input
              type='checkbox'
              checked={c.scheduling.enabled}
              onChange={(e) =>
                update({
                  scheduling: { ...c.scheduling, enabled: e.target.checked }
                })
              }
            />
            {t('allowMeetings')}
          </label>
          {c.scheduling.enabled ? (
            <div className='space-y-4 rounded-lg border p-4'>
              <p className='text-muted-foreground text-sm'>
                {t('calendarHint')}
              </p>
              <div className='grid gap-4 sm:grid-cols-2'>
                <label className='space-y-1 text-sm'>
                  <span>{t('minimumMeetingScore')}</span>
                  <Input
                    type='number'
                    min={0}
                    max={100}
                    value={c.scheduling.minimumScore}
                    onChange={(e) =>
                      update({
                        scheduling: {
                          ...c.scheduling,
                          minimumScore: Number(e.target.value)
                        }
                      })
                    }
                  />
                </label>
                <label className='space-y-1 text-sm'>
                  <span>{t('minimumNotice')}</span>
                  <Input
                    type='number'
                    min={0}
                    value={c.scheduling.minimumNoticeMinutes}
                    onChange={(e) =>
                      update({
                        scheduling: {
                          ...c.scheduling,
                          minimumNoticeMinutes: Number(e.target.value)
                        }
                      })
                    }
                  />
                </label>
              </div>
              <label className='block space-y-1 text-sm'>
                <span>{t('requiredAnswers')}</span>
                {questionSelection(c.scheduling.requiredQuestionIds, (ids) =>
                  update({
                    scheduling: { ...c.scheduling, requiredQuestionIds: ids }
                  })
                )}
              </label>
              <label className='block space-y-1 text-sm'>
                <span>{t('meetingMembers')}</span>
                <select
                  multiple
                  className={`${SELECT_CLASS} h-28`}
                  value={c.scheduling.memberIds}
                  onChange={(e) =>
                    update({
                      scheduling: {
                        ...c.scheduling,
                        memberIds: Array.from(
                          e.target.selectedOptions,
                          (o) => o.value
                        )
                      }
                    })
                  }
                >
                  {draft.qualificationOptions.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}
          {c.actions.map((action, i) => {
            const targets =
              action.type === 'add_tag'
                ? draft.qualificationOptions.tags
                : action.type === 'add_to_list'
                  ? draft.qualificationOptions.lists
                  : action.type === 'add_to_campaign'
                    ? draft.qualificationOptions.campaigns
                    : null;
            const patch = (v: Partial<typeof action>) =>
              update({
                actions: c.actions.map((a, n) => (n === i ? { ...a, ...v } : a))
              });
            return (
              <div
                key={action.id}
                className='grid items-end gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_1fr_1fr_auto]'
              >
                <label className='space-y-1 text-sm'>
                  <span>{t('classification')}</span>
                  <select
                    className={SELECT_CLASS}
                    aria-label={t('classification')}
                    value={action.classificationId}
                    onChange={(e) =>
                      patch({ classificationId: e.target.value })
                    }
                  >
                    {c.classifications.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                    <option value='disqualified'>{c.disqualifiedLabel}</option>
                  </select>
                </label>
                <label className='space-y-1 text-sm'>
                  <span>{t('action')}</span>
                  <select
                    className={SELECT_CLASS}
                    aria-label={t('action')}
                    value={action.type}
                    onChange={(e) =>
                      patch({
                        type: e.target.value as typeof action.type,
                        contactStatus: 'qualified',
                        delayMinutes: 1440,
                        targetId: undefined
                      })
                    }
                  >
                    {[
                      'add_tag',
                      'add_to_list',
                      'add_to_campaign',
                      'notify_sales',
                      'webhook',
                      'do_not_contact',
                      'update_contact_status',
                      'schedule_follow_up'
                    ].map((type) => (
                      <option key={type} value={type}>
                        {t(`actionTypes.${type}`)}
                      </option>
                    ))}
                  </select>
                </label>
                {action.type === 'update_contact_status' ? (
                  <label className='space-y-1 text-sm'>
                    <span>{t('contactStatus')}</span>
                    <Input
                      value={action.contactStatus ?? ''}
                      maxLength={60}
                      onChange={(e) => patch({ contactStatus: e.target.value })}
                    />
                  </label>
                ) : action.type === 'schedule_follow_up' ? (
                  <label className='space-y-1 text-sm'>
                    <span>{t('followUpDelay')}</span>
                    <Input
                      type='number'
                      min={1}
                      max={525600}
                      value={action.delayMinutes ?? 1440}
                      onChange={(e) =>
                        patch({ delayMinutes: Number(e.target.value) })
                      }
                    />
                  </label>
                ) : null}
                {targets ? (
                  <label className='space-y-1 text-sm'>
                    <span>{t('destination')}</span>
                    <select
                      className={SELECT_CLASS}
                      value={action.targetId ?? ''}
                      onChange={(e) => patch({ targetId: e.target.value })}
                    >
                      <option value=''>{t('choose')}</option>
                      {targets.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <span className='text-muted-foreground text-sm'>
                    {action.type === 'webhook'
                      ? t('webhookHint')
                      : t('notificationHint')}
                  </span>
                )}
                <Button
                  variant='ghost'
                  size='icon'
                  aria-label={t('deleteAction')}
                  onClick={() =>
                    update({ actions: c.actions.filter((_, n) => n !== i) })
                  }
                >
                  <Trash2 className='size-4' />
                </Button>
              </div>
            );
          })}
          <Button
            variant='outline'
            disabled={c.actions.length >= 40}
            onClick={() =>
              update({
                actions: [
                  ...c.actions,
                  {
                    id: crypto.randomUUID(),
                    classificationId: c.classifications[0]!.id,
                    type: 'notify_sales'
                  }
                ]
              })
            }
          >
            <Plus className='size-4' />
            {t('addAction')}
          </Button>
        </div>
      ) : null}
      {section === 'scoring' || section === 'testing' ? (
        <div>
          <QualificationSimulation config={c} />
        </div>
      ) : null}
    </div>
  );
}
