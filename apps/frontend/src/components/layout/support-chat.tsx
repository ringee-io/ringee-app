'use client';

import { CrispChat } from '@ringee/frontend-shared/components/crisp-chat';
import { getIntercomAppId, IntercomChat } from './intercom-chat';

/**
 * Live-chat widget for pages without Clerk (marketing). Intercom wins when
 * `NEXT_PUBLIC_INTERCOM_APP_ID` is configured; otherwise Crisp, which itself
 * renders nothing without `NEXT_PUBLIC_CRISP_WEBSITE_ID`. Only one launcher is
 * ever mounted.
 */
export function SupportChat() {
  return getIntercomAppId() ? <IntercomChat /> : <CrispChat />;
}
