import {
  CalendarCheck,
  CalendarClock,
  MessageSquareText,
  PhoneIncoming,
  UserRoundCheck,
  Zap,
  type LucideIcon
} from 'lucide-react';

import type { Faq } from '../components/faq';
import { PRICING } from '../site';

/** Capabilities checked against npm 0.1.2; Cloud approval confirmed 2026-12-02. */
export const N8N = {
  packageName: 'n8n-nodes-ringee',
  packageVersion: '0.1.2',
  npmUrl: 'https://www.npmjs.com/package/n8n-nodes-ringee',
  repositoryUrl: 'https://github.com/ringee-io/n8n-nodes-ringee',
  // Upstream base; downloads also include reviewed local workflow fixes.
  // See docs/engineering/N8N_LANDING.md for the source/provenance checks.
  templateRevision: '8df3f2e61c917d528ea5f17019574d34f00101da',
  docsUrl: '/integrations/n8n#get-started',
  cloudDocsUrl:
    'https://docs.n8n.io/integrations/community-nodes/installation-and-management/install-verified-community-nodes/',
  selfHostedDocsUrl:
    'https://docs.n8n.io/integrations/community-nodes/installation/gui-install/',
  toolsDocsUrl:
    'https://github.com/ringee-io/n8n-nodes-ringee/blob/main/docs/ai-agent-tools.md',
  eventsDocsUrl:
    'https://github.com/ringee-io/n8n-nodes-ringee/blob/main/docs/events-and-results.md',
  templatesDocsUrl:
    'https://github.com/ringee-io/n8n-nodes-ringee/blob/main/docs/workflow-templates.md',
  // Canonical launch status, shared by the page, directory and FAQ JSON-LD.
  availability: {
    selfHosted: 'Compatible self-hosted n8n supported',
    cloud: 'Officially verified. Available on n8n Cloud.',
    detail:
      'Ringee is an officially verified n8n community node. On n8n Cloud, search for Ringee in the workflow editor and install it there; no manual npm installation is needed. If it is missing, ask your instance owner or admin to enable Verified Community Nodes in the n8n Cloud Admin Panel (Cloud console → Instance settings).',
    cloudAnswer:
      'Yes. Ringee is an officially verified community node available on n8n Cloud. Open the workflow editor, search for Ringee, select it under More from the community, install it and add it to your workflow. Installation requires an instance owner or admin; other members can use it once installed. You may need to enable Verified Community Nodes in the n8n Cloud Admin Panel (Cloud console → Instance settings). No manual npm installation is needed. Compatible self-hosted installations are also supported.'
  }
} as const;

export const N8N_METADATA = {
  title: 'n8n AI Voice Agents & Phone Call Automation | Ringee',
  description:
    'Officially verified n8n calling integration on n8n Cloud and self-hosted. Automate AI phone calls, appointment confirmations and lead qualification.'
};

/** The published node's resources. Their operations add up to its actions. */
export const N8N_CAPABILITIES = [
  {
    resource: 'AI Voice Agent',
    operations: [
      'Get',
      'Get Many',
      'Start Call',
      'Cancel Call',
      'Get Call Status',
      'Get Call Result',
      'Get Many Calls'
    ],
    description:
      'Start a call with an agent you set up in Ringee, then read its outcome.'
  },
  {
    resource: 'Contact',
    operations: [
      'Create',
      'Create or Update',
      'Get',
      'Get Many',
      'Update',
      'Delete'
    ],
    description: 'Keep Ringee contacts in step with your CRM.'
  },
  {
    resource: 'Call',
    operations: ['Get', 'Get Many', 'Create Dialer Link'],
    description: 'Read call history, or send a teammate a link to dial.'
  },
  {
    resource: 'Phone Number',
    operations: ['Get', 'Get Many'],
    description: 'See the caller numbers your AI agents can use.'
  },
  {
    resource: 'Recording',
    operations: ['Get', 'Download'],
    description: 'Fetch a call’s audio for the next step.'
  },
  {
    resource: 'Transcript',
    operations: [
      'Get',
      'Get AI Analysis',
      'Get Summary',
      'Get Extracted Information'
    ],
    description: 'Turn the conversation into fields, notes and tasks.'
  }
];

/** Ringee Trigger's events, as the node names them. */
export const N8N_EVENTS = [
  'Call Completed',
  'Call Outcome Updated',
  'Call Failed',
  'Call Missed',
  'Recording Ready',
  'Meeting Created',
  'Callback Created',
  'Note Created',
  'Do-Not-Call Entry Created'
];

export type N8nUseCase = {
  title: string;
  description: string;
  /** The repository template that does it. */
  template: string;
  icon: LucideIcon;
};

/** One job per card, each backed by a downloadable template. */
export const N8N_USE_CASES: N8nUseCase[] = [
  {
    title: 'Confirm appointments',
    description:
      'A reminders agent calls before each meeting and marks the answer on the Google Calendar event.',
    template: '01-ai-appointment-reminder',
    icon: CalendarCheck
  },
  {
    title: 'Qualify new leads',
    description:
      'Your questions, asked on a real call. Outcome, summary and sentiment land back in the sheet.',
    template: '02-automatic-lead-qualification',
    icon: UserRoundCheck
  },
  {
    title: 'Speed to lead',
    description:
      'Call a new Facebook lead while the request is fresh, then add them to HubSpot.',
    template: '04-facebook-lead-ads-ai-call',
    icon: Zap
  },
  {
    title: 'Call back missed calls',
    description:
      'Five minutes after a missed call, an AI agent calls back eligible callers.',
    template: '06-automated-missed-call-callback',
    icon: PhoneIncoming
  },
  {
    title: 'Rebook no-shows',
    description:
      'A booking agent calls and offers new times from your Ringee calendar.',
    template: '03-missed-meeting-follow-up',
    icon: CalendarClock
  },
  {
    title: 'Share every call',
    description:
      'When a recording is ready, retrieve its transcript and AI analysis, then share the summary in Slack.',
    template: '09-call-transcripts-to-slack',
    icon: MessageSquareText
  },
  {
    title: 'Automated sales follow-ups',
    description:
      'Call new HubSpot contacts with your AI voice agent, then log the summary and outcome in the CRM.',
    template: '05-hubspot-lead-calling',
    icon: UserRoundCheck
  },
  {
    title: 'AI receptionist automations',
    description:
      'Your Ringee receptionist answers inbound calls. n8n retrieves the analysis and notifies your team in Slack.',
    template: '07-ai-receptionist',
    icon: PhoneIncoming
  }
];

/** Curated descriptions of the actual files, served locally for downloads. */
export const N8N_TEMPLATES = [
  {
    id: '00-quick-start-first-ai-call',
    file: '00-quick-start-first-ai-call.json',
    title: 'Your first AI phone call',
    problem: 'See a real call and its result before building a larger system.',
    connects: ['Manual run'],
    trigger: 'Manual execution in n8n.',
    action: 'Start a configured AI voice call, wait, then retrieve the result.',
    result: 'A real phone call and its call ID, status, and available outcome.',
    requires:
      'A configured AI agent, an eligible caller number, and your own test phone.'
  },
  {
    id: '01-ai-appointment-reminder',
    file: '01-ai-appointment-reminder.json',
    title: 'AI appointment confirmation',
    problem: 'Replace manual reminder calls before scheduled meetings.',
    connects: ['Google Calendar'],
    trigger: 'A schedule checks upcoming Google Calendar events.',
    action: 'A reminders agent calls the guest and asks for confirmation.',
    result: 'The calendar event color reflects the confirmation result.',
    requires:
      'Google Calendar credentials, guest phone numbers in event descriptions, and a reminders agent.'
  },
  {
    id: '02-automatic-lead-qualification',
    file: '02-automatic-lead-qualification.json',
    title: 'AI lead qualification',
    problem:
      'Find the leads worth a sales conversation without calling each one manually.',
    connects: ['Google Sheets'],
    trigger: 'A new lead row in Google Sheets.',
    action:
      'An AI agent calls and asks your configured qualification questions.',
    result: 'Outcome, summary, and sentiment are written back to the sheet.',
    requires:
      'Google Sheets credentials, the documented sheet columns, and an agent configured to qualify leads.'
  },
  {
    id: '04-facebook-lead-ads-ai-call',
    file: '04-facebook-lead-ads-ai-call.json',
    title: 'Speed to lead from Facebook',
    problem: 'Follow up on paid inquiries while the request is fresh.',
    connects: ['Facebook Lead Ads', 'HubSpot'],
    trigger: 'A new Facebook Lead Ads lead.',
    action: 'Start an AI voice call and retrieve its result after it ends.',
    result:
      'A HubSpot contact is created or updated when the lead includes an email.',
    requires:
      'Facebook Lead Ads and HubSpot credentials, plus a form collecting phone numbers and calling consent.'
  },
  {
    id: '03-missed-meeting-follow-up',
    file: '03-missed-meeting-follow-up.json',
    title: 'Missed-meeting follow-up',
    problem: 'Give a no-show another opportunity to book.',
    connects: ['Webhook', 'HubSpot'],
    trigger:
      'An authenticated no-show webhook from your scheduling tool or CRM.',
    action: 'Wait, then call with a Ringee appointment-booking agent.',
    result: 'A newly booked meeting is logged against the HubSpot contact.',
    requires:
      'HubSpot, webhook authentication, and a booking agent with its calendar configured in Ringee. Your external tool detects the no-show.'
  },
  {
    id: '06-automated-missed-call-callback',
    file: '06-automated-missed-call-callback.json',
    title: 'Missed-call callback',
    problem: 'Recover eligible inquiries when your team cannot answer.',
    connects: ['Ringee Trigger', 'Google Sheets'],
    trigger: 'A signed Ringee Call Missed event.',
    action:
      'Wait five minutes and start an AI callback for an eligible caller.',
    result:
      'The callback, its call ID and whether it was placed or queued are logged in Google Sheets.',
    requires:
      'Google Sheets credentials, the callback-log columns, and your consent and calling-hours checks before activation.'
  },
  {
    id: '05-hubspot-lead-calling',
    file: '05-hubspot-lead-calling.json',
    title: 'HubSpot calling and CRM sync',
    problem: 'Keep lead follow-up and the CRM timeline connected.',
    connects: ['HubSpot'],
    trigger: 'A new HubSpot contact.',
    action: 'Call the contact with your AI voice agent and read the result.',
    result: 'A call activity with the summary and outcome appears in HubSpot.',
    requires:
      'HubSpot credentials and contacts with valid phone numbers and permission to be called.'
  },
  {
    id: '08-gohighlevel-lead-automation',
    file: '08-gohighlevel-lead-automation.json',
    title: 'GoHighLevel lead automation',
    problem: 'Add voice follow-up to your existing client pipelines.',
    connects: ['Webhook', 'GoHighLevel'],
    trigger: 'An authenticated webhook from a GoHighLevel workflow.',
    action: 'Call the lead and retrieve the AI result.',
    result:
      'The opportunity is kept open or marked lost according to the workflow conditions.',
    requires:
      'GoHighLevel credentials, an opportunity ID, and matching webhook authentication headers.'
  },
  {
    id: '07-ai-receptionist',
    file: '07-ai-receptionist.json',
    title: 'AI receptionist notifications',
    problem: 'Get the right team involved after an inbound inquiry.',
    connects: ['Ringee Trigger', 'Slack'],
    trigger: 'A Ringee receptionist Call Completed event.',
    action: 'Retrieve the conversation analysis from Ringee.',
    result:
      'A Slack message captures who called, their reason, urgency, and callback details.',
    requires:
      'A receptionist already assigned to a number in Ringee, Slack credentials, and a private channel.'
  },
  {
    id: '09-call-transcripts-to-slack',
    file: '09-call-transcripts-to-slack.json',
    title: 'Call transcripts and analysis to Slack',
    problem:
      'Share useful call context without asking everyone to listen to recordings.',
    connects: ['Ringee Trigger', 'Slack'],
    trigger: 'A signed Recording Ready event.',
    action: 'Retrieve the available transcript and AI summary.',
    result:
      'A summary, a short transcript excerpt and a link to the call are posted to Slack.',
    requires:
      'Recording enabled, applicable recording consent, Slack credentials, and a private channel. There is no separate Transcript Ready event.'
  },
  {
    id: '10-ai-agent-that-makes-phone-calls',
    file: '10-ai-agent-that-makes-phone-calls.json',
    title: 'An n8n AI Agent that makes calls',
    problem:
      'Let a team assistant act on requests that need a real conversation.',
    connects: ['n8n AI Agent', 'Chat model'],
    trigger: 'A chat request to a native n8n AI Agent.',
    action:
      'Use Ringee tools to find contacts, start an approved call, and read results or transcripts.',
    result:
      'The assistant returns the call ID and can retrieve the conversation outcome.',
    requires:
      'A chat-model credential and the Ringee node installed. Self-hosted n8n also needs community-tool usage enabled. Add human approval before billable calls in production.'
  },
  {
    id: 'alt-01-ai-appointment-reminder-http-request',
    file: 'alternatives/01-ai-appointment-reminder-http-request.json',
    title: 'Appointment reminder with HTTP nodes',
    problem: 'Try the Ringee API without installing a community node.',
    connects: ['Google Calendar', 'HTTP Request'],
    trigger: 'A scheduled check of upcoming Google Calendar events.',
    action:
      'Built-in HTTP Request nodes start the reminder call and later fetch its result.',
    result:
      'The appointment-reminder workflow runs without the native Ringee node.',
    requires:
      'Google Calendar, a Ringee Custom Integration key in Header Auth, and a reminders agent. An optional API alternative on Cloud or self-hosted n8n.'
  }
];

export const N8N_FAQS: Faq[] = [
  {
    question: 'What does the Ringee n8n integration do?',
    answer:
      'It connects n8n workflows to Ringee’s calling platform. The community node starts AI voice calls, manages contacts, reads call results, recordings and transcripts, and receives Ringee call events.'
  },
  {
    question: 'Can n8n make real phone calls with Ringee?',
    answer:
      'Yes. AI Voice Agent → Start Call places a real phone call through a Ringee voice agent you configured. The agent holds the conversation; n8n runs the workflow around it. Calls need an eligible caller number, credit, and permission to contact the person.'
  },
  {
    question: 'How do I install the Ringee node?',
    answer:
      'On n8n Cloud, open the workflow editor, search for Ringee and install the verified node from More from the community; no manual npm installation is needed. On compatible self-hosted n8n, an owner or admin can open Settings → Community nodes → Install and enter n8n-nodes-ringee. Create a Ringee API credential with the API key from Ringee → Integrations → Custom Integrations. The node was developed and tested on n8n 2.x.'
  },
  {
    question: 'Is Ringee available on n8n Cloud?',
    answer: N8N.availability.cloudAnswer
  },
  {
    question: 'Can I use Ringee as an n8n AI Agent tool?',
    answer:
      'Yes. Attach the installed Ringee node as a tool to a native n8n AI Agent on Cloud or compatible self-hosted n8n. Self-hosted instances also need N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true. It can find contacts, start calls, and read results; the voice conversation runs in Ringee. Deleting contacts is not available to AI tools.'
  },
  {
    question: 'Can a workflow start when a call ends?',
    answer:
      'Yes. Ringee Trigger receives signed Call Completed events for human and AI calls. The AI analysis can arrive later, so wait and then get the call result. Recording Ready carries the transcript when it exists; there is no separate Transcript Ready event.'
  },
  {
    question: 'Can I get call recordings and transcripts?',
    answer:
      'Yes, when they exist and your workspace can access them. Recording supports Get and Download; Transcript returns the text, AI analysis, summary, and extracted fields. Follow recording-consent requirements.'
  },
  {
    question: 'Can Ringee confirm and book appointments?',
    answer:
      'Yes, through Ringee voice agents. Reminder agents ask for confirmation; booking agents check their Ringee calendar and book an agreed time. n8n starts the call and can react to Meeting Created. The node itself does not manage calendars or bookings.'
  },
  {
    question: 'Can I connect my CRM through n8n?',
    answer:
      'Yes. Combine Ringee’s contact operations and call events with your CRM’s n8n nodes. The templates include HubSpot and GoHighLevel workflows; set up and test your own credentials and field mappings. For calls your team makes, Ringee also has a native HubSpot integration.'
  },
  {
    question: 'Can I use my own phone numbers or carrier?',
    answer:
      'On Organization, you can connect an existing carrier or PBX to Ringee as a SIP extension, set up in Ringee. The node lists the caller numbers available to AI agents; a connected SIP number is not automatically an eligible AI caller ID.'
  },
  {
    question: 'Which Ringee plan do I need?',
    answer: `The free ${PRICING.freelancer.name} plan covers human calling, AI voice agents, contacts, call history, and integrations for one person. ${PRICING.organization.name} is $${PRICING.organization.price}/month per organization, with unlimited members, calling campaigns and no per-user fees.`
  },
  {
    question: 'How much does an AI phone call cost?',
    answer:
      'Calls are pay-as-you-go from credit: telephony plus voice and model usage, so the cost depends on the destination and the agent’s setup. Phone numbers have their own rental and may have setup fees. The n8n node adds no fee. Current rates are on Ringee’s pricing and country pages.'
  },
  {
    question: 'Can automation agencies use Ringee for clients?',
    answer:
      'Yes. Reuse your workflows across clients while each client keeps its own Organization workspace, credentials, data, subscription, and usage.'
  },
  {
    question: 'Is Ringee open source?',
    answer:
      'Yes. Ringee’s source is public: use the hosted platform or self-host it. The n8n node is open source too, under the MIT license.'
  }
];
