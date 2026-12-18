'use client';

import type { CSSProperties } from 'react';
import { cx } from './copy';
import { RINGEE_NAME_GLYPHS, RINGEE_NAME_VIEW_BOX } from './logo';
import { useSeen } from './shell';
import s from './landing.module.css';

/**
 * The signature under the closing invitation: the logo as wide as the frame,
 * in an emerald gradient that fades into the footer. Each glyph rises 16 px
 * once a quarter of it is on screen. Decoration only.
 */
export function Wordmark() {
  const [ref, seen] = useSeen<HTMLDivElement>(0.25);
  const { width, height } = RINGEE_NAME_VIEW_BOX;
  return (
    <div ref={ref} className={cx(s.wm, seen && s.rise)} aria-hidden>
      <svg viewBox={`0 0 ${width} ${height}`} focusable='false'>
        <defs>
          <linearGradient
            id='landing-wordmark-fill'
            gradientUnits='userSpaceOnUse'
            x1='0'
            y1='0'
            x2='0'
            y2={Math.round(height * 0.76)}
          >
            <stop offset='0' className={s.wmTop} />
            <stop offset='0.55' className={s.wmMid} />
            <stop offset='1' className={s.wmEnd} />
          </linearGradient>
        </defs>
        {RINGEE_NAME_GLYPHS.map((d, index) => (
          <path
            key={index}
            d={d}
            fill='url(#landing-wordmark-fill)'
            fillRule='evenodd'
            className={s.wmG}
            style={{ '--i': index } as CSSProperties}
          />
        ))}
      </svg>
    </div>
  );
}
