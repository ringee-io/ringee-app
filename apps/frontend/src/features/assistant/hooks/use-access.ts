'use client';

import { useCallback, useEffect, useState } from 'react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import type { Access } from '../types';

/**
 * Whether this workspace has the assistant, whether it can pay for a message,
 * and whether this person can add credit. The server decides all three; until
 * it answers, or when it does not, there is no bar.
 */
export function useAccess() {
  const api = useApi();
  const [access, setAccess] = useState<Access | null>(null);

  const check = useCallback(async () => {
    try {
      setAccess(await api.get<Access>('/assistant/access'));
    } catch {
      // What was known stands.
    }
  }, [api]);

  useEffect(() => {
    void check();
  }, [check]);

  /** The server has just refused a message for lack of it. */
  const ranOut = useCallback(
    () => setAccess((known) => known && { ...known, outOfCredit: true }),
    []
  );

  return { access, check, ranOut };
}
