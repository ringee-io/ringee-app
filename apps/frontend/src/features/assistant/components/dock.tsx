'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { ChevronDown, Clock, SquarePen } from 'lucide-react';
import { RingeeMark } from '@ringee/frontend-shared/components/ringee-mark';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { useCreditStore } from '@/features/credit/store/credit.store';
import { TOOLBAR_SLOT, pageHintOf } from '../lib/page';
import { runningTurn, waitingActions } from '../lib/thread';
import type { Access } from '../types';
import { useAbout } from '../hooks/use-about';
import { useConversation } from '../hooks/use-conversation';
import { useFollow } from '../hooks/use-follow';
import { useNews } from '../hooks/use-news';
import { usePlace } from '../hooks/use-place';
import {
  useFreeArea,
  useNow,
  useOnlyThis,
  useSheet
} from '../hooks/use-screen';
import { useSuggestions } from '../hooks/use-suggestions';
import { CommandsProvider, type Commands } from './commands';
import { Composer, Shortcut, isMac } from './composer';
import { Home } from './home';
import { OutOfCredit } from './out-of-credit';
import { Past } from './past';
import { GlanceDot, Peek, useDoing, useGlance } from './peek';
import { ThreadView } from './thread';
import { IconButton } from './ui';

/** The room the bar needs at the end of a page, and over it for a toast. */
const PAGE_AIR = 104;
const TOAST_AIR = 92;

/** Layers over the page: using one is not leaving the assistant. */
const LAYERS =
  '[data-radix-popper-content-wrapper], [role="dialog"][data-state], [role="alertdialog"], [data-slot$="-overlay"], [data-sonner-toaster]';

const isWritable = (element: Element) =>
  element.matches('input, textarea, select, [contenteditable="true"]');

/** It looks the same over a light page: these are the dark theme's colors. */
const DARK = {
  // `.dark` turns the primary color near white; its buttons are green.
  '--primary': 'var(--color-emerald-600)',
  '--primary-foreground': 'var(--color-white)'
} as CSSProperties;

/**
 * The assistant on every page of the dashboard: a bar at the bottom of the
 * content that grows upwards into a chat, and a sheet on a phone. It is
 * mounted once, in the layout, so the conversation goes on from page to page,
 * and while a call has the screen to itself.
 */
export function Dock({
  workspace,
  access,
  checkAccess,
  onOutOfCredit
}: {
  workspace: string;
  access: Access;
  checkAccess: () => Promise<void>;
  onOutOfCredit: () => void;
}) {
  const t = useTranslations('assistant');
  const { pathname, place, aside } = usePlace();
  const sheet = useSheet();
  const talk = useConversation(workspace, onOutOfCredit);
  const { turns, working, problem } = talk;

  const [open, setOpen] = useState(false);
  const [past, setPast] = useState(false);
  const [draft, setDraft] = useState('');

  const visible = place !== 'hidden' && !aside;
  const shown = open && visible;
  const asSheet = shown && sheet;

  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  // ── Opening and closing ─────────────────────────────────────────

  /** What had the focus before, to give it back. */
  const before = useRef<HTMLElement | null>(null);
  /** They are going to write, so on a phone the keyboard can come up. */
  const writing = useRef(false);

  const show = useCallback((toWrite: boolean) => {
    const active = document.activeElement;
    before.current =
      active instanceof HTMLElement &&
      active !== document.body &&
      !root.current?.contains(active)
        ? active
        : null;
    writing.current = toWrite;
    setPast(false);
    setOpen(true);
  }, []);
  const minimize = useCallback(() => setOpen(false), []);

  useEffect(() => {
    // A call, or a page of its own: it steps aside, and comes back minimized.
    if (!visible) setOpen(false);
  }, [visible]);

  const wasShown = useRef(false);
  useEffect(() => {
    const active = document.activeElement;
    if (shown && !wasShown.current) {
      // Without credit there is no field to write in.
      const target =
        sheet && !writing.current
          ? body.current
          : (field.current ?? body.current);
      if (target && active !== target) target.focus({ preventScroll: true });
    } else if (!shown && wasShown.current) {
      if (
        !active ||
        active === document.body ||
        root.current?.contains(active)
      ) {
        if (before.current?.isConnected)
          before.current.focus({ preventScroll: true });
        else if (active instanceof HTMLElement) active.blur();
      }
      before.current = null;
    }
    wasShown.current = shown;
  }, [sheet, shown]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== 'j' ||
        !(isMac() ? event.metaKey : event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        // Behind a dialog it is out of reach, for the keyboard as well.
        root.current?.closest('[inert], [aria-hidden="true"]')
      )
        return;
      event.preventDefault();
      if (shown) minimize();
      else show(true);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [minimize, show, shown, visible]);

  useEffect(() => {
    if (!shown) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as Element;
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        (!root.current?.contains(target) &&
          (isWritable(target) || target.closest(LAYERS)))
      )
        return;
      // The page may have something of its own that Escape closes.
      event.preventDefault();
      event.stopPropagation();
      minimize();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (
        root.current?.contains(target) ||
        target.closest(`${LAYERS}, #${TOOLBAR_SLOT}`)
      )
        return;
      // The focus goes where they pressed.
      before.current = null;
      minimize();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [minimize, shown]);

  useOnlyThis(root, asSheet);
  const free = useFreeArea(asSheet);

  // ── What the message is about ───────────────────────────────────

  const hint = useMemo(() => pageHintOf(pathname), [pathname]);
  const home = !turns.length && !talk.loading && !past;
  const suggestions = useSuggestions(
    shown && (home || !!hint.contactId),
    hint.contactId
  );
  const { about, contactId, remove, follow } = useAbout(
    hint.contactId,
    turns,
    suggestions
  );

  // ── Talking ─────────────────────────────────────────────────────

  const { send, decide, undo, open: openConversation, startNew } = talk;
  const ask = useCallback(
    async (text: string, about: string | undefined) => {
      show(true);
      if (!(await send(text, { ...hint, contactId: about })))
        // Nothing of what they wrote is lost.
        setDraft((written) => written || text);
    },
    [hint, send, show]
  );
  const fill = useCallback((text: string) => {
    setDraft(text);
    requestAnimationFrame(() => {
      field.current?.focus({ preventScroll: true });
      field.current?.setSelectionRange(text.length, text.length);
    });
  }, []);
  /** The button that was pressed leaves with its card: the focus stays near. */
  const keepFocus = useCallback(() => {
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        body.current?.focus({ preventScroll: true });
    });
  }, []);

  // ── Credit ──────────────────────────────────────────────────────

  const { outOfCredit } = access;
  const cutShort = turns.at(-1)?.end === 'insufficient_credit';
  useEffect(() => {
    // It may be from before some was added: the server knows.
    if (cutShort) void checkAccess();
  }, [checkAccess, cutShort]);
  const funded = useCreditStore(
    (state) => state.hasLoaded && state.balance > 0
  );
  useEffect(() => {
    // Added here, on another page, or by an administrator elsewhere.
    if (outOfCredit && (shown || funded)) void checkAccess();
  }, [checkAccess, funded, outOfCredit, shown]);

  // ── What it tells ───────────────────────────────────────────────

  const running = runningTurn(turns);
  const { news, ended } = useNews(turns, shown);
  const waits = turns.some((turn) =>
    turn.actions.some((action) => action.state === 'pending')
  );
  const now = useNow(shown || waits ? 15_000 : null);
  const glanceOf = useGlance();
  const doing = useDoing();
  const glance = shown
    ? null
    : glanceOf({ turns, working: running, news, problem, now });
  const said = running
    ? doing(running)
    : ended
      ? [
          ended.answer || t('status.ready'),
          ended.waits ? t('status.waiting') : null
        ]
          .filter(Boolean)
          .join('. ')
      : '';

  const last = turns.at(-1);
  useFollow(body, {
    on: shown && !past && turns.length > 0,
    turnId: last?.id,
    toEnd: !!last && waitingActions([last], now).length > 0
  });

  const commands = useMemo<Commands>(
    () => ({
      ask: (text) => void ask(text, contactId),
      fill,
      minimize,
      decide: (id, accepted) => void decide(id, accepted).then(keepFocus),
      undo: (ids) => void undo(ids).then(keepFocus),
      busy: talk.busy,
      refusals: talk.refusals,
      now
    }),
    [
      ask,
      contactId,
      decide,
      fill,
      keepFocus,
      minimize,
      now,
      talk.busy,
      talk.refusals,
      undo
    ]
  );

  // ── The room it takes ───────────────────────────────────────────

  const asBar = place === 'bar';
  const barAt = asBar && visible;
  const peekHeight = barAt && glance ? (sheet ? 44 : 36) : 0;
  useEffect(() => {
    if (!asBar) return;
    // Also during a call: the page must not jump when the bar steps aside.
    const { style } = document.body;
    style.setProperty('--assistant-air', `${PAGE_AIR}px`);
    return () => {
      style.removeProperty('--assistant-air');
    };
  }, [asBar]);
  useEffect(() => {
    if (!barAt) return;
    const { style } = document.body;
    style.setProperty('--assistant-clear', `${TOAST_AIR + peekHeight}px`);
    return () => {
      style.removeProperty('--assistant-clear');
    };
  }, [barAt, peekHeight]);

  useEffect(() => {
    if (!shown) return;
    // What floats over the page, like the setup guide, goes behind the chat.
    document.body.dataset.assistant = 'open';
    return () => {
      delete document.body.dataset.assistant;
    };
  }, [shown]);

  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById(TOOLBAR_SLOT)), []);

  if (!visible) return null;

  const view = past ? (
    <Past
      onOpen={(id) => {
        setPast(false);
        follow('talk');
        void openConversation(id);
        body.current?.focus({ preventScroll: true });
      }}
    />
  ) : talk.loading ? (
    <p
      role='status'
      className='text-muted-foreground py-[14px] text-[13px] max-lg:text-[14px]'
    >
      {t('thread.loading')}
    </p>
  ) : turns.length ? (
    <ThreadView turns={turns} />
  ) : (
    <Home
      suggestions={suggestions}
      onPick={(text, about) => void ask(text, about ?? contactId)}
    />
  );

  return (
    <CommandsProvider value={commands}>
      {!asBar && slot
        ? createPortal(
            <Button
              variant='outline'
              aria-expanded={shown}
              onClick={() => (shown ? minimize() : show(true))}
              className='h-[34px] gap-[8px] px-[11px] text-[13px] max-lg:h-[44px] max-lg:text-[14px]'
            >
              {glance ? (
                <GlanceDot tone={glance.tone} />
              ) : (
                <RingeeMark className='h-[15px] w-[13px]' />
              )}
              {glance && glance.tone !== 'working' ? (
                <span className='max-w-[220px] truncate max-sm:max-w-[150px]'>
                  {glance.text}
                </span>
              ) : (
                t('open')
              )}
              <Shortcut className='max-lg:hidden' />
            </Button>,
            slot
          )
        : null}
      <div
        ref={root}
        className={cn(
          'pointer-events-none sticky bottom-0 mt-auto h-0 w-full',
          asSheet ? 'z-50' : 'z-30'
        )}
      >
        {/* The page fades out under the bar, in the page's own color. */}
        {asBar && !asSheet ? (
          <div
            aria-hidden
            className='from-background absolute inset-x-0 bottom-0 h-[116px] bg-linear-to-t from-35% to-transparent'
          />
        ) : null}
        <p role='status' className='sr-only'>
          {said}
        </p>
        {asBar || shown ? (
          <div
            className='dark text-foreground [color-scheme:dark]'
            style={DARK}
          >
            {asSheet ? (
              <div
                aria-hidden
                onClick={minimize}
                className='animate-in fade-in-0 pointer-events-auto fixed inset-0 bg-black/60 duration-200 motion-reduce:animate-none'
              />
            ) : null}
            <div
              className={cn(
                'flex flex-col justify-end',
                asSheet
                  ? 'fixed inset-x-0 h-dvh'
                  : 'absolute inset-x-0 bottom-0 px-[21px] pb-[18px] max-lg:px-[12px] max-lg:pb-[12px] lg:[body[data-right-drawer=open]_&]:pr-[calc(var(--right-drawer-width)+21px)]'
              )}
              style={
                asSheet
                  ? { top: free?.top ?? 0, height: free?.height }
                  : undefined
              }
            >
              <div
                className={cn(
                  'pointer-events-auto mx-auto flex min-h-0 w-full flex-col transition-[max-width] duration-[260ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none',
                  asSheet
                    ? 'max-w-none pt-[24px]'
                    : shown
                      ? 'max-h-[calc(100dvh-52px)] max-w-[680px]'
                      : 'max-w-[560px]'
                )}
              >
                {asBar && glance ? (
                  <Peek glance={glance} onOpen={() => show(false)} />
                ) : null}
                <div
                  {...(shown
                    ? {
                        role: 'dialog',
                        'aria-modal': asSheet || undefined,
                        'aria-label': t('name')
                      }
                    : null)}
                  className={cn(
                    'border-input flex min-h-0 flex-col overflow-hidden rounded-2xl border bg-[color-mix(in_oklab,var(--popover)_45%,var(--card))] shadow-[0_20px_48px_-12px_rgb(0_0_0/0.7),0_2px_8px_rgb(0_0_0/0.35)] transition-colors motion-reduce:transition-none',
                    !shown && 'hover:border-foreground/28',
                    asSheet &&
                      'animate-in slide-in-from-bottom-4 rounded-t-[18px] rounded-b-none border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] duration-200 motion-reduce:animate-none'
                  )}
                >
                  <div
                    inert={!shown}
                    className={cn(
                      'grid min-h-0 transition-[grid-template-rows] duration-[260ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none',
                      shown ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                    )}
                  >
                    <div
                      className={cn(
                        'flex min-h-0 flex-col overflow-hidden duration-200 motion-reduce:transition-none lg:max-h-[560px]',
                        // Visible at once, or it could not take the focus.
                        shown
                          ? 'opacity-100 transition-opacity delay-[60ms]'
                          : 'invisible opacity-0 transition-[opacity,visibility]'
                      )}
                    >
                      <header className='flex h-[44px] shrink-0 items-center pr-[8px] pl-[16px] max-lg:h-[52px] max-lg:pr-[4px]'>
                        <RingeeMark className='mr-[7px] h-[21px] w-[18px]' />
                        <h2 className='flex-1 text-[13px] font-semibold max-lg:text-[16px]'>
                          {t('title')}
                        </h2>
                        <IconButton
                          label={t('newConversation')}
                          onClick={() => {
                            setPast(false);
                            follow('page');
                            startNew();
                            field.current?.focus({ preventScroll: true });
                          }}
                        >
                          <SquarePen aria-hidden />
                        </IconButton>
                        <IconButton
                          label={t('history')}
                          aria-pressed={past}
                          onClick={() => setPast(!past)}
                        >
                          <Clock aria-hidden />
                        </IconButton>
                        <IconButton
                          label={t('minimize')}
                          title={t(sheet ? 'minimize' : 'minimizeHint')}
                          onClick={minimize}
                        >
                          <ChevronDown aria-hidden />
                        </IconButton>
                      </header>
                      <div
                        ref={body}
                        tabIndex={-1}
                        className='min-h-0 overflow-y-auto overscroll-contain px-[16px] pt-[4px] pb-[12px] outline-none [scrollbar-width:thin]'
                      >
                        {view}
                      </div>
                      {problem ? (
                        <p
                          role='alert'
                          className='shrink-0 px-[16px] pt-[2px] pb-[8px] text-[13px] leading-[1.45] text-red-300 max-lg:text-[14px]'
                        >
                          {t(`problems.${problem}`)}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {outOfCredit && shown ? (
                    <OutOfCredit canAddCredit={access.canAddCredit} />
                  ) : (
                    <Composer
                      field={field}
                      open={shown}
                      value={draft}
                      about={about}
                      replying={turns.length > 0}
                      working={working}
                      stopping={talk.stopping}
                      onChange={setDraft}
                      onSend={() => {
                        setDraft('');
                        void ask(draft, contactId);
                      }}
                      onStop={() => void talk.stop()}
                      onOpen={() => (shown ? undefined : show(true))}
                      onRemoveAbout={() => {
                        remove();
                        field.current?.focus({ preventScroll: true });
                      }}
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </CommandsProvider>
  );
}
