/**
 * Shared calls (CALL-017), as the API sends them. Mirrors `CallShareState` and
 * `SharedCallView` in `@ringee/services` (call-share.types.ts), with dates as
 * the ISO strings JSON delivers.
 */

import type { CallOutcome } from '@/features/call-detail/types';

export type ShareExpiryDays = 7 | 30;

export interface CallShareSettings {
  showRecording: boolean;
  showTranscript: boolean;
  showOutcome: boolean;
  showContact: boolean;
  showAgent: boolean;
  showNotes: boolean;
  showPhones: boolean;
  allowDownload: boolean;
  expiresInDays: ShareExpiryDays | null;
}

export type ShareToggle = Exclude<keyof CallShareSettings, 'expiresInDays'>;

export interface CallShareLinkView {
  /** Null only when the link's token can no longer be read back. */
  url: string | null;
  settings: CallShareSettings;
  expiresAt: string | null;
  viewCount: number;
  lastViewedAt: string | null;
  createdAt: string;
}

export type SharedSpeaker = 'agent' | 'contact' | 'unknown';

export interface SharedTranscriptLine {
  /** Seconds into the recording; null when the transcript has no timing. */
  at: number | null;
  speaker: SharedSpeaker;
  text: string;
}

export interface SharedNextStep {
  kind: 'meeting' | 'callback';
  title: string | null;
  at: string;
}

/** The public page of a shared call: only what its link allows. */
export interface SharedCallView {
  call: {
    at: string;
    direction: 'inbound' | 'outbound';
    durationSeconds: number | null;
  };
  workspaceName: string | null;
  agent: { name: string; ai: boolean } | null;
  contact: { name: string | null; company: string | null } | null;
  outcome: {
    code: CallOutcome;
    label: string | null;
    nextStep: SharedNextStep | null;
  } | null;
  notes: string | null;
  phones: { from: string | null; to: string | null } | null;
  recording: { durationSeconds: number | null; downloadable: boolean } | null;
  transcript: {
    language: string | null;
    timed: boolean;
    lines: SharedTranscriptLine[];
  } | null;
}

/** Everything the share dialog needs about one call. */
export interface CallShareState {
  link: CallShareLinkView | null;
  lastSettings: CallShareSettings | null;
  available: { recording: boolean; transcript: boolean };
  /** The page with every detail on and one transcript line. */
  preview: SharedCallView;
}
