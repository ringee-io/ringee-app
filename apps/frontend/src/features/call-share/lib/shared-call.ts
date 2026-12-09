import type {
  CallShareSettings,
  SharedCallView,
  SharedSpeaker,
  SharedTranscriptLine
} from '../types';

/** What a new link shows when nothing else was chosen. */
export const DEFAULT_SHARE_SETTINGS: CallShareSettings = {
  showRecording: true,
  showTranscript: true,
  showOutcome: true,
  showContact: true,
  showAgent: true,
  showNotes: false,
  showPhones: false,
  allowDownload: false,
  expiresInDays: null
};

/** 4:58 — minutes and seconds. */
export function clock(seconds: number | null | undefined): string {
  const total = Math.max(0, Math.floor(seconds ?? 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** "AR" for Alex Rivera; "" when there is no name to take them from. */
export function initialsOf(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const first = words[0]!.charAt(0);
  const last = words.length > 1 ? words[words.length - 1]!.charAt(0) : '';
  return `${first}${last}`.toUpperCase();
}

export function firstNameOf(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? '';
}

/** The line being said at `t`: the last one that started by then. */
export function lineAt(lines: SharedTranscriptLine[], t: number): number {
  let index = -1;
  for (let i = 0; i < lines.length; i++) {
    const at = lines[i]!.at;
    if (at === null || at > t) break;
    index = i;
  }
  return index;
}

/** Which details a page has to show, after its settings and what exists. */
export function pageTitleKey(view: {
  contactName: string | null;
  recording: boolean;
}): 'callWith' | 'callRecording' | 'callTranscript' {
  if (view.contactName) return 'callWith';
  return view.recording ? 'callRecording' : 'callTranscript';
}

export interface WaveBar {
  x: number;
  height: number;
  speaker: SharedSpeaker;
}

/** A stable pseudo-random number in [0, 1) for bar `i`. */
function noise(i: number): number {
  return Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
}

/**
 * The recording's waveform, drawn from the transcript: tall where someone is
 * speaking, in their colour, low in the silences. Without timing (or without
 * a transcript) the bars only suggest audio, in one neutral colour.
 */
export function waveBars(
  lines: SharedTranscriptLine[],
  duration: number,
  timed: boolean,
  count = 150,
  width = 600,
  height = 56
): WaveBar[] {
  const bars: WaveBar[] = [];
  const usable = timed && duration > 0 && lines.length > 0;
  for (let i = 0; i < count; i++) {
    const r = noise(i);
    const r2 = Math.abs(Math.sin(i * 0.9) + Math.sin(i * 0.31)) / 2;
    let amplitude = 0.3 + 0.6 * (0.55 * r + 0.45 * r2);
    let speaker: SharedSpeaker = 'unknown';
    if (usable) {
      const t = ((i + 0.5) / count) * duration;
      const k = Math.max(0, lineAt(lines, t));
      const line = lines[k]!;
      const next = lines[k + 1];
      const start = line.at ?? 0;
      const end = Math.min(
        next?.at != null ? next.at - 0.8 : start + 4,
        start + 30
      );
      speaker = line.speaker;
      amplitude =
        t >= start && t < end
          ? 0.24 + 0.76 * (0.55 * r + 0.45 * r2)
          : 0.05 + 0.05 * r;
    }
    const h = Math.max(3, amplitude * (height - 6));
    bars.push({ x: (i + 0.5) * (width / count), height: h, speaker });
  }
  return bars;
}

/** One SVG path per speaker, each a run of vertical strokes. */
export function wavePaths(
  bars: WaveBar[],
  height = 56
): Record<SharedSpeaker, string> {
  const paths: Record<SharedSpeaker, string> = {
    agent: '',
    contact: '',
    unknown: ''
  };
  for (const bar of bars) {
    const y = (height - bar.height) / 2;
    paths[bar.speaker] +=
      `M${bar.x.toFixed(1)} ${y.toFixed(1)}V${(y + bar.height).toFixed(1)}`;
  }
  return paths;
}

/** The view a page would show with `settings`, from the all-on preview. */
export function applySettings(
  preview: SharedCallView,
  settings: CallShareSettings
): SharedCallView {
  return {
    ...preview,
    agent: settings.showAgent ? preview.agent : null,
    contact: settings.showContact ? preview.contact : null,
    outcome: settings.showOutcome ? preview.outcome : null,
    notes: settings.showNotes ? preview.notes : null,
    phones: settings.showPhones ? preview.phones : null,
    recording:
      settings.showRecording && preview.recording
        ? { ...preview.recording, downloadable: settings.allowDownload }
        : null,
    transcript: settings.showTranscript ? preview.transcript : null
  };
}

/** The link shown without its scheme: ringee.io/c/… */
export function displayUrl(url: string | null): string {
  return url ? url.replace(/^https?:\/\//, '') : '';
}
