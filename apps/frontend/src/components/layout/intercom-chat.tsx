'use client';

import { useEffect } from 'react';
import Intercom, {
  boot,
  hide,
  show,
  shutdown,
  update
} from '@intercom/messenger-js-sdk';
import { getIntercomAppId } from './intercom-config';

export type IntercomUser = {
  id: string;
  name?: string | null;
  email?: string | null;
  /** Sign-up date. */
  createdAt?: Date | null;
};

/**
 * Identity the messenger was last booted with, shared across mounts so a
 * client-side navigation between layouts can tell when the person changed.
 * `undefined` means the widget has not been loaded on this page yet.
 */
let bootedUserId: string | null | undefined;

/**
 * Loads the Intercom messenger when `NEXT_PUBLIC_INTERCOM_APP_ID` is set, and
 * renders nothing otherwise. Pass `user` to identify a signed-in person; omit
 * it for anonymous visitors.
 */
export function IntercomChat({
  user,
  openOnMount = false
}: {
  user?: IntercomUser | null;
  openOnMount?: boolean;
}) {
  const userId = user?.id ?? null;
  const name = user?.name ?? undefined;
  const email = user?.email ?? undefined;
  const createdAt = user?.createdAt
    ? Math.floor(user.createdAt.getTime() / 1000)
    : undefined;

  useEffect(() => {
    const appId = getIntercomAppId();
    if (!appId) return;

    const settings = {
      app_id: appId,
      hide_default_launcher: false,
      ...(userId ? { user_id: userId, name, email, created_at: createdAt } : {})
    };

    if (bootedUserId === undefined) {
      Intercom(settings);
    } else if (bootedUserId !== null && bootedUserId !== userId) {
      // Signed out or switched accounts: end the previous person's session so
      // their conversations do not carry over to whoever uses the browser next.
      shutdown();
      boot(settings);
    } else {
      // Same person, or an anonymous visitor who just signed in — Intercom
      // merges the visitor's conversation into the identified user.
      update(settings);
    }
    bootedUserId = userId;
    if (openOnMount) show();

    return () => {
      hide();
      update({ hide_default_launcher: true });
    };
  }, [userId, name, email, createdAt, openOnMount]);

  return null;
}

/** Opens the messenger. Returns false when Intercom is not available. */
export function openIntercomChat(): boolean {
  const appId = getIntercomAppId();
  if (!appId) return false;

  // Opened before <IntercomChat> booted the widget: boot it anonymously now,
  // and the component identifies the user when its effect runs.
  if (bootedUserId === undefined) {
    Intercom({ app_id: appId });
    bootedUserId = null;
  }
  show();
  return true;
}
