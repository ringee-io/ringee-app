import type { CallOutcome } from "@ringee/database";
import type { CallShareExpiryDays } from "@ringee/platform";

/** What a shared call's page shows, and for how long (CALL-017). */
export interface CallShareSettings {
  showRecording: boolean;
  showTranscript: boolean;
  showOutcome: boolean;
  showContact: boolean;
  showAgent: boolean;
  showNotes: boolean;
  showPhones: boolean;
  allowDownload: boolean;
  /** 7 or 30 days from when it was set; null never expires. */
  expiresInDays: CallShareExpiryDays | null;
}

/** A change to a link's settings: only what it names changes. */
export type CallShareSettingsPatch = Partial<CallShareSettings>;

/** A call's live link, as the people who may manage the call see it. */
export interface CallShareLinkView {
  /**
   * The public URL. Null only when the stored token cannot be read back —
   * the link still opens, but it has to be revoked and made again to copy.
   */
  url: string | null;
  settings: CallShareSettings;
  expiresAt: Date | null;
  viewCount: number;
  lastViewedAt: Date | null;
  createdAt: Date;
}

/** Everything the share dialog needs about one call. */
export interface CallShareState {
  /** The live link, or null when there is none (never made, revoked or expired). */
  link: CallShareLinkView | null;
  /** What the call's last link chose, the starting point of a new one. */
  lastSettings: CallShareSettings | null;
  /** What this call has to share. */
  available: { recording: boolean; transcript: boolean };
  /**
   * The page with every detail turned on, and only its first transcript
   * line: what the dialog describes and previews. Its viewer may already read
   * all of it — they manage the call.
   */
  preview: SharedCallView;
}

/** Who said a transcript line, as the page names them. */
export type SharedSpeaker = "agent" | "contact" | "unknown";

export interface SharedTranscriptLine {
  /** Seconds into the recording; null when the transcript has no timing. */
  at: number | null;
  speaker: SharedSpeaker;
  text: string;
}

/** What follows from the call: the meeting it booked or the callback. */
export interface SharedNextStep {
  kind: "meeting" | "callback";
  title: string | null;
  at: Date;
}

/**
 * The public page of a shared call (CALL-017): only what its link allows.
 * No id of any kind, no cost, no routing — a field that is not here is never
 * shared, whatever the link says.
 */
export interface SharedCallView {
  call: {
    /** When the conversation happened. */
    at: Date;
    direction: "inbound" | "outbound";
    durationSeconds: number | null;
  };
  /** The organization's name; null in a personal workspace. */
  workspaceName: string | null;
  /** The person (or AI voice agent) on Ringee's side; null when hidden. */
  agent: { name: string; ai: boolean } | null;
  /** The other side; null when hidden. */
  contact: { name: string | null; company: string | null } | null;
  outcome: {
    code: CallOutcome;
    /** The workspace's own name for it ("Demo booked"), when one was picked. */
    label: string | null;
    nextStep: SharedNextStep | null;
  } | null;
  notes: string | null;
  /** International numbers only: a SIP address is routing, never shared. */
  phones: { from: string | null; to: string | null } | null;
  recording: { durationSeconds: number | null; downloadable: boolean } | null;
  transcript: {
    language: string | null;
    /** Every line carries its moment, so the page can follow the audio. */
    timed: boolean;
    lines: SharedTranscriptLine[];
  } | null;
}

/** The recording of a shared call, ready to stream to its viewer. */
export interface SharedCallAudio {
  /** 200, or 206 for a range. */
  status: number;
  body: ReadableStream<Uint8Array>;
  contentLength: string | null;
  contentRange: string | null;
  /** Set when the viewer asked to download and the link allows it. */
  fileName: string | null;
}
