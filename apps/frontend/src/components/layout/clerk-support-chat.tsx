'use client';

import { useUser } from '@clerk/nextjs';
import { CrispChat } from '@ringee/frontend-shared/components/crisp-chat';
import { getIntercomAppId, IntercomChat } from './intercom-chat';

/** Identifies the visitor to Intercom once Clerk has loaded. */
export function ClerkSupportChat() {
  const { user, isLoaded } = useUser();

  if (!getIntercomAppId()) return <CrispChat />;

  return (
    <IntercomChat
      user={
        isLoaded && user
          ? {
              id: user.id,
              name: user.fullName,
              email: user.primaryEmailAddress?.emailAddress,
              createdAt: user.createdAt
            }
          : null
      }
    />
  );
}
