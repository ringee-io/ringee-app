'use client';

import { useFCM } from '@ringee/frontend-shared/hooks/use.fcm';
import { useEffect } from 'react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import AppSidebar from './app-sidebar';
import { useAnalytics } from '@ringee/frontend-shared/hooks/use.analytics';
import { useAnalyticsIdentity } from '@ringee/frontend-shared/hooks/use.analytics-identity';
import { CallQueuePanel } from '@/features/calls/components/call.queue.panel';
import { useTelnyxClient } from '@/features/calls/hooks/use.telnyx';
import { useIncomingCallToasts } from '@/features/calls/hooks/use.incoming.calls';
import { ShowActiveCall } from '@/features/calls/components/show.active.call';
import { DncPromptDialog } from '@/features/calls/components/dnc-prompt-dialog';
import { PublicNumberPromptDialog } from '@/features/calls/components/public-number-prompt-dialog';
import { useNotifications } from '@/features/calls/hooks/use.notifications';
import { useListeners } from '@/features/calls/hooks/use.listeners';
import { SettingsDialog } from '@/features/settings';
import { CreateOrganizationDialog } from '@/features/organizations/components/create-organization-dialog';

export default function AppMainSidebar({ useMock }: any) {
  useAnalytics({
    topLevel: true
  });
  // The PostHog identity and workspace group of this session (Stage 4B).
  useAnalyticsIdentity();

  if (!useMock) {
    const api = useApi();
    const { token } = useFCM();

    useEffect(() => {
      if (token) {
        api.patch('/user/fcm-token', { fcmToken: token }).catch(console.error);
      }
    }, [token]);

    useTelnyxClient();
    useIncomingCallToasts();
    useNotifications();
    useListeners();
  }

  return (
    <>
      {!useMock ? <CallQueuePanel /> : null}
      {!useMock ? <ShowActiveCall /> : null}
      {/* The Do Not Call confirmation every dial surface shares (`useDial`). */}
      {!useMock ? <DncPromptDialog /> : null}
      {/* Likewise the warning before a call from the shared public number. */}
      {!useMock ? <PublicNumberPromptDialog /> : null}
      {/* One instance for the whole dashboard — the sidebar user menu and the
          ⇧⌘, shortcut both drive it through the settings dialog store. */}
      {!useMock ? <SettingsDialog /> : null}
      {/* Likewise for creating an organization, which also opens by itself on
          the way back from paying for the plan. */}
      {!useMock ? <CreateOrganizationDialog /> : null}

      <AppSidebar useMock={useMock} />
    </>
  );
}
