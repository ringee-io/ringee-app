'use client';

import { useAuth } from '@clerk/nextjs';
import { useAccess } from '../hooks/use-access';
import { Dock } from './dock';

/** Nothing of one workspace is on screen, or in memory, in another. */
export function Assistant() {
  const { isLoaded, userId, orgId } = useAuth();
  if (!isLoaded || !userId) return null;
  const workspace = `${userId}:${orgId ?? 'personal'}`;
  return <InWorkspace key={workspace} workspace={workspace} />;
}

function InWorkspace({ workspace }: { workspace: string }) {
  const { access, check, ranOut } = useAccess();
  return access?.available ? (
    <Dock
      workspace={workspace}
      access={access}
      checkAccess={check}
      onOutOfCredit={ranOut}
    />
  ) : null;
}
