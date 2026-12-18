'use client';

import Image from 'next/image';
import { useState } from 'react';
import { Play } from 'lucide-react';
import poster from '../../../../public/landing-v2/tour-poster.webp';
import s from './landing.module.css';

const TOUR_URL =
  'https://app.supademo.com/embed/cmxsv4xya0bs1qmigl1kg5cwy?embed_v=2';

export function InteractiveTour({
  title,
  label
}: {
  title: string;
  label: string;
}) {
  const [started, setStarted] = useState(false);

  return (
    <div className={s.tourFrame}>
      {started ? (
        <iframe
          ref={(frame) => frame?.focus({ preventScroll: true })}
          src={TOUR_URL}
          title={title}
          allow='fullscreen'
          allowFullScreen
        />
      ) : (
        <a
          className={s.tourPoster}
          href={TOUR_URL}
          onClick={(event) => {
            if (
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey
            )
              return;
            event.preventDefault();
            setStarted(true);
          }}
        >
          <Image
            src={poster}
            alt=''
            fill
            loading='eager'
            sizes='(max-width: 900px) calc(100vw - 34px), (max-width: 1202px) calc(100vw - 66px), 1136px'
          />
          <span className={s.tourPlay}>
            <Play className={s.ic} aria-hidden />
            {label}
          </span>
        </a>
      )}
    </div>
  );
}
