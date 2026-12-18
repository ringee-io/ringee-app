'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { MarketingTopBanner } from '../components/banner-top';
import { MARKETING_VIDEOS } from '../content/videos';
import { cx } from './copy';
import { announcePlayback, useShell } from './shell';
import s from './landing.module.css';

/** The main home's product tour, "The whole calling stack in 40 seconds". */
const VIDEO = MARKETING_VIDEOS['ringee-commercial'];

/**
 * The main site's top banner, following this page's theme. A click opens the
 * 40-second product tour in a dialog like the demo's; the player mounts only
 * while the dialog is open, so closing it stops the video.
 */
export function TopBanner() {
  const t = useTranslations('banner');
  const { theme } = useShell();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) {
      node.showModal();
      announcePlayback('video');
    } else if (!open && node.open) {
      node.close();
    }
  }, [open]);

  // The click starts it with sound; a browser that refuses gets it muted.
  useEffect(() => {
    const video = player.current;
    if (!open || !video) return;
    video.play().catch(() => {
      video.muted = true;
      void video.play().catch(() => undefined);
    });
  }, [open]);

  const query = `?v=${VIDEO.version}`;

  return (
    <>
      <MarketingTopBanner
        theme={theme}
        label={t('open')}
        onOpen={() => setOpen(true)}
      />
      <dialog
        ref={dialog}
        className={s.tour}
        aria-label={t('video')}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <button
          type='button'
          className={cx(s.btn, s.sm, s.unbig)}
          onClick={() => dialog.current?.close()}
        >
          <X className={s.ic} aria-hidden />
          {t('close')}
        </button>
        {open && (
          <div className={s.film}>
            <video
              ref={player}
              poster={`${VIDEO.src}-poster.jpg${query}`}
              controls
              playsInline
              aria-label={VIDEO.label}
            >
              <source
                src={`${VIDEO.src}-720p.mp4${query}`}
                type='video/mp4'
                media='(max-width: 767px)'
              />
              <source
                src={`${VIDEO.src}.webm${query}`}
                type='video/webm; codecs="vp9, opus"'
              />
              <source src={`${VIDEO.src}.mp4${query}`} type='video/mp4' />
            </video>
          </div>
        )}
      </dialog>
    </>
  );
}
