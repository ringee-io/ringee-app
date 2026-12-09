'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  Briefcase,
  Clock,
  Copy,
  Download,
  FileText,
  Globe,
  Headphones,
  Link2,
  Loader2,
  Lock,
  PenLine,
  Phone,
  Target,
  User
} from 'lucide-react';
import { ApiError } from '@ringee/frontend-shared/lib/api';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@ringee/frontend-shared/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@ringee/frontend-shared/components/ui/select';
import { Skeleton } from '@ringee/frontend-shared/components/ui/skeleton';
import { Switch } from '@ringee/frontend-shared/components/ui/switch';
import { cn } from '@ringee/frontend-shared/lib/utils';
import type { CallShare } from '../hooks/use-call-share';
import {
  DEFAULT_SHARE_SETTINGS,
  applySettings,
  clock,
  displayUrl
} from '../lib/shared-call';
import { useSharedCallFormat } from '../lib/use-shared-call-format';
import type {
  CallShareSettings,
  CallShareState,
  ShareExpiryDays,
  ShareToggle
} from '../types';
import { SharePreview } from './share-preview';

type Phase = 'choose' | 'link' | 'revoked';

const DAY_MS = 24 * 60 * 60 * 1000;
const FLASH_MS = 2200;
const WARNING_MS = 2600;

/** What can be turned on for this call: details it does not have stay off. */
function fitTo(
  settings: CallShareSettings,
  state: CallShareState
): CallShareSettings {
  const { available, preview } = state;
  return {
    showRecording: settings.showRecording && available.recording,
    showTranscript: settings.showTranscript && available.transcript,
    showOutcome: settings.showOutcome && !!preview.outcome,
    showContact: settings.showContact && !!preview.contact,
    showAgent: settings.showAgent && !!preview.agent,
    showNotes: settings.showNotes && !!preview.notes,
    showPhones: settings.showPhones && !!preview.phones,
    allowDownload: settings.allowDownload && available.recording,
    expiresInDays: settings.expiresInDays
  };
}

const playable = (settings: CallShareSettings, state: CallShareState) =>
  (settings.showRecording && state.available.recording) ||
  (settings.showTranscript && state.available.transcript);

/**
 * "Share this call" (CALL-017): what people with the link can see, a live
 * preview of their page, and the link itself — created once, changed in
 * place, revoked with a confirmation. The server decides what the page shows;
 * this only says what was chosen.
 */
export function ShareCallDialog({
  open,
  onOpenChange,
  callId,
  kicker,
  share,
  returnFocusRef
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  callId: string;
  /** "David Park · Meridian Shipping": whose call this is. */
  kicker: string;
  share: CallShare;
  /** The control that opened the dialog: it gets the focus back on close. */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('activities.share');
  const fmt = useSharedCallFormat();
  const { state, status, reload, accept, api } = share;

  const [phase, setPhase] = useState<Phase>('choose');
  const [settings, setSettings] = useState<CallShareSettings>(
    DEFAULT_SHARE_SETTINGS
  );
  const [busy, setBusy] = useState<'create' | 'revoke' | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [revokedUrl, setRevokedUrl] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const copyButton = useRef<HTMLButtonElement>(null);
  const firstSwitch = useRef<HTMLButtonElement>(null);
  const revokeButton = useRef<HTMLButtonElement>(null);
  const createNewButton = useRef<HTMLButtonElement>(null);
  // Changes go to the server one at a time, in the order they were made, and
  // only the newest one's answer speaks for the controls.
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const lastSave = useRef(0);
  /** What the server last confirmed the link shows: where a failure rolls back to. */
  const confirmed = useRef<CallShareSettings | null>(null);
  /** The link went away under the dialog: changes still queued are dropped. */
  const linkGone = useRef(false);

  const later = useCallback((key: string, ms: number, run: () => void) => {
    clearTimeout(timers.current[key]);
    timers.current[key] = setTimeout(run, ms);
  }, []);
  useEffect(() => {
    const pending = timers.current;
    return () => Object.values(pending).forEach(clearTimeout);
  }, []);

  // Each opening starts from the live link, or from what was chosen last.
  useEffect(() => {
    if (!open) {
      setInitialized(false);
      setConfirming(false);
      setWarning(null);
      setFlash(null);
      setCopied(false);
      return;
    }
    if (initialized || status !== 'ready' || !state) return;
    setInitialized(true);
    linkGone.current = false;
    confirmed.current = state.link?.settings ?? null;
    if (state.link) {
      setPhase('link');
      setSettings(state.link.settings);
    } else {
      setPhase('choose');
      setSettings(fitTo(state.lastSettings ?? DEFAULT_SHARE_SETTINGS, state));
    }
    const target = state.link ? copyButton : firstSwitch;
    requestAnimationFrame(() => target.current?.focus({ preventScroll: true }));
  }, [initialized, open, state, status]);

  const link = state?.link ?? null;
  const preview = useMemo(
    () => (state ? applySettings(state.preview, settings) : null),
    [settings, state]
  );
  const canShare = !!state && playable(settings, state);
  const nothingAtAll =
    !!state && !state.available.recording && !state.available.transcript;

  const metaText = useMemo(() => {
    if (!link) return '';
    const expiry = link.expiresAt
      ? (() => {
          const days = Math.ceil(
            (new Date(link.expiresAt).getTime() - Date.now()) / DAY_MS
          );
          return days <= 1
            ? t('meta.expiresToday')
            : t('meta.expiresIn', { days });
        })()
      : t('meta.neverExpires');
    const opened = link.viewCount
      ? t('meta.opened', { count: link.viewCount })
      : t('meta.notOpened');
    return [t('meta.public'), expiry, opened].join(' · ');
  }, [link, t]);

  const say = useCallback(
    (text: string) => {
      setFlash(text);
      later('flash', FLASH_MS, () => setFlash(null));
    },
    [later]
  );

  const copy = useCallback(
    async (url: string | null) => {
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        say(t('meta.copiedToClipboard'));
        later('copied', FLASH_MS, () => setCopied(false));
      } catch {
        say(t('meta.copyFailed'));
      }
    },
    [later, say, t]
  );

  const warn = (text: string) => {
    setWarning(text);
    later('warning', WARNING_MS, () => setWarning(null));
  };

  const save = (next: CallShareSettings, patch: Partial<CallShareSettings>) => {
    setSettings(next);
    const id = ++lastSave.current;
    saveQueue.current = saveQueue.current.then(async () => {
      if (linkGone.current) return;
      try {
        const saved = await api.update(callId, patch);
        accept(saved);
        if (!saved.link) return;
        confirmed.current = saved.link.settings;
        // An older answer would undo what was changed after it.
        if (id !== lastSave.current) return;
        setSettings(saved.link.settings);
        const expiry =
          saved.link.settings.expiresInDays === null
            ? t('meta.neverExpires')
            : t('meta.expiresIn', { days: saved.link.settings.expiresInDays });
        say([t('meta.saved'), t('meta.public'), expiry].join(' · '));
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          linkGone.current = true;
          void reload();
          onOpenChange(false);
          toast.error(t('errors.gone'));
          return;
        }
        if (id === lastSave.current && confirmed.current) {
          setSettings(confirmed.current);
        }
        toast.error(t('errors.save'));
      }
    });
  };

  const toggle = (key: ShareToggle, value: boolean) => {
    if (!state) return;
    const next = { ...settings, [key]: value };
    const patch: Partial<CallShareSettings> = { [key]: value };
    if (key === 'showRecording' && !value && next.allowDownload) {
      next.allowDownload = false;
      patch.allowDownload = false;
    }
    if (phase === 'link') {
      if (!playable(next, state)) {
        warn(t('keepOne'));
        return;
      }
      save(next, patch);
      return;
    }
    setSettings(next);
  };

  const changeExpiry = (value: string) => {
    const days = value === 'never' ? null : (Number(value) as ShareExpiryDays);
    const next = { ...settings, expiresInDays: days };
    if (phase === 'link') save(next, { expiresInDays: days });
    else setSettings(next);
  };

  const create = async () => {
    if (!state || !canShare || busy) return;
    setBusy('create');
    try {
      const created = await api.create(callId, settings);
      accept(created);
      if (created.link) {
        confirmed.current = created.link.settings;
        setSettings(created.link.settings);
        setPhase('link');
        await copy(created.link.url);
        requestAnimationFrame(() =>
          copyButton.current?.focus({ preventScroll: true })
        );
      }
    } catch {
      toast.error(t('errors.create'));
    } finally {
      setBusy(null);
    }
  };

  const revoke = async () => {
    if (busy) return;
    setBusy('revoke');
    const url = link?.url ?? null;
    try {
      // Changes still on their way land first, so none of them finds the
      // link gone.
      await saveQueue.current;
      accept(await api.revoke(callId));
      setRevokedUrl(url);
      setConfirming(false);
      setPhase('revoked');
    } catch {
      toast.error(t('errors.revoke'));
    } finally {
      setBusy(null);
    }
  };

  const startOver = () => {
    if (!state) return;
    setSettings(fitTo(state.lastSettings ?? DEFAULT_SHARE_SETTINGS, state));
    setPhase('choose');
    requestAnimationFrame(() =>
      firstSwitch.current?.focus({ preventScroll: true })
    );
  };

  const title = phase === 'revoked' ? t('revokedTitle') : t('title');
  const description =
    phase === 'choose'
      ? t('descriptionChoose')
      : phase === 'link'
        ? t('descriptionLink')
        : t('descriptionRevoked');

  const view = state?.preview;
  const theirNumber =
    view?.call.direction === 'inbound' ? view?.phones?.from : view?.phones?.to;
  const outcomeSub = view?.outcome
    ? [
        fmt.outcomeLabel(view.outcome),
        view.outcome.nextStep ? fmt.nextStep(view.outcome.nextStep) : null
      ]
        .filter(Boolean)
        .join(' · ')
    : null;
  const contactSub = view?.contact
    ? [view.contact.name, view.contact.company].filter(Boolean).join(' · ')
    : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className='max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-[760px]'
        onOpenAutoFocus={(event) => {
          // The options load first; the focus moves to them once they are in.
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus({
            preventScroll: true
          });
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef?.current?.focus({ preventScroll: true });
        }}
      >
        <header className='grid gap-1 px-[21px] pt-5 pr-12'>
          <p className='text-muted-foreground truncate text-[12.8px] font-semibold'>
            {kicker}
          </p>
          <DialogTitle className='text-[16.8px] font-semibold tracking-[-0.01em]'>
            {title}
          </DialogTitle>
          <DialogDescription className='text-[13px]'>
            {description}
          </DialogDescription>
        </header>
        <div className='mx-[21px] mt-3.5 border-t' />

        {status === 'loading' || (status === 'ready' && !initialized) ? (
          <div className='grid gap-3 p-[21px]'>
            <Skeleton className='h-[94px] w-full' />
            <Skeleton className='h-[240px] w-full' />
          </div>
        ) : status === 'error' || !state || !preview ? (
          <div className='grid justify-items-center gap-3 px-6 py-10 text-center'>
            <p className='text-muted-foreground text-[13px]'>
              {t('errors.load')}
            </p>
            <Button
              type='button'
              variant='outline'
              onClick={() => void reload()}
            >
              {t('errors.retry')}
            </Button>
          </div>
        ) : phase === 'revoked' ? (
          <div className='grid justify-items-center gap-2 px-6 pt-[26px] pb-[30px] text-center'>
            <span className='bg-muted text-muted-foreground mb-2 grid size-[52px] place-items-center rounded-full'>
              <Lock className='size-[22px]' />
            </span>
            <strong className='text-[16.8px] font-semibold'>
              {t('gone.title')}
            </strong>
            <p className='text-muted-foreground max-w-[400px] text-[13px] leading-[1.55]'>
              {t.rich('gone.text', {
                link: displayUrl(revokedUrl) || t('gone.thisLink'),
                url: (chunks) => (
                  <span className='text-foreground font-mono line-through decoration-[#ff6467]/70'>
                    {chunks}
                  </span>
                )
              })}
            </p>
          </div>
        ) : (
          <div className='grid gap-[14px] px-[21px] pt-[14px]'>
            {phase === 'link' && link ? (
              <div className='flex items-center gap-2.5 rounded-[9.6px] border border-emerald-400/25 bg-emerald-400/[0.07] py-2.5 pr-2.5 pl-3'>
                <span className='grid size-8 shrink-0 place-items-center rounded-full bg-emerald-500/15 text-emerald-400'>
                  <Globe className='size-4' />
                </span>
                <div className='grid min-w-0 flex-1 gap-[3px]'>
                  <strong className='truncate font-mono text-[13px] font-medium'>
                    {link.url ? displayUrl(link.url) : t('urlUnavailable')}
                  </strong>
                  <span
                    className='text-muted-foreground text-xs'
                    aria-live='polite'
                  >
                    {flash ?? metaText}
                  </span>
                </div>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={!link.url}
                  onClick={() =>
                    link.url &&
                    window.open(link.url, '_blank', 'noopener,noreferrer')
                  }
                >
                  <ArrowUpRight />
                  {t('open')}
                </Button>
                <Button
                  ref={copyButton}
                  type='button'
                  size='sm'
                  disabled={!link.url}
                  className={cn(copied && 'bg-primary/80')}
                  onClick={() => void copy(link.url)}
                >
                  <Copy />
                  {copied ? t('copied') : t('copy')}
                </Button>
              </div>
            ) : null}

            {nothingAtAll ? (
              <p className='flex items-center gap-[7px] text-xs text-amber-300'>
                <AlertTriangle className='size-[13px] shrink-0' />
                {t('nothingAtAll')}
              </p>
            ) : null}

            <div className='grid items-start gap-[21px] md:grid-cols-[minmax(0,1fr)_296px]'>
              <div className='grid min-w-0 gap-2'>
                <SectionLabel>{t('conversation')}</SectionLabel>
                <OptionList>
                  <OptionRow
                    id='share-recording'
                    switchRef={firstSwitch}
                    icon={<Headphones />}
                    label={t('recording')}
                    sub={
                      state.available.recording
                        ? t('recordingSub', {
                            duration: clock(
                              view?.recording?.durationSeconds ??
                                view?.call.durationSeconds
                            )
                          })
                        : t('noRecording')
                    }
                    checked={settings.showRecording}
                    disabled={!state.available.recording}
                    onChange={(value) => toggle('showRecording', value)}
                  />
                  <OptionRow
                    id='share-transcript'
                    icon={<FileText />}
                    label={t('transcript')}
                    sub={
                      !state.available.transcript
                        ? t('noTranscript')
                        : view?.transcript?.timed
                          ? t('transcriptSub')
                          : t('transcriptSubUntimed')
                    }
                    checked={settings.showTranscript}
                    disabled={!state.available.transcript}
                    onChange={(value) => toggle('showTranscript', value)}
                  />
                </OptionList>

                <SectionLabel className='mt-1.5'>{t('details')}</SectionLabel>
                <OptionList>
                  <OptionRow
                    id='share-outcome'
                    icon={<Target />}
                    label={t('outcome')}
                    sub={outcomeSub ?? t('noOutcome')}
                    checked={settings.showOutcome}
                    disabled={!view?.outcome}
                    onChange={(value) => toggle('showOutcome', value)}
                  />
                  <OptionRow
                    id='share-contact'
                    icon={<User />}
                    label={t('contact')}
                    sub={contactSub ?? t('noContact')}
                    hint={
                      view?.contact && !settings.showContact
                        ? t('contactHidden')
                        : null
                    }
                    checked={settings.showContact}
                    disabled={!view?.contact}
                    onChange={(value) => toggle('showContact', value)}
                  />
                  <OptionRow
                    id='share-agent'
                    icon={<Briefcase />}
                    label={t('agent')}
                    sub={view?.agent?.name ?? t('noAgent')}
                    checked={settings.showAgent}
                    disabled={!view?.agent}
                    onChange={(value) => toggle('showAgent', value)}
                  />
                  <OptionRow
                    id='share-notes'
                    icon={<PenLine />}
                    label={t('notes')}
                    sub={view?.notes ?? t('noNotes')}
                    checked={settings.showNotes}
                    disabled={!view?.notes}
                    onChange={(value) => toggle('showNotes', value)}
                  />
                  <OptionRow
                    id='share-phones'
                    icon={<Phone />}
                    label={t('phones')}
                    sub={
                      view?.phones
                        ? theirNumber
                          ? t('phonesSub', { number: fmt.phone(theirNumber) })
                          : t('phonesLineOnly')
                        : t('noPhones')
                    }
                    checked={settings.showPhones}
                    disabled={!view?.phones}
                    onChange={(value) => toggle('showPhones', value)}
                  />
                </OptionList>
                <p className='text-muted-foreground mt-1 flex items-center gap-[7px] text-xs'>
                  <Lock className='size-[13px] shrink-0' />
                  {t('neverShared')}
                </p>
              </div>

              <div className='grid min-w-0 gap-2'>
                <SectionLabel>{t('preview')}</SectionLabel>
                <SharePreview
                  view={preview}
                  url={phase === 'link' ? (link?.url ?? null) : null}
                  fmt={fmt}
                />
                <SectionLabel className='mt-1.5'>
                  {t('linkSection')}
                </SectionLabel>
                <OptionList>
                  <div className='flex min-h-[46px] items-center gap-[11px] px-3 py-1.5'>
                    <OptionIcon>
                      <Clock />
                    </OptionIcon>
                    <label
                      htmlFor='share-expires'
                      className='flex-1 text-[13px] font-medium'
                    >
                      {t('expires')}
                    </label>
                    <Select
                      value={
                        settings.expiresInDays === null
                          ? 'never'
                          : String(settings.expiresInDays)
                      }
                      onValueChange={changeExpiry}
                    >
                      <SelectTrigger
                        id='share-expires'
                        size='sm'
                        className='min-w-[108px] text-[12.8px] data-[size=sm]:h-7'
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value='never'>
                          {t('expiry.never')}
                        </SelectItem>
                        <SelectItem value='7'>{t('expiry.7')}</SelectItem>
                        <SelectItem value='30'>{t('expiry.30')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <OptionRow
                    id='share-download'
                    icon={<Download />}
                    label={t('download')}
                    sub={t('downloadSub')}
                    checked={settings.allowDownload}
                    disabled={
                      !state.available.recording || !settings.showRecording
                    }
                    onChange={(value) => toggle('allowDownload', value)}
                  />
                </OptionList>
              </div>
            </div>

            {(phase === 'choose' && !canShare && !nothingAtAll) || warning ? (
              <p
                role='status'
                className='flex items-center gap-[7px] text-xs text-amber-300'
              >
                <AlertTriangle className='size-[13px] shrink-0' />
                {warning ?? t('nothingToShare')}
              </p>
            ) : null}
          </div>
        )}

        {state && status !== 'error' ? (
          <footer className='mx-[21px] mt-5 flex flex-wrap items-center gap-2 border-t py-3.5'>
            {phase === 'choose' ? (
              <>
                <p className='text-muted-foreground mr-auto text-[13px]'>
                  {t('footChoose')}
                </p>
                <Button
                  type='button'
                  variant='ghost'
                  onClick={() => onOpenChange(false)}
                >
                  {t('cancel')}
                </Button>
                <Button
                  type='button'
                  disabled={!canShare || busy === 'create'}
                  onClick={() => void create()}
                >
                  {busy === 'create' ? (
                    <Loader2 className='animate-spin' />
                  ) : (
                    <Link2 />
                  )}
                  {t('create')}
                </Button>
              </>
            ) : phase === 'link' ? (
              <>
                <Button
                  ref={revokeButton}
                  type='button'
                  variant='ghost'
                  className='text-[#ff6467] hover:bg-[#ff6467]/12 hover:text-[#ff6467]'
                  onClick={() => setConfirming(true)}
                >
                  <Ban />
                  {t('revoke')}
                </Button>
                <p className='text-muted-foreground mr-auto text-[13px]'>
                  {t('footLink')}
                </p>
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => onOpenChange(false)}
                >
                  {t('done')}
                </Button>
              </>
            ) : (
              <>
                <p className='text-muted-foreground mr-auto text-[13px]'>
                  {t('footRevoked')}
                </p>
                <Button
                  type='button'
                  variant='ghost'
                  onClick={() => onOpenChange(false)}
                >
                  {t('close')}
                </Button>
                <Button ref={createNewButton} type='button' onClick={startOver}>
                  <Link2 />
                  {t('createNew')}
                </Button>
              </>
            )}
          </footer>
        ) : null}

        <Dialog open={confirming} onOpenChange={setConfirming}>
          <DialogContent
            className='gap-0 p-0 sm:max-w-[400px]'
            onCloseAutoFocus={(event) => {
              // Back to «Revoke link»; once revoked, to «Create new link».
              event.preventDefault();
              (revokeButton.current ?? createNewButton.current)?.focus({
                preventScroll: true
              });
            }}
          >
            <header className='grid gap-1 px-5 pt-5 pr-12'>
              <DialogTitle className='text-[16.8px] font-semibold'>
                {t('confirm.title')}
              </DialogTitle>
              <DialogDescription className='text-[13px]'>
                {t('confirm.description')}
              </DialogDescription>
            </header>
            <div className='mx-5 mt-3.5 border-t' />
            <div className='grid gap-3 px-5 pt-3.5'>
              {link?.url ? (
                <p className='bg-muted/30 rounded-[9.6px] border px-3 py-2.5 font-mono text-[13px] [overflow-wrap:anywhere]'>
                  {displayUrl(link.url)}
                </p>
              ) : null}
              <p className='text-muted-foreground text-[13px] leading-normal'>
                {t('confirm.text')}
              </p>
            </div>
            <footer className='mx-5 mt-4 flex justify-end gap-2 border-t py-3.5'>
              <Button
                type='button'
                variant='ghost'
                onClick={() => setConfirming(false)}
              >
                {t('confirm.keep')}
              </Button>
              <Button
                type='button'
                variant='destructive'
                disabled={busy === 'revoke'}
                onClick={() => void revoke()}
              >
                {busy === 'revoke' ? (
                  <Loader2 className='animate-spin' />
                ) : null}
                {t('confirm.revoke')}
              </Button>
            </footer>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}

function SectionLabel({
  children,
  className
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      className={cn(
        'text-muted-foreground text-xs font-semibold tracking-[0.06em] uppercase',
        className
      )}
    >
      {children}
    </p>
  );
}

function OptionList({ children }: { children: ReactNode }) {
  return (
    <div className='bg-card/60 divide-y overflow-hidden rounded-[9.6px] border'>
      {children}
    </div>
  );
}

function OptionIcon({ children, off }: { children: ReactNode; off?: boolean }) {
  return (
    <span
      className={cn(
        'bg-muted text-foreground grid size-7 shrink-0 place-items-center rounded-[7.6px] transition-opacity [&_svg]:size-3.5',
        off && 'opacity-45'
      )}
    >
      {children}
    </span>
  );
}

function OptionRow({
  id,
  icon,
  label,
  sub,
  hint,
  checked,
  disabled,
  onChange,
  switchRef
}: {
  id: string;
  icon: ReactNode;
  label: string;
  sub: string;
  hint?: string | null;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
  switchRef?: React.Ref<HTMLButtonElement>;
}) {
  return (
    <div className='flex min-h-[46px] items-center gap-[11px] px-3 py-1.5'>
      <OptionIcon off={!checked}>{icon}</OptionIcon>
      <label
        htmlFor={id}
        className={cn(
          'grid min-w-0 flex-1 gap-0.5',
          disabled ? 'cursor-default' : 'cursor-pointer'
        )}
      >
        <strong className='text-[13px] font-medium'>{label}</strong>
        {hint ? (
          <em className='truncate text-xs text-amber-300 not-italic'>{hint}</em>
        ) : (
          <span className='text-muted-foreground truncate text-xs'>{sub}</span>
        )}
      </label>
      <Switch
        ref={switchRef}
        id={id}
        checked={checked && !disabled}
        disabled={disabled}
        onCheckedChange={onChange}
        className='data-[state=checked]:bg-emerald-600'
      />
    </div>
  );
}
