import { RINGEE_LOGO_GLYPHS } from '../components/ringee-logo';

/** The mark and "Ringee", without ".io": the first seven glyphs of the logo. */
export const RINGEE_NAME_GLYPHS = RINGEE_LOGO_GLYPHS.slice(0, 7);
export const RINGEE_NAME_VIEW_BOX = { width: 1620, height: 501 } as const;

/** The Ringee logo in the current text colour. Decorative: its link names it. */
export function RingeeLogo() {
  return (
    <svg
      viewBox={`0 0 ${RINGEE_NAME_VIEW_BOX.width} ${RINGEE_NAME_VIEW_BOX.height}`}
      fill='currentColor'
      aria-hidden
      focusable='false'
    >
      {RINGEE_NAME_GLYPHS.map((d, index) => (
        <path key={index} d={d} fillRule='evenodd' />
      ))}
    </svg>
  );
}
