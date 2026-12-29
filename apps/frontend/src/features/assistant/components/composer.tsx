'use client';

import {
  useLayoutEffect,
  type ComponentProps,
  type KeyboardEvent,
  type RefObject
} from 'react';
import { useTranslations } from 'next-intl';
import { ArrowUp, X } from 'lucide-react';
import { RingeeMark } from '@ringee/frontend-shared/components/ringee-mark';
import { Kbd } from '@ringee/frontend-shared/components/ui/kbd';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { initialsOf } from '../lib/format';
import type { About } from '../types';
import { useWords } from '../hooks/use-words';
import { FOCUS, TOUCH_AROUND } from './ui';

/** The server takes this much; a longer one is cut as it is written. */
const MAX_LENGTH = 4000;
/** Six lines: past that the field scrolls inside. */
const MAX_HEIGHT = 132;

/** Whether its shortcuts use the command key. */
export const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

/** The keys that open and close it, as this keyboard writes them. */
export function Shortcut({ className }: { className?: string }) {
  return <Kbd className={className}>{isMac() ? '⌘J' : 'Ctrl J'}</Kbd>;
}

function AboutChip({
  about,
  onRemove
}: {
  about: About;
  onRemove: () => void;
}) {
  const t = useTranslations('assistant.composer');
  const { named } = useWords();
  const name = named(about.name);
  return (
    <div className='ml-[8px] flex h-[28px] w-fit max-w-[calc(100%-16px)] items-center gap-[7px] rounded-md border pr-[3px] pl-[4px] text-[12px] max-lg:h-[36px] max-lg:pr-0 max-lg:pl-[7px] max-lg:text-[13px]'>
      <span
        aria-hidden
        className='bg-accent text-foreground grid size-[20px] shrink-0 place-items-center rounded-[5px] text-[10px] font-semibold tracking-[-0.02em]'
      >
        {initialsOf(name)}
      </span>
      <span className='text-muted-foreground min-w-0 truncate'>
        <b className='text-foreground font-medium'>{name}</b>
        {about.onPage ? ` · ${t('onPage')}` : null}
      </span>
      <button
        type='button'
        aria-label={t('removeContact')}
        title={t('removeContact')}
        onClick={onRemove}
        className={cn(
          'text-muted-foreground hover:bg-accent dark:hover:bg-accent/60 hover:text-foreground grid size-[22px] shrink-0 cursor-pointer place-items-center rounded-[5px] max-lg:h-[34px] max-lg:w-[36px]',
          TOUCH_AROUND,
          FOCUS
        )}
      >
        <X aria-hidden className='size-[12px] max-lg:size-[15px]' />
      </button>
    </div>
  );
}

/**
 * The field, always in the same place: the panel grows over it. While an
 * answer is being worked on its button stops it, and turns back into "send" as
 * soon as there is something written: what is sent takes over.
 */
export function Composer({
  field,
  open,
  value,
  about,
  replying,
  working,
  stopping,
  onChange,
  onSend,
  onStop,
  onOpen,
  onRemoveAbout
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  open: boolean;
  value: string;
  about: About | null;
  /** There is a conversation to go on with. */
  replying: boolean;
  working: boolean;
  stopping: boolean;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  onOpen: () => void;
  onRemoveAbout: () => void;
}) {
  const t = useTranslations('assistant.composer');
  const written = value.trim().length > 0;
  const stops = working && !written;

  // It grows with what is written, and is one line at rest.
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = '';
    if (open && value)
      element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT)}px`;
  }, [field, open, value]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter is also how a word is chosen while writing Japanese or Chinese.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!open) onOpen();
      if (written) onSend();
    } else if (event.key === 'ArrowUp' && !open) {
      event.preventDefault();
      onOpen();
    }
  };

  const button: ComponentProps<'button'> = stops
    ? {
        'aria-label': t(stopping ? 'stopping' : 'stop'),
        disabled: stopping,
        onClick: onStop,
        className:
          'bg-foreground text-background hover:bg-foreground/85 disabled:opacity-60'
      }
    : {
        'aria-label': t('send'),
        disabled: !written,
        onClick: onSend,
        className:
          'bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-accent dark:disabled:bg-accent/60 disabled:text-muted-foreground'
      };

  return (
    <form
      className='grid cursor-text gap-[8px] p-[8px]'
      onSubmit={(event) => event.preventDefault()}
      onClick={(event) => {
        if ((event.target as Element).closest('button')) return;
        onOpen();
        field.current?.focus();
      }}
    >
      {open && about ? (
        <AboutChip about={about} onRemove={onRemoveAbout} />
      ) : null}
      <div className='flex items-end gap-[9px] pl-[8px]'>
        {open ? null : (
          <RingeeMark className='text-muted-foreground mb-[7px] h-[22px] w-[19px] shrink-0 max-lg:mb-[11px]' />
        )}
        <textarea
          ref={field}
          rows={1}
          value={value}
          maxLength={MAX_LENGTH}
          enterKeyHint='send'
          autoComplete='off'
          aria-label={t('label')}
          aria-expanded={open}
          placeholder={t(replying ? 'reply' : 'ask')}
          onChange={(event) => {
            onChange(event.target.value);
            onOpen();
          }}
          onKeyDown={onKeyDown}
          className={cn(
            'placeholder:text-muted-foreground h-[36px] min-w-0 flex-1 resize-none border-0 bg-transparent py-[7px] text-[14px] leading-[22px] outline-none max-lg:h-[44px] max-lg:py-[11px] max-lg:text-[16px]',
            open ? 'overflow-y-auto' : 'overflow-hidden'
          )}
        />
        {open ? null : <Shortcut className='mb-[8px] shrink-0 max-lg:hidden' />}
        <button
          type='button'
          {...button}
          className={cn(
            'grid size-[36px] shrink-0 cursor-pointer place-items-center rounded-lg transition-colors disabled:cursor-default motion-reduce:transition-none max-lg:size-[44px]',
            FOCUS,
            button.className
          )}
        >
          {stops ? (
            <span
              aria-hidden
              className='size-[10px] rounded-[2px] bg-current'
            />
          ) : (
            <ArrowUp aria-hidden className='size-[16px] max-lg:size-[18px]' />
          )}
        </button>
      </div>
    </form>
  );
}
