'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  IconArrowRight,
  IconExternalLink,
  IconPlayerPlay,
  IconSpeakerphone,
  IconX
} from '@tabler/icons-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@ringee/frontend-shared/components/ui/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@ringee/frontend-shared/components/ui/popover';
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar
} from '@ringee/frontend-shared/components/ui/sidebar';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { useOffersApi, type Offer } from '../api';
import { useOffers } from '../hooks/use-offers';
import { sidebarUpdateHref, youtubeVideoId } from '../lib/sidebar-update-links';

const actionClass =
  'inline-flex min-h-11 min-w-0 cursor-pointer items-center gap-1.5 rounded-sm text-left text-xs font-semibold text-emerald-800 transition-colors hover:text-emerald-950 hover:underline focus-visible:outline-2 focus-visible:outline-emerald-600 motion-reduce:transition-none dark:text-emerald-300 dark:hover:text-emerald-100 dark:focus-visible:outline-emerald-400';

export function SidebarUpdates({ onNavigate }: { onNavigate: () => void }) {
  const { offers, loading, remove } = useOffers('SIDEBAR');
  const update = offers[0];

  if (loading || !update) return null;

  return (
    <div className='mt-auto shrink-0 px-2'>
      <SidebarUpdate
        key={update.id}
        update={update}
        onDismissed={() => remove(update.id)}
        onNavigate={onNavigate}
      />
    </div>
  );
}

function SidebarUpdate({
  update,
  onDismissed,
  onNavigate
}: {
  update: Offer;
  onDismissed: () => void;
  onNavigate: () => void;
}) {
  const t = useTranslations('navigation.sidebar.updates');
  const closeLabel = useTranslations('common')('close');
  const { state, isMobile } = useSidebar();
  const api = useOffersApi();
  const [expanded, setExpanded] = useState(false);
  const [videoOpen, setVideoOpen] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const impressionSent = useRef(false);
  const compact = state === 'collapsed' && !isMobile;
  const visible = !compact || expanded;
  const href = sidebarUpdateHref(update.action.href);
  // Another site opens in its own tab: leaving this page would end a live call.
  const external = !!href && !href.startsWith('/');
  const LinkIcon = external ? IconExternalLink : IconArrowRight;
  const hrefLabel =
    typeof update.action.hrefLabel === 'string'
      ? update.action.hrefLabel.trim()
      : '';
  const videoId = youtubeVideoId(update.action.videoUrl);

  useEffect(() => {
    if (!visible || impressionSent.current) return;
    impressionSent.current = true;
    void api.track(update.id, 'impression').catch(() => undefined);
  }, [api, update.id, visible]);

  async function dismiss() {
    setDismissing(true);
    try {
      await api.dismiss(update.id);
      onDismissed();
    } catch {
      toast.error(t('dismissError'));
      setDismissing(false);
    }
  }

  const trackClick = () => {
    void api.track(update.id, 'clicked').catch(() => undefined);
  };

  const card = (
    <section
      aria-label={t('label')}
      className='to-card relative rounded-xl border border-emerald-900/12 bg-linear-to-br from-emerald-50 via-emerald-50/40 dark:border-emerald-300/20 dark:from-emerald-950/65 dark:via-emerald-950/25'
    >
      <div className='px-3 py-2'>
        <div className='flex min-h-5 items-center gap-2 pr-7 text-xs font-semibold text-emerald-800 dark:text-emerald-300'>
          <span className='flex size-5 shrink-0 items-center justify-center rounded-md bg-emerald-700/10 dark:bg-emerald-400/15'>
            <IconSpeakerphone aria-hidden='true' className='size-3.5' />
          </span>
          {t('label')}
        </div>

        {update.dismissible && (
          <button
            type='button'
            aria-label={t('dismiss')}
            disabled={dismissing}
            onClick={dismiss}
            className='text-muted-foreground hover:text-foreground absolute top-0 right-0 grid size-11 cursor-pointer place-items-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-600 disabled:opacity-50 motion-reduce:transition-none dark:focus-visible:outline-emerald-400'
          >
            <IconX aria-hidden='true' className='size-3.5' />
          </button>
        )}

        <p className='text-foreground mt-1 line-clamp-2 text-sm leading-snug font-semibold wrap-anywhere'>
          {update.title}
        </p>
        {update.description && (
          <p className='text-muted-foreground mt-1 line-clamp-3 text-xs leading-4 wrap-anywhere'>
            {update.description}
          </p>
        )}
      </div>

      {(href || videoId) && (
        <div className='flex flex-wrap gap-x-3 border-t border-emerald-900/10 px-3 dark:border-emerald-300/15'>
          {videoId && (
            <DialogTrigger asChild>
              <button
                type='button'
                className={actionClass}
                onClick={trackClick}
              >
                <IconPlayerPlay
                  aria-hidden='true'
                  className='size-3.5 shrink-0'
                />
                {t('watchVideo')}
              </button>
            </DialogTrigger>
          )}
          {href && (
            <Link
              href={href}
              target={external ? '_blank' : undefined}
              rel={external ? 'noopener noreferrer' : undefined}
              className={cn(actionClass, !videoId && 'w-full justify-between')}
              onClick={() => {
                trackClick();
                setExpanded(false);
                onNavigate();
              }}
            >
              <span className='wrap-anywhere'>
                {hrefLabel || t('openFeature')}
              </span>
              <LinkIcon aria-hidden='true' className='size-3.5 shrink-0' />
            </Link>
          )}
        </div>
      )}
    </section>
  );

  return (
    <Dialog open={videoOpen} onOpenChange={setVideoOpen}>
      {compact ? (
        <SidebarMenu>
          <SidebarMenuItem>
            <Popover open={expanded} onOpenChange={setExpanded}>
              <PopoverTrigger asChild>
                <SidebarMenuButton
                  type='button'
                  className='cursor-pointer text-emerald-700 dark:text-emerald-300'
                  aria-label={t('label')}
                  tooltip={t('label')}
                >
                  <IconSpeakerphone aria-hidden='true' />
                </SidebarMenuButton>
              </PopoverTrigger>
              <PopoverContent
                side='right'
                align='end'
                sideOffset={12}
                aria-label={t('label')}
                className='w-64 max-w-(--radix-popover-content-available-width) rounded-xl p-0 motion-reduce:animate-none'
                onInteractOutside={(event) => {
                  if (videoOpen) event.preventDefault();
                }}
              >
                {card}
              </PopoverContent>
            </Popover>
          </SidebarMenuItem>
        </SidebarMenu>
      ) : (
        card
      )}

      {videoId && (
        <DialogContent
          showCloseButton={false}
          aria-describedby={undefined}
          className='gap-0 overflow-hidden p-0 motion-reduce:animate-none sm:max-w-3xl'
        >
          <DialogHeader className='flex-row items-center justify-between gap-2 px-4 py-1 text-left'>
            <DialogTitle className='line-clamp-2 text-base leading-snug wrap-anywhere'>
              {update.title}
            </DialogTitle>
            <DialogClose asChild>
              <button
                type='button'
                aria-label={closeLabel}
                className='text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring grid size-11 shrink-0 cursor-pointer place-items-center rounded-md focus-visible:ring-2 focus-visible:outline-hidden'
              >
                <IconX aria-hidden='true' className='size-5' />
              </button>
            </DialogClose>
          </DialogHeader>
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${videoId}`}
            title={update.title}
            allow='encrypted-media; picture-in-picture; fullscreen'
            allowFullScreen
            referrerPolicy='strict-origin-when-cross-origin'
            className='aspect-video max-h-[calc(100dvh-6rem)] w-full bg-black'
          />
        </DialogContent>
      )}
    </Dialog>
  );
}
