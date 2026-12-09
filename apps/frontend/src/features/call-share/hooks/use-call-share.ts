'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useCallShareApi } from '../api';
import type { CallShareState } from '../types';

export type CallShareStatus = 'loading' | 'ready' | 'error';

/**
 * A call's sharing state, loaded when its detail opens so the header can say
 * "Shared" while a link is live. The dialog reads and replaces the same state.
 */
export function useCallShare(callId: string) {
  const api = useCallShareApi();
  const [state, setState] = useState<CallShareState | null>(null);
  const [status, setStatus] = useState<CallShareStatus>('loading');
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setStatus('loading');
    try {
      const next = await api.get(callId);
      if (id !== request.current) return;
      setState(next);
      setStatus('ready');
    } catch {
      if (id === request.current) setStatus('error');
    }
  }, [api, callId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Takes a state the API answered with, dropping any load still in flight. */
  const accept = useCallback((next: CallShareState) => {
    request.current++;
    setState(next);
    setStatus('ready');
  }, []);

  return { state, status, reload: load, accept, api };
}

export type CallShare = ReturnType<typeof useCallShare>;
