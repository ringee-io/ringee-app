'use client';

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Input } from '@ringee/frontend-shared/components/ui/input';
import { Textarea } from '@ringee/frontend-shared/components/ui/textarea';
import type {
  QualificationOptions,
  QualificationQuestion,
  QualificationRule
} from '../../types';

export const SELECT_CLASS =
  'border-input bg-background focus-visible:ring-ring h-10 w-full rounded-md border px-3 text-sm focus-visible:ring-2';
export function QualificationQuestionEditor({
  question: q,
  index,
  total,
  fields,
  onChange,
  onMove,
  onRemove
}: {
  question: QualificationQuestion;
  index: number;
  total: number;
  fields: QualificationOptions['fields'];
  onChange: (q: QualificationQuestion) => void;
  onMove: (offset: number) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('aiVoiceAgents.qualification');
  const update = (patch: Partial<QualificationQuestion>) =>
    onChange({ ...q, ...patch });
  const updateRule = (i: number, patch: Partial<QualificationRule>) =>
    update({
      rules: q.rules.map((r, n) => (n === i ? { ...r, ...patch } : r))
    });
  const types = [
    'short_text',
    'long_text',
    'number',
    'currency',
    'yes_no',
    'single_selection',
    'multiple_selection',
    'date',
    'email'
  ] as const;
  const operators = [
    'equals',
    'not_equals',
    'greater_than',
    'less_than',
    'between',
    'contains',
    'is_one_of',
    'is_answered',
    'semantic'
  ] as const;
  return (
    <article className='space-y-4 rounded-lg border p-4'>
      <div className='flex items-center gap-2'>
        <span className='text-muted-foreground mr-auto text-sm'>
          {t('questionNumber', { number: index + 1 })}
        </span>
        <Button
          size='icon'
          variant='ghost'
          aria-label={t('moveUp')}
          disabled={!index}
          onClick={() => onMove(-1)}
        >
          <ArrowUp className='size-4' />
        </Button>
        <Button
          size='icon'
          variant='ghost'
          aria-label={t('moveDown')}
          disabled={index === total - 1}
          onClick={() => onMove(1)}
        >
          <ArrowDown className='size-4' />
        </Button>
        <Button
          size='icon'
          variant='ghost'
          aria-label={t('deleteQuestion')}
          onClick={onRemove}
        >
          <Trash2 className='size-4' />
        </Button>
      </div>
      <label className='block space-y-1 text-sm'>
        <span>{t('questionText')}</span>
        <Textarea
          value={q.text}
          maxLength={1000}
          onChange={(e) => update({ text: e.target.value })}
        />
      </label>
      <div className='grid gap-4 sm:grid-cols-2'>
        <label className='space-y-1 text-sm'>
          <span>{t('fieldName')}</span>
          <Input
            value={q.fieldName}
            maxLength={80}
            onChange={(e) => update({ fieldName: e.target.value })}
          />
        </label>
        <label className='space-y-1 text-sm'>
          <span>{t('answerType')}</span>
          <select
            className={SELECT_CLASS}
            value={q.answerType}
            onChange={(e) =>
              update({
                answerType: e.target
                  .value as QualificationQuestion['answerType']
              })
            }
          >
            {types.map((type) => (
              <option key={type} value={type}>
                {t(`types.${type}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className='block space-y-1 text-sm'>
        <span>{t('description')}</span>
        <Input
          value={q.description}
          maxLength={1000}
          onChange={(e) => update({ description: e.target.value })}
        />
      </label>
      {['single_selection', 'multiple_selection'].includes(q.answerType) ? (
        <label className='block space-y-1 text-sm'>
          <span>{t('options')}</span>
          <Input
            key={JSON.stringify(q.options)}
            defaultValue={q.options.join(', ')}
            onBlur={(e) =>
              update({
                options: e.target.value.split(',').map((v) => v.trim())
              })
            }
          />
        </label>
      ) : null}
      <div className='flex flex-wrap gap-6 text-sm'>
        <label className='flex min-h-11 items-center gap-2'>
          <input
            type='checkbox'
            checked={q.enabled}
            onChange={(e) => update({ enabled: e.target.checked })}
          />
          {t('enabled')}
        </label>
        <label className='flex min-h-11 items-center gap-2'>
          <input
            type='checkbox'
            checked={q.required}
            onChange={(e) => update({ required: e.target.checked })}
          />
          {t('required')}
        </label>
        <label className='flex items-center gap-2'>
          {t('weight')}
          <Input
            className='w-24'
            type='number'
            min={0}
            max={1000}
            value={q.weight}
            onChange={(e) => update({ weight: Number(e.target.value) })}
          />
        </label>
      </div>
      <label className='block space-y-1 text-sm'>
        <span>{t('followUp')}</span>
        <Textarea
          value={q.followUpInstructions}
          maxLength={2000}
          onChange={(e) => update({ followUpInstructions: e.target.value })}
        />
      </label>
      <label className='block space-y-1 text-sm'>
        <span>{t('contactMapping')}</span>
        <select
          className={SELECT_CLASS}
          value={q.contactFieldId ?? ''}
          onChange={(e) =>
            update({ contactFieldId: e.target.value || undefined })
          }
        >
          <option value=''>{t('noMapping')}</option>
          {fields.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name} ({f.type})
            </option>
          ))}
        </select>
      </label>
      <div className='space-y-3 border-t pt-4'>
        <h4 className='text-sm font-medium'>{t('criteria')}</h4>
        {q.rules.map((rule, i) => (
          <div
            key={rule.id}
            className='bg-muted/30 space-y-3 rounded-lg border p-3'
          >
            <div className='grid items-end gap-3 sm:grid-cols-[1fr_1fr_6rem_auto]'>
              <label className='space-y-1 text-sm'>
                <span>{t('condition')}</span>
                <select
                  className={SELECT_CLASS}
                  value={rule.operator}
                  onChange={(e) => {
                    const operator = e.target
                      .value as QualificationRule['operator'];
                    updateRule(i, {
                      operator,
                      value:
                        operator === 'between'
                          ? [0, 100]
                          : operator === 'is_one_of'
                            ? []
                            : operator === 'is_answered' ||
                                operator === 'semantic'
                              ? undefined
                              : q.answerType === 'yes_no'
                                ? true
                                : ['number', 'currency'].includes(q.answerType)
                                  ? 0
                                  : ''
                    });
                  }}
                >
                  {operators
                    .filter((op) => {
                      if (q.answerType === 'yes_no')
                        return [
                          'equals',
                          'not_equals',
                          'is_answered',
                          'semantic'
                        ].includes(op);
                      if (['greater_than', 'less_than', 'between'].includes(op))
                        return ['number', 'currency', 'date'].includes(
                          q.answerType
                        );
                      if (op === 'contains')
                        return !['number', 'currency', 'date'].includes(
                          q.answerType
                        );
                      return true;
                    })
                    .map((op) => (
                      <option key={op} value={op}>
                        {t(`operators.${op}`)}
                      </option>
                    ))}
                </select>
              </label>
              {!['is_answered', 'semantic'].includes(rule.operator) ? (
                <label className='space-y-1 text-sm'>
                  <span>{t('value')}</span>
                  {q.answerType === 'yes_no' &&
                  !['between', 'is_one_of'].includes(rule.operator) ? (
                    <select
                      className={SELECT_CLASS}
                      value={String(rule.value)}
                      onChange={(e) =>
                        updateRule(i, { value: e.target.value === 'true' })
                      }
                    >
                      <option value='true'>{t('yes')}</option>
                      <option value='false'>{t('no')}</option>
                    </select>
                  ) : (
                    <Input
                      key={`${q.answerType}:${rule.operator}:${JSON.stringify(rule.value)}`}
                      defaultValue={
                        Array.isArray(rule.value)
                          ? rule.value.join(', ')
                          : String(rule.value ?? '')
                      }
                      onBlur={(e) =>
                        updateRule(i, {
                          value:
                            rule.operator === 'between'
                              ? q.answerType === 'date'
                                ? e.target.value.split(',').map((v) => v.trim())
                                : e.target.value.split(',').map(Number)
                              : rule.operator === 'is_one_of'
                                ? ['number', 'currency'].includes(q.answerType)
                                  ? e.target.value.split(',').map(Number)
                                  : e.target.value
                                      .split(',')
                                      .map((v) => v.trim())
                                : ['number', 'currency'].includes(q.answerType)
                                  ? Number(e.target.value)
                                  : e.target.value
                        })
                      }
                    />
                  )}
                </label>
              ) : (
                <span />
              )}
              <label className='space-y-1 text-sm'>
                <span>{t('points')}</span>
                <Input
                  type='number'
                  min={0}
                  max={q.weight}
                  value={rule.points}
                  onChange={(e) =>
                    updateRule(i, { points: Number(e.target.value) })
                  }
                />
              </label>
              <Button
                size='icon'
                variant='ghost'
                aria-label={t('deleteRule')}
                onClick={() =>
                  update({ rules: q.rules.filter((_, n) => n !== i) })
                }
              >
                <Trash2 className='size-4' />
              </Button>
            </div>
            {rule.operator === 'semantic' ? (
              <label className='block space-y-1 text-sm'>
                <span>{t('semanticDescription')}</span>
                <Textarea
                  maxLength={1000}
                  value={rule.description}
                  onChange={(e) =>
                    updateRule(i, { description: e.target.value })
                  }
                />
              </label>
            ) : null}
            <div className='flex flex-wrap gap-6 text-sm'>
              <label className='flex min-h-11 items-center gap-2'>
                <input
                  type='checkbox'
                  checked={rule.mandatory}
                  onChange={(e) =>
                    updateRule(i, {
                      mandatory: e.target.checked,
                      disqualify: false
                    })
                  }
                />
                {t('mandatory')}
              </label>
              <label className='flex min-h-11 items-center gap-2'>
                <input
                  type='checkbox'
                  checked={rule.disqualify}
                  onChange={(e) =>
                    updateRule(i, {
                      disqualify: e.target.checked,
                      mandatory: false
                    })
                  }
                />
                {t('disqualify')}
              </label>
            </div>
          </div>
        ))}
        <Button
          variant='outline'
          disabled={q.rules.length >= 12}
          onClick={() =>
            update({
              rules: [
                ...q.rules,
                {
                  id: crypto.randomUUID(),
                  operator: 'is_answered',
                  points: q.weight,
                  mandatory: false,
                  disqualify: false,
                  description: ''
                }
              ]
            })
          }
        >
          <Plus className='size-4' />
          {t('addRule')}
        </Button>
      </div>
    </article>
  );
}
