type GuideLink = { name: string; href: string; tagline?: string };

type Guide = {
  slug: string;
  title: string;
  metaTitle: string;
  description: string;
  intro: string;
  sections: { title: string; paragraphs: string[] }[];
  related: GuideLink[];
  sources?: GuideLink[];
  download?: { name: string; href: string };
};

export const GUIDES: Guide[] = [
  {
    slug: 'ringee-open-source-self-hosted-security',
    title: 'How open source and self-hosting work in Ringee',
    metaTitle: 'Open-Source Calling and Self-Hosting | Ringee',
    description:
      'Find the public Ringee code, understand what self-hosting requires, and compare operating your deployment with Ringee Cloud.',
    intro:
      'Ringee publishes its platform code under AGPL-3.0. Teams can review how the dialer handles calls and data or run the stack on their own infrastructure. The hosted product and self-hosted software come with different operational responsibilities.',
    sections: [
      {
        title: 'Review the code before you deploy',
        paragraphs: [
          'Read the platform license and deployment docs. Use the repository to trace how your users and organizations are separated, where recordings are stored, and what data goes to the providers you configure.'
        ]
      },
      {
        title: 'Decide who operates the deployment',
        paragraphs: [
          'Self-hosting gives you control over where you deploy the application and database. Plan how your team will maintain secrets, apply updates, monitor calls, take backups and respond to incidents. A deployment still needs compatible telephony and any service the features you enable require.'
        ]
      },
      {
        title: 'Evaluate the hosted service',
        paragraphs: [
          'Ringee Cloud operates the stack for you. Start with the public security page for current controls and vendor information, then compare the hosted terms against your own requirements and the cost of operating a deployment.'
        ]
      }
    ],
    related: [
      { name: 'Ringee open source', href: '/open-source' },
      { name: 'Self-hosting Ringee', href: '/self-hosted' },
      { name: 'Ringee security', href: '/security' }
    ]
  },
  {
    slug: 'ringee-best-open-source-browser-calling-tool',
    title: 'Browser-based international calling with Ringee',
    metaTitle: 'Open-Source Browser Calling for International Sales | Ringee',
    description:
      'Call internationally from your browser using Ringee numbers or an eligible SIP carrier. Check rates and available local numbers by country.',
    intro:
      'Ringee lets a sales rep call destinations in more than 180 countries from the browser. The caller needs a Ringee account and a working microphone, and the person they call answers on their existing phone.',
    sections: [
      {
        title: 'Choose a number and review the destination',
        paragraphs: [
          'Pick a number you own or have verified, look up the current per-minute rate and confirm the local rules where you plan to call. Number inventory and requirements vary by country.'
        ]
      },
      {
        title: 'Keep the next step with the conversation',
        paragraphs: [
          'Record notes, assign outcomes and schedule callbacks from the dialer. A team on Organization can assign one contact list across reps and use progressive or preview dialing.'
        ]
      },
      {
        title: 'Compare Ringee Cloud and self-hosting',
        paragraphs: [
          'The Ringee platform is licensed under AGPL-3.0. Hosted plans keep the software subscription and call usage separate. A self-hosted deployment lets your team operate the stack; budget for telephony, hosting and maintenance.'
        ]
      }
    ],
    related: [
      { name: 'Outbound calling', href: '/features/outbound-calling' },
      { name: 'Phone numbers and calling rates', href: '/phone-numbers' },
      { name: 'Ringee pricing', href: '/pricing' }
    ]
  },
  {
    slug: 'power-vs-predictive-dialer',
    title: 'Power vs predictive vs parallel dialer',
    metaTitle: 'Power vs Predictive vs Parallel Dialer | Ringee',
    description:
      'Compare power, predictive and parallel dialers by how they assign calls, what happens when several people answer and the cost of each mode.',
    intro:
      'Power (progressive) dialing puts one call at a time through for a rep who is ready. Predictive dialing estimates how many calls to place ahead of capacity. Parallel dialing rings several prospects for one rep. The difference matters when multiple people answer.',
    sections: [
      {
        title: 'Power and preview',
        paragraphs: [
          'With power dialing, a queue picks the next eligible person after the rep closes the last call. With preview dialing, the rep can read the contact record and choose when to start. The expected throughput is lower than dialing several prospects at once, and the assigned rep is already ready for each answer.'
        ]
      },
      {
        title: 'Predictive and parallel',
        paragraphs: [
          'Predictive campaigns use a capacity estimate to place several calls across the team. If more people answer than expected, some may not reach a rep. Parallel dialers place several calls for one available rep and need rules for handling other answers. Review how any vendor logs an answered call it could not connect.'
        ]
      },
      {
        title: 'What to compare during a test',
        paragraphs: [
          'Use the same list and permitted hours, then compare answered conversations, unattended answers, completed outcomes and callbacks per rep. Check applicable abandonment rules with the people responsible for compliance.',
          'Ringee supports power and preview campaigns. When a rep finishes wrap-up, the next eligible lead is assigned. Workspace do-not-call rules, campaign windows and retry limits still apply.'
        ]
      }
    ],
    related: [
      { name: 'Power dialer', href: '/power-dialer' },
      { name: 'Power dialer pricing', href: '/pricing-guides/power-dialer' }
    ],
    sources: [
      {
        name: 'FTC guide to the Telemarketing Sales Rule',
        href: 'https://www.ftc.gov/business-guidance/resources/complying-telemarketing-sales-rule'
      }
    ]
  },
  {
    slug: 'spam-likely',
    title: 'Why outbound calls show “Spam Likely”',
    metaTitle: 'Why Calls Show “Spam Likely” and How to Fix It | Ringee',
    description:
      'Learn why a legitimate number may get a spam label and how to review call records, report a mistaken label and improve calling practices.',
    intro:
      'A “Spam Likely” label is a warning applied by a receiving carrier, device or call analytics provider. A label on one network can differ from another network’s result. Diagnose the specific number, carrier and calling pattern before changing your setup.',
    sections: [
      {
        title: 'Diagnose the affected number',
        paragraphs: [
          'Ask the person who reported the label for the call time, the number displayed and their carrier. Test with a staff member who expects your call. Keep a record of when the label appears, along with your number ownership and business identity.'
        ]
      },
      {
        title: 'Correct the label at its source',
        paragraphs: [
          'Confirm the displayed number belongs to your business and can receive a callback. Ask your originating carrier how it authenticates the number. Use the receiving carrier’s dispute or redress process with accurate information about your company and why the call was expected.'
        ]
      },
      {
        title: 'Review calling practices',
        paragraphs: [
          'Use lists you are authorized to call, honor opt-outs, avoid repeated unanswered attempts, and identify the business at the start of the call. A local number should reflect a real business calling presence. Keep it consistent while the carrier investigates.'
        ]
      }
    ],
    related: [
      {
        name: 'Local caller ID in Ringee',
        href: '/features/caller-id-rotation'
      },
      { name: 'Local business numbers', href: '/phone-numbers' }
    ],
    sources: [
      {
        name: 'FCC unwanted calls and call labeling complaints',
        href: 'https://consumercomplaints.fcc.gov/hc/en-us/articles/115002234203-Unwanted-Calls-Texts-Phone'
      }
    ]
  },
  {
    slug: 'best-ai-sdr-tools',
    title: 'Best AI SDR tools by the work you need done',
    metaTitle: 'Best AI SDR Tools for Email and Phone Outreach | Ringee',
    description:
      'Compare AI SDR tools by email prospecting, voice follow-up, CRM handoff and the work your reps still own.',
    intro:
      'An AI SDR often means software that researches accounts and drafts outreach. A voice AI SDR places actual calls and asks qualification questions. Pick the tools that match the channel your buyers use and the next action your team can handle.',
    sections: [
      {
        title: 'Email-led prospecting and outreach',
        paragraphs: [
          'An email-focused tool is useful if the hardest part is creating an account list, identifying relevant contacts, or preparing outreach for rep review. In a test, count accurate lead matches and replies that turn into qualified conversations. Review how contact source and opt-outs are recorded.'
        ]
      },
      {
        title: 'Custom voice-agent platforms',
        paragraphs: [
          'Retell AI or Vapi may fit a team building a custom phone workflow. Compare how much your engineers need to own, how the agent gets context, its telephony cost and where transcript and outcome data go after the call.'
        ]
      },
      {
        title: 'A shared workspace for reps and voice agents',
        paragraphs: [
          'We make Ringee. It fits an outbound team that needs a browser dialer and a configured voice agent in the same call history. Reps can follow up manually or use a voice agent for contacts with the necessary permission. Evaluate the quality of booked meetings and handoffs, and confirm which calendar actions completed.'
        ]
      }
    ],
    related: [
      { name: 'Ringee AI SDR', href: '/ai-voice-agents/ai-sdr' },
      {
        name: 'AI appointment setter',
        href: '/ai-voice-agents/appointment-setter'
      },
      { name: 'AI voice agent pricing', href: '/pricing-guides' }
    ],
    sources: [
      { name: 'Retell AI', href: 'https://www.retellai.com/' },
      { name: 'Vapi', href: 'https://vapi.ai/' }
    ]
  },
  {
    slug: 'cold-calling-script',
    title: 'A cold calling script for your next call block',
    metaTitle: 'Cold Calling Script and Downloadable Template | Ringee',
    description:
      'Download an editable cold calling script with an opener, discovery questions, objection prompts and a concrete follow-up.',
    intro:
      'Use the script as a short set of prompts your rep can speak naturally. Add one researched reason to call, two questions, and a specific next step. Record what the person agreed to before moving on.',
    sections: [
      {
        title: 'Open with context and permission',
        paragraphs: [
          '“Hi [name], this is [rep] from [company]. I’m calling because [relevant context]. Do you have thirty seconds to see if it’s worth a longer conversation?” If the answer is no, respect it and record any opt-out immediately.'
        ]
      },
      {
        title: 'Ask one question at a time',
        paragraphs: [
          'Ask how they handle [specific workflow] today and what happens when it breaks. Stay with the answer that matters to their role. If the call is a fit, connect your next question to the issue they raised.'
        ]
      },
      {
        title: 'Close on the action they accept',
        paragraphs: [
          'Offer a time or ask what would make a follow-up worthwhile. Confirm the meeting time and time zone if they accept. Write a factual outcome and send the agreed detail so the next contact has context.'
        ]
      }
    ],
    download: {
      name: 'Download editable cold calling script',
      href: '/guides/cold-calling-script.txt'
    },
    related: [
      { name: 'Cold calling software', href: '/cold-calling-software' },
      { name: 'Calling campaigns', href: '/features/campaigns' }
    ]
  },
  {
    slug: 'ai-calling-laws',
    title: 'Is AI calling legal? Rules to check before dialing',
    metaTitle: 'AI Calling Laws: Consent, TCPA, Spain & Mexico | Ringee',
    description:
      'Review primary sources on AI-generated voice calls, consent, commercial outreach and opt-outs in the U.S., Spain and Mexico.',
    intro:
      'Permission to call depends on the destination, purpose, recipient and method. A caller using an AI-generated voice should check the rules for that kind of call and keep the evidence of permission before the workflow goes live.',
    sections: [
      {
        title: 'United States: TCPA and FCC rules',
        paragraphs: [
          'The FCC’s 2024 ruling treats AI-generated voices as artificial voices under the TCPA. Calls subject to the rule generally require prior express consent unless an exemption applies. Artificial-voice telemarketing generally requires prior express written consent; review 47 CFR § 64.1200 for the specific restrictions, identification and opt-out requirements.'
        ]
      },
      {
        title: 'Spain: commercial calls and lawful basis',
        paragraphs: [
          'Spain’s General Telecommunications Law protects users from unwanted commercial calls. AEPD Circular 1/2023 explains how consent and other GDPR legal bases apply to commercial calls. Confirm whether the workflow is an automated call without human intervention, since that distinction affects the required consent.'
        ]
      },
      {
        title: 'Mexico: marketing and collections',
        paragraphs: [
          'Review PROFECO’s REPEP rules for covered consumer advertising. Financial-sector outreach and collection activities can be subject to different rules and registers. Confirm obligations for the type of organization, purpose of the call and destination before starting.'
        ]
      },
      {
        title: 'How to set up an accountable workflow',
        paragraphs: [
          'Record who gave permission, when, for which purpose, and from which channel. Apply suppression lists and calling windows. Give operators an opt-out process and review what the agent said and did. Obtain local legal review for sensitive workflows.'
        ]
      }
    ],
    related: [
      { name: 'AI cold calling workflows', href: '/ai-cold-calling' },
      {
        name: 'AI appointment reminder calls',
        href: '/ai-voice-agents/appointment-reminders'
      }
    ],
    sources: [
      {
        name: 'FCC declaratory ruling on AI-generated voices',
        href: 'https://docs.fcc.gov/public/attachments/FCC-24-17A1.pdf'
      },
      {
        name: 'U.S. rule · 47 CFR § 64.1200',
        href: 'https://www.ecfr.gov/current/title-47/section-64.1200'
      },
      {
        name: 'Spain · AEPD Circular 1/2023',
        href: 'https://www.boe.es/buscar/act.php?id=BOE-A-2023-15071'
      },
      {
        name: 'European Union · General Data Protection Regulation',
        href: 'https://eur-lex.europa.eu/eli/reg/2016/679/oj'
      },
      { name: 'Mexico · PROFECO REPEP', href: 'https://repep.profeco.gob.mx/' },
      {
        name: 'Mexico · CONDUSEF REDECO',
        href: 'https://eduweb.condusef.gob.mx/redeco/redeco.aspx'
      }
    ]
  }
];

export function getGuide(slug: string) {
  return GUIDES.find((guide) => guide.slug === slug);
}
