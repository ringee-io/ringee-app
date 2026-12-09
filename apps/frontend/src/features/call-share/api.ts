'use client';

import { useMemo } from 'react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import type {
  CallShareSettings,
  CallShareState,
  SharedCallView
} from './types';

/** A call's public link, as the Activities detail manages it (CALL-017). */
export function useCallShareApi() {
  const api = useApi();
  return useMemo(() => {
    const path = (callId: string) =>
      `/telephony/calls/${encodeURIComponent(callId)}/share`;
    return {
      get: (callId: string) => api.get<CallShareState>(path(callId)),
      create: (callId: string, settings: CallShareSettings) =>
        api.post<CallShareState>(path(callId), settings),
      update: (callId: string, patch: Partial<CallShareSettings>) =>
        api.patch<CallShareState>(path(callId), patch),
      revoke: (callId: string) => api.delete<CallShareState>(path(callId))
    };
  }, [api]);
}

// ── The public page ──────────────────────────────────────────────────────
// Whoever opens a shared link has no Ringee account: these are plain fetches
// authorized by the token alone, like the magic-link session page.

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000/api';

const sharedPath = (token: string) =>
  `${API_URL}/shared-calls/${encodeURIComponent(token)}`;

/** The link is gone — revoked, expired or never there; all look the same. */
export class SharedCallUnavailableError extends Error {}

export async function fetchSharedCall(token: string): Promise<SharedCallView> {
  const res = await fetch(sharedPath(token), {
    cache: 'no-store',
    credentials: 'omit'
  });
  if (res.status === 404) throw new SharedCallUnavailableError();
  if (!res.ok) throw new Error(`Shared call could not load (${res.status})`);
  return (await res.json()) as SharedCallView;
}

/** One open of the page. Best-effort: a count is never worth an error. */
export function recordSharedCallView(token: string): void {
  void fetch(`${sharedPath(token)}/views`, {
    method: 'POST',
    credentials: 'omit',
    keepalive: true
  }).catch(() => undefined);
}

export async function reportSharedCall(token: string): Promise<void> {
  const res = await fetch(`${sharedPath(token)}/report`, {
    method: 'POST',
    credentials: 'omit'
  });
  if (!res.ok) throw new Error(`Report failed (${res.status})`);
}

export const sharedCallAudioUrl = (token: string) =>
  `${sharedPath(token)}/audio`;

export const sharedCallDownloadUrl = (token: string) =>
  `${sharedPath(token)}/audio?download=1`;
