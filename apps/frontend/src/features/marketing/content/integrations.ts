import {
  Bot,
  Building2,
  CalendarCheck,
  ContactRound,
  Database,
  type LucideIcon,
  Sparkles,
  Target,
  Terminal,
  UserSearch,
  Workflow
} from 'lucide-react';

import type { Faq } from '../components/faq';
import { HUBSPOT, HUBSPOT_FAQS, HUBSPOT_METADATA } from './hubspot';
import { N8N, N8N_FAQS, N8N_METADATA } from './n8n';
import {
  ATTIO_APP_URL,
  DOCS_API_URL,
  DOCS_CLI_URL,
  DOCS_MCP_APPS_URL,
  DOCS_MCP_CONNECT_URL,
  DOCS_MCP_URL,
  MCP_ENDPOINT_URL,
  PRICING
} from '../site';

export type IntegrationCategory =
  | 'Lead sources'
  | 'CRMs'
  | 'Calendar'
  | 'AI tools';

export type IntegrationContent = {
  slug: string;
  name: string;
  category: IntegrationCategory;
  icon: LucideIcon;
  tagline: string;
  metaTitle: string;
  metaDescription: string;
  h1: string;
  intro: string[];
  /** What the integration enables. */
  enables: string[];
  /** Example outbound workflow, step by step. */
  workflow: string[];
  /** A worked calling request, rendered publicly alongside the actual workflow. */
  callingExample?: {
    title: string;
    description: string;
    requirements: string[];
    connection: { description: string; href: string; label: string };
    connectionExample?: string;
    prompt: string;
    results: { name: string; description: string }[];
  };
  benefits: string[];
  /** Slugs of related integrations. */
  related: string[];
  /**
   * Matching section of docs.ringee.io. Set only where the docs actually cover
   * this integration — omit it rather than pointing at a generic index.
   */
  docs?: { href: string; description: string };
  /** Ringee's own page in the partner's app store. */
  listing?: { href: string; label: string };
  faqs: Faq[];
};

export const MCP_CLAUDE_CODE_EXAMPLE = `claude mcp add --transport http ringee ${MCP_ENDPOINT_URL}`;

const AI_CALL_REQUIREMENTS = [
  'A Ringee workspace with a configured AI voice agent and an eligible caller number.',
  'Calling credit for telephony and the agent’s voice and model usage.',
  'A contact who agreed to the call, with a phone number including its country code. Appointment booking also needs a calendar selected on the agent.'
];

const AI_CALL_RESULTS = [
  {
    name: 'Call ID and status',
    description:
      'Ringee returns a call ID when it accepts the request. A queued call is waiting for capacity; acceptance does not mean the conversation has finished.'
  },
  {
    name: 'Outcome and summary',
    description:
      'After the conversation and analysis finish, read the outcome, summary and the fields your agent was configured to extract.'
  },
  {
    name: 'Transcript and recording',
    description:
      'Review the available transcript and recording in the same Ringee workspace as the call.'
  },
  {
    name: 'Meeting or callback',
    description:
      'An appointment-booking agent confirms a meeting after the person accepts a time and Ringee saves it. A request to call later is a separate callback.'
  }
];

const AI_CALL_COST_FAQ: Faq = {
  question: 'How much does an AI phone call through Ringee cost?',
  answer: `Ringee’s Freelancer plan is free for one person, and Organization is $${PRICING.organization.price}/month with unlimited users. AI voice agents are on both. Telephony and AI voice/model usage are billed separately from workspace credit. The cost of a call depends on its destination, duration and agent configuration.`
};

export type IntegrationCategoryMeta = {
  name: IntegrationCategory;
  blurb: string;
  icon: LucideIcon;
};

export const INTEGRATION_CATEGORIES: IntegrationCategoryMeta[] = [
  {
    name: 'Lead sources',
    blurb: 'Find and enrich leads, then pull them straight into Ringee.',
    icon: UserSearch
  },
  {
    name: 'CRMs',
    blurb: 'Keep your system of record in sync with every call.',
    icon: Database
  },
  {
    name: 'Calendar',
    blurb: 'Connect Google Calendar and book meetings straight from a call.',
    icon: CalendarCheck
  },
  {
    name: 'AI tools',
    blurb: 'Drive calling from n8n, ChatGPT, Claude, MCP agents, and the CLI.',
    icon: Sparkles
  }
];

export const INTEGRATIONS: IntegrationContent[] = [
  {
    slug: 'n8n',
    name: 'n8n',
    category: 'AI tools',
    icon: Workflow,
    tagline:
      'Officially verified on n8n Cloud. Automate AI phone calls, qualify leads, and act on results.',
    metaTitle: N8N_METADATA.title,
    metaDescription: N8N_METADATA.description,
    h1: 'Give your n8n workflows the power to make real phone calls.',
    intro: [
      'Ringee is an officially verified n8n community node, available on n8n Cloud and compatible self-hosted installations. Connect real AI phone calls to your workflows.'
    ],
    enables: [
      'Start configured AI voice agent calls',
      'Manage contacts and retrieve call results',
      'Receive signed call events and use Ringee as an AI Agent Tool'
    ],
    workflow: [
      'On n8n Cloud, search for Ringee in the workflow editor and install the verified node. No manual npm installation is needed. Compatible self-hosted n8n can also install n8n-nodes-ringee from Settings → Community nodes.',
      'Connect your Ringee Custom Integration credentials.',
      'Import a repository workflow and test with your own phone.'
    ],
    benefits: [
      'Connect business automation to real telephone conversations',
      'Keep human and AI calling in one shared history'
    ],
    related: ['hubspot', 'google-calendar', 'mcp'],
    docs: {
      href: N8N.docsUrl,
      description:
        'Set up the verified Ringee node on n8n Cloud or self-hosted n8n and make your first call.'
    },
    faqs: N8N_FAQS
  },
  {
    slug: 'apollo',
    name: 'Apollo',
    category: 'Lead sources',
    icon: Target,
    tagline: 'Find and enrich leads in Apollo, then import them to call.',
    metaTitle: 'Apollo Integration | Ringee',
    metaDescription:
      'Connect Apollo to Ringee. Search and enrich leads, import them as contacts, and start calling — without retyping data between tools.',
    h1: 'Apollo + Ringee: from lead search to live call',
    intro: [
      'Apollo is where many outbound teams find their leads. Ringee connects to Apollo as an enrichment provider so you can search for prospects, reveal their details, and bring them into Ringee as contacts you can call.',
      'Ringee never charges calling credits for search, reveal, or import. Search and reveal may use credits from your connected Apollo account.'
    ],
    enables: [
      'Search for leads using your Apollo data',
      'Reveal contact details for the right prospects',
      'Import leads into Ringee as ready-to-call contacts',
      'Skip manual copy-paste between Apollo and your dialer'
    ],
    workflow: [
      'Search for prospects that match your target profile.',
      'Reveal the leads you want to pursue.',
      'Import them into Ringee as contacts.',
      'Add them to a campaign and start dialing.',
      'Log outcomes and schedule callbacks as you go.'
    ],
    benefits: [
      'Go from prospect search to live call in one flow',
      'No manual data entry between tools',
      'No Ringee credit charge for search, reveal, or import',
      'Clean contact records ready for campaigns'
    ],
    related: ['prospeo', 'attio', 'chatgpt'],
    faqs: [
      {
        question: 'Does importing leads cost credits?',
        answer:
          'Ringee does not charge credits for importing, searching, or revealing leads. Search and reveal may use credits from your connected Apollo account.'
      },
      {
        question: 'Are imported leads the same as contacts?',
        answer:
          'Leads become Ringee contacts once you import them. Until then they are search results, not callable contacts.'
      }
    ]
  },
  {
    slug: 'prospeo',
    name: 'Prospeo',
    category: 'Lead sources',
    icon: UserSearch,
    tagline: 'Enrich and reveal lead details with Prospeo, then call them.',
    metaTitle: 'Prospeo Integration | Ringee',
    metaDescription:
      'Use Prospeo as your enrichment provider in Ringee. Find leads, reveal verified details, and import them as contacts ready to call.',
    h1: 'Prospeo + Ringee: enriched leads, ready to call',
    intro: [
      'Prospeo helps you find and verify contact details. Connect it as your Ringee enrichment provider to search for leads, reveal their details, and import them as contacts you can immediately add to a campaign.',
      'Ringee never charges calling credits for search, reveal, or import. Search and reveal may use credits from your connected Prospeo account.'
    ],
    enables: [
      'Search leads through your Prospeo connection',
      'Reveal verified contact details',
      'Import leads to Ringee as callable contacts',
      'Feed campaigns without leaving Ringee'
    ],
    workflow: [
      'Search for the leads you want using Prospeo.',
      'Reveal the details for your best-fit prospects.',
      'Import them into Ringee as contacts.',
      'Queue them in a campaign and start calling.',
      'Capture outcomes and book follow-ups.'
    ],
    benefits: [
      'Verified lead details flow straight into calling',
      'One connected provider, no copy-paste',
      'No Ringee credit charge for search, reveal, or import',
      'Contacts ready for campaigns instantly'
    ],
    related: ['apollo', 'odoo', 'claude'],
    faqs: [
      {
        question: 'Can I use Apollo and Prospeo together?',
        answer:
          'Ringee uses your connected enrichment provider for lead search and reveal. You choose which provider powers your prospecting.'
      },
      {
        question: 'What happens to revealed leads?',
        answer:
          'You import them into Ringee as contacts, where they can join campaigns and receive calls, callbacks, and outcomes.'
      }
    ]
  },
  {
    slug: 'hubspot',
    name: 'HubSpot',
    category: 'CRMs',
    icon: ContactRound,
    tagline:
      'Call HubSpot contacts and log every result. Listed on the HubSpot Marketplace.',
    metaTitle: HUBSPOT_METADATA.title,
    metaDescription: HUBSPOT_METADATA.description,
    h1: 'The HubSpot dialer that logs the call for you.',
    intro: [
      'Ringee is a calling app listed on the HubSpot Marketplace. Your team calls its HubSpot contacts from the browser, and the call, its outcome, the notes and the recording land on the contact’s timeline.'
    ],
    enables: [
      'Call HubSpot contacts from the browser',
      'Log calls, outcomes, notes, recordings and meetings on the contact',
      'Fill a power dialer campaign from a HubSpot property',
      'Credit each call to the right HubSpot owner'
    ],
    workflow: [
      'In Ringee, go to Settings → CRM and click Connect HubSpot.',
      'Choose your organization or your personal workspace, then approve the app in HubSpot.',
      'Call a HubSpot contact from Ringee and take notes.',
      'Save the outcome. The call appears on the contact’s timeline in HubSpot.'
    ],
    benefits: [
      'Works with any HubSpot plan, including Free',
      'Unlimited users on one flat team plan',
      'Never overwrites a name, email or phone number in HubSpot'
    ],
    related: ['n8n', 'attio', 'google-calendar'],
    docs: {
      href: HUBSPOT.docsUrl,
      description:
        'Connect HubSpot, link your team and check what Ringee can access.'
    },
    listing: {
      href: HUBSPOT.marketplaceUrl,
      label: 'View on the HubSpot Marketplace'
    },
    faqs: HUBSPOT_FAQS
  },
  {
    slug: 'attio',
    name: 'Attio',
    category: 'CRMs',
    icon: Database,
    tagline:
      'Call from Attio records and sync every result. Available on the Attio App Store.',
    metaTitle: 'Attio Integration | Ringee',
    metaDescription:
      'Connect Attio to Ringee to keep call activity, outcomes, and notes in sync with your CRM records — no manual data entry after calls.',
    h1: 'Attio + Ringee: calling that keeps your CRM current',
    intro: [
      'Attio is the system of record for many modern sales teams. Ringee connects to Attio so the calls you make, the outcomes you log, and the notes you take are reflected against the matching record.',
      'Your reps call from Ringee, or from an Attio record with the Ringee app, and your Attio workspace stays an accurate picture of your outbound activity.'
    ],
    enables: [
      'Start a call from a person or company in Attio',
      'Reflect call activity against Attio records',
      'Keep outcomes and notes aligned with your CRM',
      'Reduce manual updates after every call',
      'Give the team one trustworthy activity timeline'
    ],
    workflow: [
      'Connect Ringee to your Attio workspace.',
      'Call your contacts from Ringee as usual.',
      'Log outcomes and notes on each call.',
      'See the activity reflected against the Attio record.',
      'Report on outbound effort from data you trust.'
    ],
    benefits: [
      'Less manual CRM updating',
      'Accurate activity history in Attio',
      'Calls and outcomes in one timeline',
      'Cleaner pipeline reporting'
    ],
    related: ['hubspot', 'odoo', 'apollo'],
    docs: {
      href: DOCS_API_URL,
      description:
        'Sync Attio records into Ringee and receive call activity back with the Custom Integrations API — events, webhooks and click-to-call.'
    },
    listing: { href: ATTIO_APP_URL, label: 'View on the Attio App Store' },
    faqs: [
      {
        question: 'What gets synced to Attio?',
        answer:
          'Call activity, outcomes, and notes can be reflected against the matching contact so Attio mirrors your outbound work.'
      },
      {
        question: 'Can I call from inside Attio?',
        answer:
          'Yes. Install the Ringee app from the Attio App Store and choose Call with Ringee on a person or company. The record also shows its recent Ringee calls. You can keep calling from Ringee too; the activity flows to Attio either way.'
      }
    ]
  },
  {
    slug: 'odoo',
    name: 'Odoo',
    category: 'CRMs',
    icon: Building2,
    tagline: 'Connect Odoo so your calling activity lands in your CRM.',
    metaTitle: 'Odoo VoIP Integration: Log Calls & Outcomes in Odoo | Ringee',
    metaDescription:
      'Connect Odoo to Ringee’s browser dialer. Log calls, outcomes and notes on the matching record and give your reps one shared call history.',
    h1: 'Odoo VoIP integration for outbound calls and outcomes',
    intro: [
      'Odoo runs the business for many teams. Ringee connects to Odoo so your outbound calls, outcomes, and notes are reflected against the right records, keeping your CRM aligned with what your reps actually do.',
      'Call from Ringee, and let the activity flow back to Odoo instead of updating two systems by hand.'
    ],
    enables: [
      'Reflect Ringee call activity in Odoo',
      'Keep outcomes and notes with the CRM record',
      'Cut down on duplicate data entry',
      'Maintain one accurate activity history'
    ],
    workflow: [
      'Connect Ringee to your Odoo instance.',
      'Call your contacts from Ringee.',
      'Log outcomes and notes per call.',
      'Activity is reflected against the Odoo record.',
      'Track outbound performance with confidence.'
    ],
    benefits: [
      'No double entry across systems',
      'Up-to-date activity in Odoo',
      'Unified call and CRM timeline',
      'Reliable reporting data'
    ],
    related: ['hubspot', 'attio', 'prospeo'],
    docs: {
      href: DOCS_API_URL,
      description:
        'Wire Odoo to Ringee with the Custom Integrations API — inbound contact events, signed outbound webhooks and click-to-call.'
    },
    faqs: [
      {
        question: 'Which Odoo data does Ringee touch?',
        answer:
          'Ringee reflects call activity, outcomes, and notes against the matching contact so your outbound work appears in Odoo.'
      },
      {
        question: 'Can self-hosted Ringee connect to Odoo?',
        answer:
          'Self-hosting gives you full control of your deployment and its connections, including a CRM like Odoo.'
      }
    ]
  },
  {
    slug: 'google-calendar',
    name: 'Google Calendar',
    category: 'Calendar',
    icon: CalendarCheck,
    tagline:
      'Book meetings from a call and sync them to Google Calendar automatically.',
    metaTitle: 'Google Calendar Integration | Ringee',
    metaDescription:
      'Connect Google Calendar to Ringee to schedule meetings from a call and keep them in sync automatically — no copy-paste between your dialer and your calendar.',
    h1: 'Google Calendar + Ringee: book the meeting on the call',
    intro: [
      'Most outbound calls aim at one thing: the next meeting. Connect Google Calendar to Ringee and you can book that meeting while you are still on the call — Ringee creates the event and keeps it in sync on your calendar automatically.',
      'Because Ringee exposes meeting scheduling through its MCP tools, your AI agent can book meetings too. Ask ChatGPT or Claude to schedule the next step and it lands on your Google Calendar like any meeting you booked yourself.'
    ],
    enables: [
      'Schedule meetings from Ringee without leaving a call',
      'Sync booked meetings to Google Calendar automatically',
      'Let AI agents schedule meetings through MCP',
      'Keep contact and call context attached to each meeting'
    ],
    workflow: [
      'Connect your Google Calendar to Ringee.',
      'Call your contact as usual.',
      'When they agree to meet, schedule it on the call.',
      'The meeting syncs to your Google Calendar automatically.',
      'Your AI agent can book follow-up meetings the same way.'
    ],
    benefits: [
      'Turn calls into booked meetings in seconds',
      'No copy-paste between dialer and calendar',
      'AI-assisted scheduling through MCP',
      'One source of truth for your day'
    ],
    related: ['chatgpt', 'claude', 'mcp'],
    faqs: [
      {
        question: 'Which calendar providers are supported?',
        answer:
          'Ringee connects to Google Calendar. Once linked, meetings you book in Ringee are created and kept in sync there automatically.'
      },
      {
        question: 'Can AI agents schedule meetings?',
        answer:
          'Yes. Ringee exposes meeting scheduling over MCP, so ChatGPT, Claude, or any MCP-compatible agent can book a meeting that syncs to your Google Calendar.'
      }
    ]
  },
  {
    slug: 'chatgpt',
    name: 'ChatGPT',
    category: 'AI tools',
    icon: Sparkles,
    tagline:
      'Orchestrate human calls or trigger an AI voice agent from ChatGPT.',
    metaTitle: 'Make Phone Calls from ChatGPT | Ringee',
    metaDescription:
      'Use ChatGPT to make real phone calls with Ringee: prospect and import leads, start AI voice agent calls or build a call queue, and log every outcome.',
    h1: 'Make phone calls from ChatGPT with Ringee',
    intro: [
      'ChatGPT can make real phone calls through Ringee. Ringee exposes its outbound workflow through an MCP server and a ChatGPT app, so ChatGPT can use Ringee’s tools directly: find leads, build a list, prepare a human calling session, trigger a configured AI voice agent, or schedule a follow-up.',
      'You choose who takes the conversation. ChatGPT can prepare a calling session that you or a teammate open from a link and dial yourselves, or start a Ringee voice agent that places the call, speaks with the person, and returns a structured result.'
    ],
    enables: [
      'Prospect and import leads from a chat',
      'Create and update contacts by asking',
      'Prepare human calling sessions or start AI voice agent calls',
      'Read results, log outcomes, and book follow-ups'
    ],
    workflow: [
      'Ask ChatGPT to confirm the active Ringee workspace and list its configured AI voice agents.',
      'Choose the agent and contact. ChatGPT checks the available caller number and the variables the agent requires.',
      'Review the destination and purpose, then explicitly confirm the real billed call.',
      'Ringee returns a call ID and runs the phone conversation asynchronously. ChatGPT reads that same call ID for progress.',
      'Ask ChatGPT for the outcome and summary after analysis is ready, then review any saved meeting or callback.'
    ],
    callingExample: {
      title: 'Make your first AI phone call from ChatGPT',
      description:
        'ChatGPT chooses and starts the configured Ringee agent. Ringee handles the phone connection and conversation, then makes the result available to ChatGPT.',
      requirements: AI_CALL_REQUIREMENTS,
      connection: {
        description:
          'Connect the Ringee ChatGPT app using the app setup guide, sign in to your Ringee account and confirm which workspace ChatGPT should use.',
        href: DOCS_MCP_APPS_URL,
        label: 'Connect the Ringee ChatGPT app'
      },
      prompt:
        'Use Ringee to list my configured appointment-booking agents. Prepare a call to the contact I select to arrange a demo. Show me the agent, destination and purpose, and ask for my confirmation before placing the billed call. Afterwards, read the call result and tell me whether a meeting was actually saved.',
      results: AI_CALL_RESULTS
    },
    benefits: [
      'Less clicking through screens',
      'Outbound prep happens in your chat',
      'Human-led and AI-led calling from one workflow',
      'Guardrails on credit-spend and destructive actions'
    ],
    related: ['claude', 'mcp', 'apollo'],
    docs: {
      href: DOCS_MCP_APPS_URL,
      description:
        'Set up the Ringee app in ChatGPT and see which tools it can reach.'
    },
    faqs: [
      {
        question: 'Can ChatGPT make phone calls?',
        answer:
          'Yes, with Ringee connected. ChatGPT can use Ringee to trigger a configured AI voice agent that places the outbound call and holds the conversation. It can also prepare a calling session with a link, so you or a teammate dial the contacts yourselves. Ringee asks for confirmation before a real billed voice-agent call.'
      },
      {
        question: 'How is this connected?',
        answer:
          'Ringee provides an MCP server. ChatGPT uses those tools to read and act on your Ringee data within the guardrails Ringee enforces.'
      },
      AI_CALL_COST_FAQ,
      {
        question: 'Does ChatGPT hold the telephone conversation itself?',
        answer:
          'The configured Ringee voice agent holds the telephone conversation. ChatGPT uses Ringee’s MCP tools to prepare the request, start the call after confirmation and retrieve the result. For human-led calls, ChatGPT prepares a calling session and you dial from its link.'
      }
    ]
  },
  {
    slug: 'claude',
    name: 'Claude',
    category: 'AI tools',
    icon: Bot,
    tagline: 'Use Claude to prospect, call, and follow up through Ringee.',
    metaTitle: 'Make Phone Calls from Claude | Ringee',
    metaDescription:
      'Connect Claude to Ringee over MCP and make real phone calls from a chat: prospect leads, start AI voice agent calls or build a call queue, and follow up.',
    h1: 'Make phone calls from Claude with Ringee',
    intro: [
      'Claude can make real phone calls through Ringee’s MCP server, with safety rules for sensitive operations. Connect it in Claude or Claude Code, then ask Claude to research and import leads, queue a human calling session, trigger a configured AI voice agent, or handle the follow-up.',
      'For human-led work, Claude prepares a calling session and you or a teammate dial from its link. For AI-led work, the Ringee voice agent places the call and holds the conversation asynchronously, then Claude can read the outcome and structured result.'
    ],
    enables: [
      'Search and import leads into Ringee',
      'Create call sessions and shareable dialer links',
      'Start AI voice agent calls',
      'Read results and schedule callbacks and meetings'
    ],
    workflow: [
      'Ask Claude to confirm the active workspace and list its configured Ringee voice agents.',
      'Select the agent and contact, then let Claude resolve the caller number and required variables from Ringee.',
      'Confirm the destination and purpose before Claude requests the real billed call.',
      'Keep the returned call ID. Claude checks that call for progress while the Ringee voice agent holds the conversation.',
      'Read the completed call’s outcome, summary and available transcript. Review the saved meeting or arrange the next follow-up.'
    ],
    callingExample: {
      title: 'Make your first AI phone call from Claude',
      description:
        'Connect Claude or Claude Code to Ringee over MCP, choose a configured voice agent and review the result of one confirmed phone call.',
      requirements: AI_CALL_REQUIREMENTS,
      connection: {
        description: `In Claude, add ${MCP_ENDPOINT_URL} as a custom connector, choose OAuth and sign in with Ringee. For Claude Code, run the command below, then open /mcp, select Ringee and sign in.`,
        href: DOCS_MCP_CONNECT_URL,
        label: 'Read the client connection guide'
      },
      connectionExample: MCP_CLAUDE_CODE_EXAMPLE,
      prompt:
        'Use Ringee to find my configured appointment-booking agent and prepare a call to my selected contact. Ask me to confirm the destination and the real billed call before dialing. Reuse the returned call ID to check progress, then report the outcome and whether a meeting was saved.',
      results: AI_CALL_RESULTS
    },
    benefits: [
      'Hands-off prospecting and admin',
      'Safety rules on destructive and sensitive actions',
      'Works alongside your existing workflow',
      'Human-led and AI-led calls from the same stack'
    ],
    related: ['chatgpt', 'mcp', 'cli'],
    docs: {
      href: DOCS_MCP_CONNECT_URL,
      description:
        'Connect Claude to the Ringee MCP server and review the confirmation rules for sensitive actions.'
    },
    faqs: [
      {
        question: 'Can Claude make phone calls?',
        answer:
          'Yes, with Ringee connected over MCP. Claude can start a configured Ringee AI voice agent that places the call and holds the conversation. If you prefer to make the calls yourself, it can prepare a calling session that you dial from a link. It asks you to confirm before a billed agent call.'
      },
      {
        question: 'How do I connect Claude to Ringee?',
        answer: `In Claude, open Connectors, add ${MCP_ENDPOINT_URL} as a custom connector and select OAuth. Click Connect and sign in with your Ringee account. Confirm your active Ringee workspace before taking action.`
      },
      {
        question: 'What are the safety rules?',
        answer:
          'Ringee guards sensitive actions — like spending credits or revoking dialer links — and requires explicit confirmation before destructive actions such as deleting a contact.'
      },
      {
        question: 'Do I need to write code?',
        answer:
          'No. Claude connects to Ringee’s MCP server and uses its tools through conversation. Developers can also script workflows if they prefer.'
      },
      AI_CALL_COST_FAQ
    ]
  },
  {
    slug: 'mcp',
    name: 'MCP',
    category: 'AI tools',
    icon: Workflow,
    tagline: 'Connect any MCP-compatible agent to Ringee’s outbound toolset.',
    metaTitle: 'MCP Server for Phone Calls — Let AI Agents Call | Ringee',
    metaDescription:
      'Ringee’s MCP server lets Claude, ChatGPT and any MCP agent make phone calls: prospect leads, start AI voice agent calls, build call queues and log results.',
    h1: 'An MCP server for phone calls',
    intro: [
      'The Model Context Protocol (MCP) is an open standard for giving AI agents tools. Ringee provides an MCP server for phone calls, so Claude, ChatGPT and any MCP-compatible agent can prospect, manage contacts and run real calls through Ringee.',
      'Your agent chooses who takes the conversation: it can build a calling session that you or a teammate dial from a link, or start a configured AI voice agent that places the call and returns a structured result. Agents also read results, log outcomes, and schedule callbacks and meetings, all within Ringee’s safety rules for sensitive and destructive actions.'
    ],
    enables: [
      'Search, reveal and import leads from Apollo or Prospeo',
      'Create, update and look up contacts',
      'Create calling sessions and shareable dialer links',
      'Start AI voice agent calls and read their results',
      'Log outcomes, schedule callbacks and book meetings',
      'Read call analytics, campaigns and AI pipeline results'
    ],
    workflow: [
      'Connect your MCP client to Ringee, confirm the active workspace and use list_ai_voice_agents to discover configured agents, caller numbers and accepted variables.',
      'Resolve the agent and destination from your Ringee data. Fill the required variables and review the purpose of the call.',
      'Get explicit confirmation for the real billed call, then use start_ai_voice_agent_call.',
      'Keep the returned callId and use get_ai_voice_agent_call to read its progress. A queued call is still waiting to dial.',
      'Read the outcome, summary and extracted data after the call and analysis finish. Review the actual booking before reporting a confirmed meeting.'
    ],
    callingExample: {
      title: 'Connect an MCP client and place an AI phone call',
      description:
        'Ringee exposes tools to discover configured voice agents, start a confirmed outbound call and retrieve its result. Claude Code can connect with the HTTP example below.',
      requirements: AI_CALL_REQUIREMENTS,
      connection: {
        description: `Add ${MCP_ENDPOINT_URL} in your client and sign in with Ringee using OAuth. In Claude Code, run the command below and sign in from /mcp. For clients that require an API key, create one in Ringee under Settings → Integrations → Connectors.`,
        href: DOCS_MCP_CONNECT_URL,
        label: 'Read the MCP connection guide'
      },
      connectionExample: MCP_CLAUDE_CODE_EXAMPLE,
      prompt:
        'List my Ringee voice agents and confirm the workspace. Prepare an appointment-booking call to my selected contact using a configured agent and eligible caller number. Ask me to approve the billed call, start it only after I confirm, then read the result using the returned call ID.',
      results: AI_CALL_RESULTS
    },
    benefits: [
      'No vendor lock-in — use any MCP agent',
      'One toolset for the whole outbound flow',
      'Guardrails built into the protocol layer',
      'A foundation for custom automation'
    ],
    related: ['cli', 'chatgpt', 'claude'],
    docs: {
      href: DOCS_MCP_URL,
      description:
        'Connect a client, browse Ringee’s tools and trust levels, and read the workspace and safety rules.'
    },
    faqs: [
      {
        question: 'What is MCP?',
        answer:
          'MCP (Model Context Protocol) is an open standard that lets AI agents securely use external tools. Ringee implements an MCP server for its outbound workflow.'
      },
      {
        question: 'Which agents can connect?',
        answer:
          'Any MCP-compatible client — including ChatGPT, Claude, and custom agents — can use Ringee’s MCP tools.'
      },
      {
        question: 'Can an AI agent make phone calls through MCP?',
        answer:
          'Yes. Through Ringee’s MCP server an agent can start a configured AI voice agent call — the voice agent places the call, holds the conversation and returns the outcome, summary and transcript. For calls you make yourself, the agent can prepare a calling session that you open from a link.'
      },
      {
        question: 'Is it safe to let an agent place calls?',
        answer:
          'Every call passes the same checks as a call you place yourself: your do-not-call list, workspace credit and caller ID. Tools that spend credit ask for confirmation, deleting a contact needs its phone number as a second confirmation, and every tool works inside one workspace.'
      },
      {
        question: 'Which MCP tools start and read an AI phone call?',
        answer:
          'Use list_ai_voice_agents to resolve an existing agent, its accepted variables and eligible caller numbers. After human confirmation, start_ai_voice_agent_call returns a callId. Use get_ai_voice_agent_call with that ID to read status and, once ready, the outcome, summary and extracted data.'
      },
      AI_CALL_COST_FAQ
    ]
  },
  {
    slug: 'cli',
    name: 'CLI',
    category: 'AI tools',
    icon: Terminal,
    tagline:
      'Script human calling and AI voice agent workflows from your terminal.',
    metaTitle: 'CLI Workflows | Ringee',
    metaDescription:
      'Drive Ringee from the command line. Script prospecting, human call sessions, AI voice agent calls, results, and follow-ups for repeatable automation.',
    h1: 'CLI workflows for developer-driven outbound',
    intro: [
      'Ringee is built to be automated, not just clicked. Its MCP-based tooling lets you drive outbound workflows from the command line, your own scripts, and AI automation frameworks — ideal for developers and technical operators who want repeatable, version-controlled automation.',
      'Wire Ringee into the agents and tools you already run so prospecting, human calling sessions, AI voice agent calls, meeting scheduling, results, and follow-up become part of your normal developer workflow.'
    ],
    enables: [
      'Run outbound tasks from the terminal',
      'Script repeatable prospecting and follow-up',
      'Start human sessions or AI voice agent calls',
      'Build Ringee into your own tooling'
    ],
    workflow: [
      'Connect your CLI workflow to Ringee’s tools.',
      'Script the prospecting and list-building steps.',
      'Queue a human calling session or select a configured AI voice agent.',
      'Start the call and read its result when the conversation ends.',
      'Automate the follow-up and reporting steps.'
    ],
    benefits: [
      'Repeatable, version-controllable automation',
      'Fits developer and technical workflows',
      'Same safety guardrails as other agents',
      'A scriptable foundation for outbound ops'
    ],
    related: ['mcp', 'claude', 'odoo'],
    docs: {
      href: DOCS_CLI_URL,
      description:
        'Install and configure the ringee CLI, then browse every command, flag and confirmation guard.'
    },
    faqs: [
      {
        question: 'Is the CLI for developers only?',
        answer:
          'CLI workflows are aimed at developers and technical operators. Non-technical users can get the same automation through ChatGPT or Claude.'
      },
      {
        question: 'What can I automate from the CLI?',
        answer:
          'The outbound toolset available over MCP — prospecting, contacts, human call sessions, AI voice agent listing and calls, call results, outcomes, and follow-ups.'
      }
    ]
  }
];

const INTEGRATION_BY_SLUG = new Map(INTEGRATIONS.map((i) => [i.slug, i]));

export function getIntegration(slug: string): IntegrationContent | undefined {
  return INTEGRATION_BY_SLUG.get(slug);
}

export function integrationsByCategory(
  category: IntegrationCategory
): IntegrationContent[] {
  return INTEGRATIONS.filter((i) => i.category === category);
}
