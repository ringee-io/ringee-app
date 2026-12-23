import {
  Building2,
  CalendarCheck,
  ClipboardList,
  FileText,
  Mic,
  Phone,
  UserPlus,
  UserRoundCheck,
  Users,
  type LucideIcon
} from 'lucide-react';

import type { Faq } from '../components/faq';
import { DOCS_HUBSPOT_URL, HUBSPOT_MARKETPLACE_URL, PRICING } from '../site';

/**
 * The HubSpot integration page. Every claim here is about the shipped adapter
 * (`packages/platform/src/crm/providers/hubspot`) and must stay true:
 * - Contacts and companies come in; calls, notes, recordings, transcripts,
 *   meetings and tasks go out. Existing records only get their empty fields
 *   filled (`hubspotContactGaps`).
 * - Contacts without a dialable phone number are not imported. Companies are,
 *   but the sync does not link them to their contacts: do not say it does.
 * - A contact joins a campaign through its `ringee_campaign` property, which
 *   holds the campaign's id (`HUBSPOT_CAMPAIGN_PROPERTIES`).
 * - AI voice agent calls are not logged by the adapter: the meetings they book
 *   are, and the n8n template logs the calls. Never claim otherwise.
 * See docs/engineering/HUBSPOT_LANDING.md.
 */
export const HUBSPOT = {
  marketplaceUrl: HUBSPOT_MARKETPLACE_URL,
  docsUrl: DOCS_HUBSPOT_URL,
  /** The n8n template that calls new HubSpot contacts and logs each call. */
  agentTemplateUrl: '/integrations/n8n#template-05-hubspot-lead-calling',
  /** HubSpot's own dialer: plan and number requirements, and when we read them. */
  nativeDialer: {
    url: 'https://knowledge.hubspot.com/calling/use-the-sales-power',
    checkedOn: '2026-12-23',
    checkedLabel: 'December 23, 2026'
  }
} as const;

export const HUBSPOT_METADATA = {
  title: 'HubSpot Dialer & Power Dialer Integration | Ringee',
  description: `Call HubSpot contacts from your browser. Calls, outcomes, notes and recordings land on the contact’s timeline. Unlimited users for $${PRICING.organization.price}/month plus usage.`
};

export type HubspotSyncItem = {
  name: string;
  detail: string;
  icon: LucideIcon;
};

/** HubSpot → Ringee. */
export const HUBSPOT_INBOUND: HubspotSyncItem[] = [
  {
    name: 'Contacts',
    detail:
      'Name, phone numbers, emails and job title. They need a phone number to come across.',
    icon: Users
  },
  {
    name: 'Companies',
    detail: 'Name, website, phone, industry and size.',
    icon: Building2
  },
  {
    name: 'Owners',
    detail: 'Each rep is matched with their HubSpot user.',
    icon: UserRoundCheck
  }
];

/** Ringee → HubSpot. */
export const HUBSPOT_OUTBOUND: HubspotSyncItem[] = [
  {
    name: 'Calls',
    detail:
      'A native HubSpot call with its direction, duration, outcome and owner.',
    icon: Phone
  },
  {
    name: 'Notes and transcripts',
    detail: 'Inside the call. The transcript is there if you transcribed it.',
    icon: FileText
  },
  {
    name: 'Recordings',
    detail: 'Attached to the contact when you allow file access.',
    icon: Mic
  },
  {
    name: 'Meetings',
    detail: 'Booked on the call by a rep or by an AI voice agent.',
    icon: CalendarCheck
  },
  {
    name: 'Tasks',
    detail: 'Sent from the contact in Ringee, with a due date.',
    icon: ClipboardList
  },
  {
    name: 'New contacts',
    detail: 'Call someone who isn’t in HubSpot and Ringee creates them.',
    icon: UserPlus
  }
];

export const HUBSPOT_STEPS: { title: string; body: string }[] = [
  {
    title: 'Open the CRM settings',
    body: 'In Ringee, go to Settings → CRM and click Connect HubSpot.'
  },
  {
    title: 'Choose the workspace',
    body: 'An organization shares one connection with the whole team. A personal workspace logs only your calls.'
  },
  {
    title: 'Approve it in HubSpot',
    body: 'Pick the account and click Connect app. You need Super Admin or App Marketplace access permissions.'
  },
  {
    title: 'Call your first contact',
    body: 'Your contacts start coming in right away. Call one, save the outcome and open the contact in HubSpot.'
  }
];

/** The app's scopes (`apps/hubspot`), in the reader's words. */
export const HUBSPOT_PERMISSIONS: {
  scope: string;
  access: string;
  use: string;
}[] = [
  {
    scope: 'Contacts',
    access: 'Read and write',
    use: 'Import contacts and log what happens on each call'
  },
  {
    scope: 'Companies',
    access: 'Read',
    use: 'Import your companies'
  },
  {
    scope: 'Owners',
    access: 'Read',
    use: 'Match each rep with their HubSpot user'
  },
  { scope: 'Lists', access: 'Optional', use: 'Show your contact lists' },
  {
    scope: 'Files',
    access: 'Optional',
    use: 'Attach recordings to the contact'
  }
];

export const HUBSPOT_FAQS: Faq[] = [
  {
    question: 'What does the Ringee integration for HubSpot do?',
    answer:
      'Ringee is a calling app listed on the HubSpot Marketplace. Your team calls its HubSpot contacts from the browser, and Ringee logs each call on the contact’s timeline with the outcome, duration, notes and recording.'
  },
  {
    question: 'Does HubSpot have its own power dialer?',
    answer: `Yes. HubSpot’s sales power dialer is available with Sales Hub Enterprise and needs a HubSpot-provided number, according to HubSpot’s documentation (checked ${HUBSPOT.nativeDialer.checkedLabel}). Ringee’s power dialer works with any HubSpot plan, including Free.`
  },
  {
    question: 'Which HubSpot plan do I need?',
    answer:
      'Any plan works, including Free. To connect the app, you need a HubSpot user with Super Admin or App Marketplace access permissions.'
  },
  {
    question: 'Can I call from inside HubSpot?',
    answer:
      'You place calls from Ringee, in the browser or the mobile apps. With the Ringee Chrome extension you can also call a phone number shown on the page you have open, such as a HubSpot record.'
  },
  {
    question: 'When does a call appear in HubSpot?',
    answer:
      'An answered call is sent when the rep saves or skips its outcome, usually within seconds. An unanswered call is sent as soon as it ends. If one fails, you can retry it from Sync History in Ringee.'
  },
  {
    question: 'Will Ringee overwrite my HubSpot data?',
    answer:
      'No. Ringee fills in empty fields on existing records and never replaces a name, email or phone number. If you call someone who isn’t in HubSpot yet, it creates the contact.'
  },
  {
    question: 'Are AI voice agent calls logged in HubSpot?',
    answer:
      'Meetings that an agent books appear in HubSpot. To log every agent call with its outcome and summary, use the ready-made n8n template, which adds the call to the HubSpot contact.'
  },
  {
    question: 'How much does the HubSpot integration cost?',
    answer: `The integration has no extra fee. ${PRICING.freelancer.name} is $${PRICING.freelancer.price}/month for one person and ${PRICING.organization.name} is $${PRICING.organization.price}/month with unlimited users. Calls, phone numbers and AI usage are billed separately.`
  }
];
