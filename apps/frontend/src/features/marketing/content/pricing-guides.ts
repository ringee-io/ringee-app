type SeatPlan = { name: string; monthlyPerSeat: number };

export type PricingGuide = {
  slug: string;
  name: string;
  title: string;
  description: string;
  overview: string;
  buyerFit: string;
  billing:
    | {
        kind: 'seats';
        terms: string;
        currency: 'USD' | 'EUR';
        minimum: number;
        plans: SeatPlan[];
      }
    | {
        kind: 'usage';
        unit: string;
        minutes: number;
        prices: { name: string; monthly: number; perMinute: number }[];
      }
    | { kind: 'quote'; questions: string[] }
    | { kind: 'comparison' };
  source: string;
};

export const PRICING_CHECKED_ON = '2026-12-19';
export const PRICING_REVIEW_BY = '2027-03-19';

export const PRICING_GUIDES: PricingGuide[] = [
  {
    slug: 'quo',
    name: 'Quo (OpenPhone)',
    title: 'Quo (OpenPhone) Pricing: Plans and Team Costs | Ringee',
    description:
      'See Quo’s Starter, Business and Scale pricing and compare the annual-billing cost of 5, 10 and 25 seats.',
    overview:
      'Quo sells business phone plans per user. Business and Scale add more call handling and administration. Budget separately for additional numbers, messaging and any usage your plan charges separately.',
    buyerFit:
      'Quo fits a team whose daily work revolves around a shared U.S. or Canadian business number and texting. Compare a sales dialer separately if you need a campaign queue and callbacks.',
    billing: {
      kind: 'seats',
      terms: 'USD per month, billed annually. Base subscription only.',
      currency: 'USD',
      minimum: 1,
      plans: [
        { name: 'Starter', monthlyPerSeat: 15 },
        { name: 'Business', monthlyPerSeat: 23 },
        { name: 'Scale', monthlyPerSeat: 35 }
      ]
    },
    source: 'https://www.quo.com/pricing'
  },
  {
    slug: 'nooks',
    name: 'Nooks',
    title: 'Nooks Pricing: Quotes, Seats and Team Costs | Ringee',
    description:
      'Nooks publishes custom pricing. Compare the seat minimum, dialer and coaching costs to request for 5, 10 or 25 reps.',
    overview:
      'Nooks asks buyers to contact sales for a custom quote. Its public page does not give a price per seat or a minimum contract that you can reliably use to budget.',
    buyerFit:
      'Consider Nooks if coaching and call blocks are central to your sales program. Ask your reps to test the dialer workflow during a demo before buying a larger engagement package.',
    billing: {
      kind: 'quote',
      questions: [
        'Ask whether the dialer, coaching and analytics are priced separately.',
        'Request minimum seats, contract term, included numbers and usage charges in writing.'
      ]
    },
    source: 'https://www.nooks.ai/pricing'
  },
  {
    slug: 'aircall',
    name: 'Aircall',
    title: 'Aircall Pricing: Plans & Real Cost per Team | Ringee',
    description:
      'Compare Aircall’s Essentials and Professional plans for 5, 10 and 25 seats, including the minimum and costs to check.',
    overview:
      'Aircall prices Essentials and Professional by license, with a three-license minimum for either tier. Enterprise is quote-based. The plan price is separate from optional numbers, AI usage and add-ons.',
    buyerFit:
      'Aircall is well suited to teams that use inbound queues, phone menus and helpdesk integrations as part of a broader voice operation.',
    billing: {
      kind: 'seats',
      terms:
        'USD per license per month on annual billing, with a three-license minimum on the plans shown.',
      currency: 'USD',
      minimum: 3,
      plans: [
        { name: 'Essentials', monthlyPerSeat: 30 },
        { name: 'Professional', monthlyPerSeat: 50 }
      ]
    },
    source: 'https://aircall.io/pricing/'
  },
  {
    slug: 'justcall',
    name: 'JustCall',
    title: 'JustCall Pricing: Team, Pro and Pro Plus | Ringee',
    description:
      'Compare JustCall’s published pricing for 5, 10 and 25 users. Check the seat minimum, dialing products and usage before buying.',
    overview:
      'JustCall lists Team, Pro and Pro Plus plans per user. Confirm which sales dialer mode, AI features and messaging allowances are included for your team and region. Business uses custom pricing.',
    buyerFit:
      'JustCall is worth a look for teams whose reps call and message from the same phone system. Trial the exact plan that includes the dialing mode you need.',
    billing: {
      kind: 'seats',
      terms:
        'USD per user per month, billed annually. JustCall lists a two-seat minimum on the base plan.',
      currency: 'USD',
      minimum: 2,
      plans: [
        { name: 'Team', monthlyPerSeat: 29 },
        { name: 'Pro', monthlyPerSeat: 49 },
        { name: 'Pro Plus', monthlyPerSeat: 89 }
      ]
    },
    source:
      'https://help.justcall.io/en/articles/10323630-understanding-justcall-pricing-a-comprehensive-guide-to-plans-and-costs'
  },
  {
    slug: 'retell-ai',
    name: 'Retell AI',
    title: 'Retell AI Pricing per Minute, Explained | Ringee',
    description:
      'See how Retell AI’s published per-minute range affects a 1,000-call workload and which model, voice and phone charges to check.',
    overview:
      'Retell AI lists a pay-as-you-go range of $0.07–$0.44 per voice-agent minute. Your configuration determines the actual rate. Review the model, voice, telephony, concurrency and add-ons in the official calculator.',
    buyerFit:
      'Retell AI fits buyers building a stand-alone voice-agent operation. Test the agent, handoff and integration paths alongside the per-minute rate.',
    billing: {
      kind: 'usage',
      unit: '1,000 calls averaging 2 connected minutes',
      minutes: 2000,
      prices: [
        { name: 'Low end of published range', monthly: 0, perMinute: 0.07 },
        { name: 'High end of published range', monthly: 0, perMinute: 0.44 }
      ]
    },
    source: 'https://www.retellai.com/pricing'
  },
  {
    slug: 'bland-ai',
    name: 'Bland AI',
    title: 'Bland AI Pricing: Plan Fees and Voice Minutes | Ringee',
    description:
      'Compare two published Bland AI plan fees and per-minute voice rates. See how a 2,000-minute workload changes the total.',
    overview:
      'Bland AI lists Start at $0 per month plus $0.14 per minute and Build at $299 per month plus $0.12 per minute. Check telephony, failed calls, transfer and concurrency terms for your specific setup.',
    buyerFit:
      'Bland AI can suit teams that want to program voice workflows and model cost by call volume. Test your carrier and call transfers before buying based on the base rate.',
    billing: {
      kind: 'usage',
      unit: '2,000 billed voice minutes in one month',
      minutes: 2000,
      prices: [
        { name: 'Start', monthly: 0, perMinute: 0.14 },
        { name: 'Build', monthly: 299, perMinute: 0.12 }
      ]
    },
    source: 'https://www.bland.ai/pricing'
  },
  {
    slug: 'vapi',
    name: 'Vapi',
    title: 'Vapi Pricing: Hosting, Models and Telephony | Ringee',
    description:
      'Vapi lists hosting at $0.05 per minute. Estimate the hosting portion and find out which voice, model and phone charges to add.',
    overview:
      'Vapi lists a $0.05-per-minute hosting charge on its public pricing page. Voice, transcription, model and telephony costs depend on how you configure your stack and can add to the platform charge.',
    buyerFit:
      'Vapi can suit a development team that wants control over voice providers and call logic. Budget engineering and integration work separately from minutes.',
    billing: {
      kind: 'usage',
      unit: '2,000 minutes of Vapi hosting only',
      minutes: 2000,
      prices: [{ name: 'Public hosting rate', monthly: 0, perMinute: 0.05 }]
    },
    source: 'https://vapi.ai/pricing'
  },
  {
    slug: 'kixie',
    name: 'Kixie',
    title: 'Kixie Pricing: PowerDialer Plans and Quotes | Ringee',
    description:
      'Compare Kixie’s Professional, Single-Line and Multi-Line PowerDialer plans and the questions that determine your team quote.',
    overview:
      'Kixie publishes a plan matrix for Professional, Single-Line PowerDialer and Multi-Line PowerDialer. Ask for a written quote for your team size and selected dialing mode.',
    buyerFit:
      'Kixie can suit a sales team that prioritizes power dialer workflows and its particular CRM integrations. Try the relevant line mode while measuring answer and follow-up handling.',
    billing: {
      kind: 'quote',
      questions: [
        'Quote the intended PowerDialer mode, local presence and CRM integration.',
        'Ask for included calling regions and what triggers any usage surcharge.'
      ]
    },
    source: 'https://www.kixie.com/pricing/'
  },
  {
    slug: 'cloudtalk',
    name: 'CloudTalk',
    title: 'CloudTalk Pricing: Plans, Dialer and Usage | Ringee',
    description:
      'Use the CloudTalk pricing page to check your currency, seats, dialer add-ons, calling bundles and AI voice costs.',
    overview:
      'CloudTalk publishes per-user business phone plans with currency and billing options. Check the selected market, calling bundle and required sales dialer mode. Its pricing page lists dialer and voice-agent options separately.',
    buyerFit:
      'CloudTalk can fit teams that need inbound routing and outbound dialing together. Build the seat quote around who actually needs the dialer and which destinations they call.',
    billing: {
      kind: 'seats',
      terms:
        'Published euro prices per user per month with annual billing. Numbers, bundles and usage are extra.',
      currency: 'EUR',
      minimum: 1,
      plans: [
        { name: 'Starter + AI Power Dialer', monthlyPerSeat: 40 },
        { name: 'Essential + AI Power Dialer', monthlyPerSeat: 44 },
        { name: 'Expert (includes Power mode)', monthlyPerSeat: 49 }
      ]
    },
    source: 'https://www.cloudtalk.io/pricing/'
  },
  {
    slug: 'orum',
    name: 'Orum',
    title: 'Orum Pricing: Plans, Seats and Quote Questions | Ringee',
    description:
      'Orum publishes plan features. Use a team quote to check seat minimums, included dialing and coaching before comparing the cost.',
    overview:
      'Orum publishes plan features on its pricing page and directs buyers to sales for plan pricing. Request the tier, minimum number of seats and contract term in writing.',
    buyerFit:
      'Orum may suit larger outbound teams that want coordinated call blocks, coaching and additional dialing modes. Compare the contract with your expected rep count and the modes the team will actually use.',
    billing: {
      kind: 'quote',
      questions: [
        'Ask for separate prices by team size and dialer mode.',
        'Confirm whether caller ID, integrations, training and coaching are included.'
      ]
    },
    source: 'https://www.orum.com/pricing'
  },
  {
    slug: 'phoneburner',
    name: 'PhoneBurner',
    title: 'PhoneBurner Pricing: Team Plans and Seat Costs | Ringee',
    description:
      'Compare PhoneBurner’s Standard, Professional and Premium plans, then check the per-seat quote for your headcount.',
    overview:
      'PhoneBurner prices human power-dialer plans by user. The vendor lists tier features and offers a discount on annual agreements. Ask for the current rates for your billing term, with numbers and optional services itemized.',
    buyerFit:
      'PhoneBurner fits a team focused on human power dialing and post-call workflows. Test how your lists, follow-ups and CRM data move between systems.',
    billing: {
      kind: 'quote',
      questions: [
        'Request current rates for Standard, Professional and Premium on the same billing term.',
        'Confirm the price of numbers and add-on services for each dialing user.'
      ]
    },
    source: 'https://www.phoneburner.com/pricing'
  },
  {
    slug: 'synthflow',
    name: 'Synthflow',
    title: 'Synthflow Pricing: Enterprise Voice AI Quotes | Ringee',
    description:
      'Synthflow publishes quote-based enterprise pricing. Find the questions to ask about capacity, workflows and telephony.',
    overview:
      'Synthflow’s pricing page directs buyers to enterprise quotes and does not publish a standard per-minute price. Ask how your committed call volume, telephony and service requirements affect the quote.',
    buyerFit:
      'Synthflow may fit a contact-center team that wants a managed no-code voice stack with enterprise configuration and support.',
    billing: {
      kind: 'quote',
      questions: [
        'Ask for included minutes and any overage or concurrency charges.',
        'Confirm the price of telephony, implementation, support, data residency and integrations.'
      ]
    },
    source: 'https://synthflow.ai/pricing'
  },
  {
    slug: 'power-dialer',
    name: 'Power dialer',
    title: 'Power Dialer Pricing: What 5, 10 and 25 Reps Pay | Ringee',
    description:
      'Compare per-user and flat power dialer pricing for 5, 10 and 25 reps. Include minimum seats, numbers and usage in your budget.',
    overview:
      'Build a dialer budget from the number of paid seats, the minimum contract, call usage and numbers. Per-seat subscriptions rise with each rep. A flat organization subscription keeps the platform fee constant.',
    buyerFit:
      'Compare products that support your dialing mode, number inventory, CRM and opt-out workflow. The least expensive base plan can leave out a required feature.',
    billing: { kind: 'comparison' },
    source: 'https://www.ringee.io/pricing'
  }
];

export function getPricingGuide(slug: string) {
  return PRICING_GUIDES.find((guide) => guide.slug === slug);
}
