import { PRICING } from '../site';
import { CALL_RATE_FROM } from './phone-numbers';
import type { SolutionContent } from './solutions';

const teamPrice = `$${PRICING.organization.price}/month`;
const campaignPlan = `The Organization plan includes shared calling campaigns for ${teamPrice} per organization, with unlimited users. Phone calls are billed by usage, from ${CALL_RATE_FROM}/min.`;
const agentPlan = `AI voice agents are on both plans: free for one person on Freelancer, or ${teamPrice} per organization with unlimited users. Phone calls are billed by usage, from ${CALL_RATE_FROM}/min.`;
const fccRuling = {
  name: 'FCC declaratory ruling on AI-generated voices',
  href: 'https://docs.fcc.gov/public/attachments/FCC-24-17A1.pdf'
};

export const DIALING_SOLUTIONS: SolutionContent[] = [
  {
    slug: 'power-dialer',
    path: '/power-dialer',
    name: 'Power dialer',
    eyebrow: 'Progressive dialing for sales teams',
    tagline: 'Call one lead at a time per rep from a shared campaign queue.',
    metaTitle: `Power Dialer Software — $${PRICING.organization.price}/mo, Unlimited Users | Ringee`,
    metaDescription: `A browser power dialer with local caller ID, notes, callbacks and CRM sync. $${PRICING.organization.price}/month for unlimited users, plus calling usage.`,
    h1: 'Power dialer software for teams that call every day',
    intro: [
      'A power dialer calls the next eligible lead in a campaign when a rep is ready. Ringee’s progressive mode assigns one lead at a time to each available rep. The rep sees the contact, script, and history as they handle the call, then logs what happened before the queue advances.',
      campaignPlan
    ],
    video: 'campaigns-progressive-dialer',
    whoFor: [
      'SDRs working a shared list',
      'Sales managers coordinating outbound campaigns',
      'Teams moving on from manual number entry'
    ],
    benefits: [
      'One active campaign lead per rep',
      'The same place for notes, outcomes and callbacks',
      'Assignment, hours and retry rules applied to the queue'
    ],
    capabilitiesTitle: 'A browser dialer that follows your campaign rules',
    capabilities: [
      {
        title: 'Progressive or preview',
        description:
          'Advance automatically when the previous call is wrapped up, or review each lead and decide when to dial in preview mode.'
      },
      {
        title: 'Caller ID and call history',
        description:
          'Present an eligible workspace number, then keep the outcome, callback, recording, and notes attached to the call.'
      },
      {
        title: 'Do-not-call and calling windows',
        description:
          'Ringee checks the workspace’s do-not-call list, configured calling windows and retry limits before a campaign attempt.'
      }
    ],
    howItWorksTitle: 'Run a power dialer campaign in three steps',
    howItWorks: [
      {
        title: 'Set up the campaign',
        description:
          'Add a contact list, assign reps, choose the progressive mode and select the numbers they can use.'
      },
      {
        title: 'Set eligibility',
        description:
          'Choose allowed calling windows, retry limits, and a local caller ID pool when suitable. Keep opt-outs and suppression lists current.'
      },
      {
        title: 'Call and wrap up',
        description:
          'Start the session, speak to each lead, then save the outcome and any callback so the dialer can move to the next eligible lead.'
      }
    ],
    sections: [
      {
        kind: 'table',
        id: 'dialer-modes',
        title: 'Power vs predictive vs parallel dialing',
        columns: ['Mode', 'How calls start', 'Where it fits'],
        rows: [
          [
            'Power (progressive)',
            'One call for each rep ready to talk',
            'Sales conversations that need an available rep and a complete outcome'
          ],
          [
            'Predictive',
            'Software estimates capacity and can dial ahead of available reps',
            'Higher-volume operations that can manage abandoned-call controls'
          ],
          [
            'Parallel',
            'Several calls can ring for one rep at the same time',
            'Teams that need speed and have procedures for simultaneous answers'
          ],
          [
            'Preview',
            'A rep reviews the queued contact and starts the call',
            'High-context calls and named accounts'
          ]
        ]
      },
      {
        kind: 'checklist',
        id: 'calling-rules',
        title: 'Set up compliant calling before the first dial',
        items: [
          'Verify which lists you may call and how to handle local registration or consent requirements.',
          'Honor opt-outs immediately and apply the applicable do-not-call lists and local calling hours.',
          'Use verified caller IDs and record calls only when the applicable consent rules permit it.'
        ]
      }
    ],
    pricing: {
      title: 'Power dialer pricing',
      body: [
        campaignPlan,
        'Compare the team subscription against a per-seat quote. Numbers, minutes and AI usage are separate from the subscription.'
      ]
    },
    subscriptionCalculator: true,
    related: [
      {
        name: 'Sales dialer',
        href: '/sales-dialer',
        tagline: 'Browser calling, notes, recording and CRM sync.'
      },
      {
        name: 'Cold calling software',
        href: '/cold-calling-software',
        tagline: 'A call workflow for reps from preparation to follow-up.'
      },
      {
        name: 'Power vs predictive vs parallel dialers',
        href: '/guides/power-vs-predictive-dialer',
        tagline: 'How the dialing models allocate calls and handle answers.'
      }
    ],
    cta: {
      title: 'Put your next list in the power dialer',
      description: 'Use Organization to run campaigns across your reps.'
    },
    faqs: [
      {
        question: 'Are power dialers illegal?',
        answer:
          'The mode itself does not decide whether a call is lawful. The destination, purpose, number type, consent, opt-outs and calling hours can all matter. A power dialer helps enforce your configured rules. Review the rules that apply to your campaign before starting.'
      },
      {
        question: 'How much does a power dialer cost?',
        answer: `Ringee Organization costs ${teamPrice} for unlimited users and includes progressive and preview campaigns. Calling and numbers are billed separately. Per-seat dialers multiply the subscription by the number of paid seats.`
      },
      {
        question: 'Is there a free power dialer?',
        answer:
          'Ringee’s free Freelancer plan includes manual browser calling and manually worked call sessions. Automatic progressive campaigns are part of the paid Organization plan. Call usage is billed by credit on both plans.'
      }
    ],
    sources: [
      {
        name: 'FTC guide to the Telemarketing Sales Rule',
        href: 'https://www.ftc.gov/business-guidance/resources/complying-telemarketing-sales-rule'
      }
    ]
  },
  {
    slug: 'cold-calling-software',
    path: '/cold-calling-software',
    name: 'Cold calling software',
    eyebrow: 'Outbound prospecting',
    tagline:
      'Work a list in the browser with a script, local numbers and a follow-up for every conversation.',
    metaTitle: 'Cold Calling Software with a Power Dialer | Ringee',
    metaDescription: `Call from your browser with a power dialer, local numbers, notes, callbacks and do-not-call checks. $${PRICING.organization.price}/month for teams, plus usage.`,
    h1: 'Cold calling software for outbound sales teams',
    intro: [
      'Start a block of calls with the right contact and script already on screen. Ringee places the next eligible call through your configured caller ID, then gives the rep a place to save notes, book the meeting or set a callback.',
      'Team campaigns keep reps from drawing the same lead at the same time. Managers can set the calling window and retry policy before the list goes live.'
    ],
    whoFor: [
      'SDRs building a daily call block',
      'Sales managers running lead lists',
      'Recruiters and agencies with repeat outreach'
    ],
    benefits: [
      'See the lead and script alongside the dialer',
      'Put a next step on every conversation',
      'Review call outcomes in one history'
    ],
    capabilitiesTitle: 'Everything a rep needs during a call block',
    capabilities: [
      {
        title: 'Local numbers',
        description:
          'Use owned or verified numbers and configure a caller-ID pool when you have multiple eligible numbers.'
      },
      {
        title: 'Scripts, notes and outcomes',
        description:
          'Keep the call opening and questions close while the rep talks. Record the actual outcome and notes before moving on.'
      },
      {
        title: 'Callbacks and meetings',
        description:
          'Set a return call after learning the prospect’s preferred time, or book a meeting on a connected calendar.'
      }
    ],
    howItWorksTitle: 'From the first list to the next conversation',
    howItWorks: [
      {
        title: 'Prepare the list',
        description:
          'Import contacts, remove opt-outs and set the hours and numbers for this campaign.'
      },
      {
        title: 'Work the queue',
        description:
          'Preview high-context accounts or progress one contact at a time. Use a short opener and ask whether the prospect has time to talk.'
      },
      {
        title: 'Record what happens',
        description:
          'Save the outcome, the next step and a callback date. Sync supported CRM activity through the existing integrations.'
      }
    ],
    sections: [
      {
        kind: 'checklist',
        id: 'before-dialing',
        title: 'Before the first dial',
        items: [
          'Check calling lists, consent and permitted hours for the destination.',
          'Prepare your identification and opt-out process before a rep starts the session.',
          'Choose a consistent, verified caller ID that can receive a callback.'
        ]
      }
    ],
    pricing: {
      title: 'Cold calling software pricing',
      body: [
        campaignPlan,
        'Freelancer includes manual dialing for one person. Budget for numbers and calling minutes alongside any subscription.'
      ]
    },
    subscriptionCalculator: true,
    related: [
      {
        name: 'Power dialer',
        href: '/power-dialer',
        tagline: 'Run one progressive call at a time per available rep.'
      },
      {
        name: 'Local caller ID',
        href: '/features/caller-id-rotation',
        tagline: 'Choose from eligible numbers in your workspace.'
      },
      {
        name: 'Cold calling script',
        href: '/guides/cold-calling-script',
        tagline: 'An editable opener, qualification prompts and a clear close.'
      }
    ],
    cta: {
      title: 'Work your next call list in Ringee',
      description:
        'Set up the dialer, bring a lead list and track what happens next.'
    },
    faqs: [
      {
        question: 'Can I cold call from my browser?',
        answer:
          'Yes. Ringee has a browser dialer for manual calls and team campaigns. Use verified or purchased caller IDs, check the calling rules that apply, and log the outcome as you work the list.'
      },
      {
        question: 'Does the dialer check do-not-call lists?',
        answer:
          'Ringee checks the workspace do-not-call list before it dials, and campaigns also apply configured calling windows and retry limits. Keep your suppression lists current and confirm any other rules that apply to your destination.'
      }
    ]
  },
  {
    slug: 'ai-cold-calling',
    path: '/ai-cold-calling',
    name: 'AI cold calling',
    eyebrow: 'Human calls with AI follow-up',
    tagline:
      'Give reps a power dialer and let voice agents qualify and follow up on opted-in leads.',
    metaTitle: 'AI Cold Calling: Power Dialer + AI Voice Agents | Ringee',
    metaDescription:
      'Reps call with a power dialer. AI voice agents qualify opted-in leads, follow up and confirm meetings. Keep calls, outcomes and callbacks together.',
    h1: 'AI cold calling workflows for reps and voice agents',
    intro: [
      'Use the power dialer for a rep’s first conversation. When a prospect gives the consent required for an AI voice call, assign an agent to qualify, follow up, confirm the meeting or collect a callback time. Both kinds of calls appear in the same history.',
      'The FCC treats AI-generated voices as artificial voices under the TCPA. U.S. calls subject to those rules generally require prior express consent unless an exception applies. Telemarketing with an artificial voice generally requires written consent.'
    ],
    whoFor: [
      'SDR teams calling first and following up with permission',
      'Teams qualifying opted-in inbound leads',
      'Sales operations measuring human and AI results together'
    ],
    benefits: [
      'One history for call activity and outcomes',
      'A clear handoff when a prospect needs a rep',
      'Configurable follow-up for eligible contacts'
    ],
    capabilitiesTitle: 'Give each call the right owner',
    capabilities: [
      {
        title: 'First touch by a rep',
        description:
          'Use manual or progressive dialing to make the first contact and establish what the prospect wants to happen next.'
      },
      {
        title: 'Opted-in AI follow-up',
        description:
          'Use a voice agent to ask qualification questions, book an available time or confirm attendance.'
      },
      {
        title: 'Human handoff',
        description:
          'A follow-up request gives your team a next action and the call history to work from.'
      }
    ],
    howItWorksTitle: 'Build a workflow around consent',
    howItWorks: [
      {
        title: 'Qualify the list',
        description:
          'Check destination rules and suppress opt-outs before calling.'
      },
      {
        title: 'Capture permission',
        description:
          'Record who consented, how and for which call purpose before scheduling an AI call.'
      },
      {
        title: 'Review the result',
        description:
          'Use the transcript, outcome and follow-up queue to continue with a rep when needed.'
      }
    ],
    sections: [],
    pricing: {
      title: 'Costs for reps and voice agents',
      body: [
        campaignPlan,
        agentPlan,
        'An AI voice call also uses workspace credit for speech, model and voice usage. Test the voice in the browser before making a real call.'
      ]
    },
    related: [
      {
        name: 'AI SDR',
        href: '/ai-voice-agents/ai-sdr',
        tagline: 'Qualify opted-in leads and book meetings on a real calendar.'
      },
      {
        name: 'Cold calling software',
        href: '/cold-calling-software',
        tagline: 'The first-touch workflow for human reps.'
      },
      {
        name: 'AI calling laws',
        href: '/guides/ai-calling-laws',
        tagline:
          'Consent and opt-out rules to review before starting a workflow.'
      }
    ],
    cta: {
      title: 'Set up a voice agent for follow-up',
      description:
        'Give your reps and agents a shared history and a clear next action.'
    },
    ai: true,
    faqs: [
      {
        question: 'Can an AI agent cold call any number?',
        answer:
          'Use AI voice calling only with the permission and records required for the destination, recipient and purpose. The FCC treats AI-generated voices as artificial voices under the TCPA. Ringee checks the workspace do-not-call list, and your team is responsible for obtaining the required consent.'
      },
      {
        question: 'What can an AI voice agent do after a rep calls?',
        answer:
          'For eligible contacts, it can ask qualifying questions, follow up, confirm a meeting or offer an available calendar slot. Your team can review recordings, transcripts and outcomes afterward.'
      }
    ],
    sources: [
      fccRuling,
      {
        name: '47 CFR § 64.1200',
        href: 'https://www.ecfr.gov/current/title-47/section-64.1200'
      }
    ]
  },
  {
    slug: 'appointment-reminders',
    path: '/ai-voice-agents/appointment-reminders',
    parent: { name: 'AI voice agents', href: '/ai-voice-agents' },
    name: 'AI appointment reminders',
    eyebrow: 'Meeting follow-up',
    tagline:
      'Call ahead so guests can confirm or choose a new time during the reminder.',
    metaTitle: 'AI Appointment Reminder Calls That Confirm or Reschedule',
    metaDescription:
      'An AI voice agent calls before a meeting to confirm attendance or find a new time on the call. Ringee updates the meeting and sends the relevant email.',
    h1: 'AI appointment reminder calls that confirm or reschedule',
    intro: [
      'Before a meeting, a Ringee voice agent calls the guest and asks whether the booked time still works. It records a confirmation or checks the calendar for another available time, so the guest can reschedule during the same call.',
      'The team can see the real outcome in Ringee. A moved meeting updates the calendar, and meeting emails communicate the change to the applicable recipients.'
    ],
    whoFor: [
      'Sales teams with booked demos',
      'Recruiters coordinating interviews',
      'Operators managing appointments on Ringee calendars'
    ],
    benefits: [
      'Get a confirmation before a rep prepares for the meeting',
      'Offer real availability when a prospect asks to move',
      'Keep the calendar and call history in sync'
    ],
    capabilitiesTitle: 'What happens on a reminder call',
    capabilities: [
      {
        title: 'Confirm the meeting',
        description:
          'The agent checks that the guest can attend and records the confirmation on the meeting.'
      },
      {
        title: 'Find a different time',
        description:
          'If rescheduling is enabled, the agent checks available time and saves the accepted slot.'
      },
      {
        title: 'Notify the people involved',
        description:
          'Review the outcome and call transcript. A completed reschedule sends the changed meeting details by email.'
      }
    ],
    howItWorksTitle: 'Schedule reminders before upcoming meetings',
    howItWorks: [
      {
        title: 'Select your Ringee calendars',
        description:
          'Use calendars that have Ringee meetings and, when connected, take Google Calendar availability into account.'
      },
      {
        title: 'Choose a lead time',
        description:
          'Configure how far ahead the reminder should run, for example 2, 4 or 24 hours before the scheduled meeting.'
      },
      {
        title: 'Review calls and outcomes',
        description:
          'Check confirmations, moved meetings and calls that need a person to follow up.'
      }
    ],
    sections: [],
    pricing: {
      title: 'Appointment reminder pricing',
      body: [
        agentPlan,
        'AI voice calls use phone and agent minutes. Number and usage rates are visible separately from plan pricing.'
      ]
    },
    related: [
      {
        name: 'AI appointment setter',
        href: '/ai-voice-agents/appointment-setter',
        tagline: 'Use AI to book the first meeting on a real calendar.'
      },
      {
        name: 'Google Calendar integration',
        href: '/integrations/google-calendar',
        tagline: 'Check availability and keep updated meeting details in sync.'
      },
      {
        name: 'Calling consent',
        href: '/guides/ai-calling-laws',
        tagline: 'Review the rules that apply to reminder calls.'
      }
    ],
    cta: {
      title: 'Follow up on your next booked meeting',
      description: 'Set up the reminder workflow inside your Ringee workspace.'
    },
    ai: true,
    faqs: [
      {
        question: 'Can an AI appointment reminder reschedule a meeting?',
        answer:
          'Yes. When rescheduling is enabled, the agent checks available times and updates the meeting after the guest agrees to a new slot.'
      },
      {
        question: 'Will the agent call about every Google Calendar event?',
        answer:
          'Reminders apply to eligible Ringee meetings on the calendars you configure. Imported Google Calendar events block availability but do not trigger reminder calls.'
      }
    ]
  }
];
