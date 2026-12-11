import type { CallSession, DNCEntry, Meeting, Tag } from "@ringee/database";
import type { ContactListView, DispositionService } from "@ringee/services";

export function toTagView({ id, name, color }: Tag) {
  return { id, name, color };
}

export function toDispositionView(
  disposition: Awaited<ReturnType<DispositionService["listActive"]>>[number],
) {
  return {
    id: disposition.id,
    name: disposition.label,
    description: disposition.description,
    canonicalOutcome: disposition.canonicalOutcome,
    color: disposition.color,
    isDefault: disposition.isDefault,
  };
}

export function toDncView({
  id,
  phoneNumber,
  reason,
  source,
  createdAt,
}: DNCEntry) {
  return { id, phoneNumber, reason, source, addedAt: createdAt };
}

export function toDncCheck(phoneNumber: string, entry: DNCEntry | null) {
  return {
    phoneNumber,
    isOnDNC: entry !== null,
    reason: entry?.reason ?? null,
    source: entry?.source ?? null,
    addedAt: entry?.createdAt ?? null,
  };
}

export function toContactListView(list: ContactListView) {
  return {
    id: list.id,
    name: list.name,
    description: list.description,
    contactCount: list.contactCount,
    createdAt: list.createdAt,
    updatedAt: list.updatedAt,
  };
}

export function toMeetingState(meeting: Meeting) {
  return {
    meetingId: meeting.id,
    scheduledAt: meeting.scheduledAt,
    duration: meeting.duration,
    status: meeting.status,
    calendarId: meeting.calendarId,
    externalSyncStatus: meeting.externalSyncStatus,
  };
}

export function toMeetingView(meeting: Meeting) {
  return {
    ...toMeetingState(meeting),
    title: meeting.title,
    contactId: meeting.contactId,
    location: meeting.location,
    notes: meeting.notes,
    createdAt: meeting.createdAt,
  };
}

export function toCallSessionView(session: CallSession) {
  return {
    callSessionId: session.id,
    title: session.title,
    status: session.status,
    campaignId: session.campaignId,
    callsCompleted: session.callsCompleted,
    expiresAt: session.expiresAt,
    createdAt: session.createdAt,
  };
}
