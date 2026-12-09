import {
  CallbackStatus,
  MeetingStatus,
  TranscriptionSource,
  TranscriptionStatus,
  type CallShareDetail,
  type CallShareLinkSettings,
} from "@ringee/database";
import {
  CALL_SHARE_EXPIRY_DAYS,
  isSpeechToTextTranscript,
  type CallShareExpiryDays,
} from "@ringee/platform";
import type {
  CallShareSettings,
  SharedCallView,
  SharedNextStep,
  SharedSpeaker,
  SharedTranscriptLine,
} from "./call-share.types";

/**
 * The page a shared call opens to, built from the call and what its link
 * allows (CALL-017). Pure: everything here is decided from its arguments, so
 * what a link exposes can be read — and tested — in one place.
 */

/** What a new link shows when nothing else was chosen (the design's defaults). */
export const DEFAULT_SHARE_SETTINGS: CallShareSettings = {
  showRecording: true,
  showTranscript: true,
  showOutcome: true,
  showContact: true,
  showAgent: true,
  showNotes: false,
  showPhones: false,
  allowDownload: false,
  expiresInDays: null,
};

/** The most lines, and the longest line, a shared transcript carries. */
const MAX_TRANSCRIPT_LINES = 3_000;
const MAX_LINE_CHARS = 4_000;
const MAX_NOTES_CHARS = 4_000;

const DAY_MS = 24 * 60 * 60 * 1000;

export function settingsOf(link: CallShareLinkSettings): CallShareSettings {
  return {
    showRecording: link.showRecording,
    showTranscript: link.showTranscript,
    showOutcome: link.showOutcome,
    showContact: link.showContact,
    showAgent: link.showAgent,
    showNotes: link.showNotes,
    showPhones: link.showPhones,
    allowDownload: link.allowDownload,
    expiresInDays: asExpiryDays(link.expiresInDays),
  };
}

function asExpiryDays(value: number | null): CallShareExpiryDays | null {
  return (CALL_SHARE_EXPIRY_DAYS as readonly number[]).includes(value ?? -1)
    ? (value as CallShareExpiryDays)
    : null;
}

/** When a link set to `days` now stops opening; null never. */
export function expiryFrom(
  days: CallShareExpiryDays | null,
  now: Date,
): Date | null {
  return days ? new Date(now.getTime() + days * DAY_MS) : null;
}

/** Opens today: not revoked, not past its expiry. */
export function isLinkLive(
  link: { revokedAt: Date | null; expiresAt: Date | null },
  now: Date,
): boolean {
  return !link.revokedAt && (!link.expiresAt || link.expiresAt > now);
}

/** The mp3 a shared recording plays: the public copy (REC-001). */
export function sharedRecordingUrl(call: CallShareDetail): string | null {
  return call.publicRecordings[0]?.url ?? null;
}

/** What this call has to share: a recording, a finished transcript. */
export function shareAvailability(call: CallShareDetail): {
  recording: boolean;
  transcript: boolean;
} {
  return {
    recording: !!sharedRecordingUrl(call),
    transcript: !!pickTranscript(call),
  };
}

/** A link must have something to play or read. */
export function hasSomethingToShare(
  settings: Pick<CallShareSettings, "showRecording" | "showTranscript">,
  available: { recording: boolean; transcript: boolean },
): boolean {
  return (
    (settings.showRecording && available.recording) ||
    (settings.showTranscript && available.transcript)
  );
}

export function isInboundDirection(direction: string | null): boolean {
  return direction === "inbound" || direction === "incoming";
}

function nameOf(
  person: {
    name?: string | null;
    fullName?: string | null;
    firstName?: string | null;
    lastName?: string | null;
  } | null,
): string | null {
  if (!person) return null;
  const name =
    person.name?.trim() ||
    person.fullName?.trim() ||
    [person.firstName, person.lastName]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(" ");
  return name || null;
}

/** The person — or AI voice agent — on Ringee's side of the call. */
export function agentOf(
  call: CallShareDetail,
): { name: string; ai: boolean } | null {
  const agentName = call.aiVoiceAgentCall?.agent?.name?.trim();
  if (agentName) return { name: agentName, ai: true };
  const person = nameOf(call.user);
  return person ? { name: person, ai: false } : null;
}

/**
 * The transcript a shared call shows, chosen the way the transcript screen
 * chooses it — a finished post-call transcript over a finished live one — and
 * only a finished one: a page never shows text still being written.
 */
function pickTranscript(call: CallShareDetail) {
  const finished = (source: TranscriptionSource) =>
    call.callTranscriptions.find(
      (t) =>
        t.source === source &&
        t.status === TranscriptionStatus.completed &&
        t.segments.some((segment) => segment.text.trim().length > 0),
    );
  return (
    finished(TranscriptionSource.recording) ??
    finished(TranscriptionSource.realtime) ??
    null
  );
}

/**
 * Who said a line.
 *
 * - A voice provider's own transcript (an AI agent call) is labelled by
 *   construction: `outbound` is Ringee's end, `inbound` the person.
 * - A live stream listens on the call's own leg, and `inbound` is what that
 *   leg's party says: the agent's browser on an outbound call, the caller on
 *   an inbound one.
 * - Diarization numbers voices in the order they first speak: on an outbound
 *   call that is whoever picked up, on an inbound call whoever answered it.
 */
export function speakerRole(
  segment: { track: string | null; speaker: number | null },
  how: { inbound: boolean; providerTranscript: boolean },
): SharedSpeaker {
  if (segment.track === "inbound" || segment.track === "outbound") {
    if (how.providerTranscript) {
      return segment.track === "outbound" ? "agent" : "contact";
    }
    const legParty = segment.track === "inbound";
    return legParty === !how.inbound ? "agent" : "contact";
  }
  if (typeof segment.speaker === "number") {
    const spokeFirst = segment.speaker === 0;
    return spokeFirst === how.inbound ? "agent" : "contact";
  }
  return "unknown";
}

/** The call's transcript as the page reads it: who said what, and when. */
export function sharedTranscript(
  call: CallShareDetail,
): SharedCallView["transcript"] {
  const transcript = pickTranscript(call);
  if (!transcript) return null;

  const providerTranscript =
    transcript.source === TranscriptionSource.realtime &&
    !isSpeechToTextTranscript(transcript.provider);
  const how = {
    inbound: isInboundDirection(call.direction),
    providerTranscript,
  };

  // A live stream counts from when it started; the recording, from when the
  // call was answered. A stream started later is moved onto the recording's
  // clock. A provider's transcript has no timing at all.
  const offsetSeconds =
    transcript.source === TranscriptionSource.realtime &&
    transcript.startedAt &&
    call.answeredAt
      ? Math.max(
          0,
          (transcript.startedAt.getTime() - call.answeredAt.getTime()) / 1000,
        )
      : 0;

  const lines: SharedTranscriptLine[] = [];
  for (const segment of transcript.segments) {
    if (lines.length >= MAX_TRANSCRIPT_LINES) break;
    const text = segment.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const at =
      providerTranscript || typeof segment.startMs !== "number"
        ? null
        : Math.round((segment.startMs / 1000 + offsetSeconds) * 10) / 10;
    lines.push({
      at,
      speaker: speakerRole(segment, how),
      text: text.slice(0, MAX_LINE_CHARS),
    });
  }
  if (lines.length === 0) return null;

  return {
    language: transcript.language?.trim() || null,
    timed: lines.every((line) => line.at !== null),
    lines,
  };
}

/** The meeting the call booked, else the callback it scheduled. */
export function nextStepOf(call: CallShareDetail): SharedNextStep | null {
  const meeting = call.meetings.find(
    (m) =>
      m.status === MeetingStatus.scheduled ||
      m.status === MeetingStatus.completed,
  );
  if (meeting) {
    return {
      kind: "meeting",
      title: meeting.title?.trim() || null,
      at: meeting.scheduledAt,
    };
  }
  const callback = call.callbacks.find(
    (c) => c.status !== CallbackStatus.cancelled,
  );
  return callback
    ? { kind: "callback", title: null, at: callback.scheduledAt }
    : null;
}

/**
 * A phone number fit to share: an international number and nothing else. A
 * SIP address names a carrier or a desk phone — routing, which is never
 * shared.
 */
export function sharedPhone(value: string | null | undefined): string | null {
  const number = value?.trim() ?? "";
  return /^\+?[1-9]\d{5,14}$/.test(number) ? number : null;
}

/** The public page of the call, with only what `settings` allows. */
export function buildSharedCallView(
  call: CallShareDetail,
  settings: CallShareSettings,
): SharedCallView {
  const contactName = nameOf(call.contact);
  const company = call.contact?.company?.trim() || null;
  const agent = agentOf(call);
  const recordingUrl = sharedRecordingUrl(call);
  const completedRecording = call.recordings.find(
    (r) => r.status === "completed" && r.durationSec,
  );
  const from = sharedPhone(call.fromNumber);
  const to = sharedPhone(call.toNumber);
  const notes = call.outcomeNote?.trim();

  return {
    call: {
      at: call.answeredAt ?? call.startedAt ?? call.createdAt,
      direction: isInboundDirection(call.direction) ? "inbound" : "outbound",
      durationSeconds: call.durationSeconds,
    },
    workspaceName: call.organization?.name?.trim() || null,
    agent: settings.showAgent ? agent : null,
    contact:
      settings.showContact && (contactName || company)
        ? { name: contactName, company }
        : null,
    outcome:
      settings.showOutcome && call.outcome
        ? {
            code: call.outcome,
            label: call.dispositionName?.trim() || null,
            nextStep: nextStepOf(call),
          }
        : null,
    notes: settings.showNotes && notes ? notes.slice(0, MAX_NOTES_CHARS) : null,
    phones: settings.showPhones && (from || to) ? { from, to } : null,
    recording:
      settings.showRecording && recordingUrl
        ? {
            durationSeconds:
              completedRecording?.durationSec ?? call.durationSeconds,
            downloadable: settings.allowDownload,
          }
        : null,
    transcript: settings.showTranscript ? sharedTranscript(call) : null,
  };
}

/** The name a downloaded recording is saved under. ASCII only: a header carries it. */
export function sharedRecordingFileName(
  call: CallShareDetail,
  settings: Pick<CallShareSettings, "showContact">,
): string {
  const at = call.answeredAt ?? call.startedAt ?? call.createdAt;
  const day = at.toISOString().slice(0, 10);
  const who = settings.showContact
    ? (nameOf(call.contact) ?? "")
        .normalize("NFKD")
        .replace(/[^\x20-\x7e]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40)
    : "";
  return `call-${who ? `${who}-` : ""}${day}.mp3`;
}
