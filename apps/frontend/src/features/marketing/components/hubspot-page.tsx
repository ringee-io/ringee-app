import Image from 'next/image';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  CalendarCheck,
  Check,
  Clock,
  ListChecks,
  MapPin,
  ShieldCheck,
  UserRound,
  UsersRound,
  Voicemail,
  type LucideIcon
} from 'lucide-react';
import type { ReactNode } from 'react';
import { RingeeMark } from '@ringee/frontend-shared/components/ringee-mark';
import { cn } from '@ringee/frontend-shared/lib/utils';

import {
  HUBSPOT,
  HUBSPOT_FAQS,
  HUBSPOT_INBOUND,
  HUBSPOT_OUTBOUND,
  HUBSPOT_PERMISSIONS,
  HUBSPOT_STEPS,
  type HubspotSyncItem
} from '../content/hubspot';
import { CTA, PRICING } from '../site';
import { CtaSection } from './cta-section';
import { DetailLayout } from './detail-layout';
import { FaqSection } from './faq';
import { MarketingLink } from './marketing-link';
import { MarketingVideo } from './marketing-video';
import { RingeeWordmark } from './n8n-logo';
import {
  ButtonLink,
  Card,
  CheckList,
  Container,
  Section,
  SectionHeading
} from './primitives';

/* ------------------------------------------------------------------ */
/* atoms                                                               */
/* ------------------------------------------------------------------ */

/**
 * The official HubSpot logo, unaltered. It identifies the integration, like
 * the partner marks in `company-logos.tsx`; HubSpot's colour appears nowhere
 * else on the page. Height via `className`.
 */
function HubspotLogo({ className }: { className?: string }) {
  return (
    <Image
      src='/companies/hubspot.svg'
      alt='HubSpot'
      width={127}
      height={36}
      unoptimized
      className={cn('w-auto', className)}
    />
  );
}

/** The colour sits on the text: the site's shell makes every `a` inherit its own. */
function TextLink({
  href,
  external = false,
  onDark = false,
  className,
  children
}: {
  href: string;
  external?: boolean;
  /** On the dark band. */
  onDark?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const Icon = external ? ArrowUpRight : ArrowRight;
  return (
    <MarketingLink
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className={cn('group inline-block rounded-md', className)}
    >
      <span
        className={cn(
          'inline-flex items-center gap-1.5 text-sm font-semibold underline-offset-4 group-hover:underline',
          onDark ? 'text-emerald-300' : 'text-emerald-700'
        )}
      >
        {children}
        <Icon className='h-3.5 w-3.5 shrink-0' aria-hidden />
      </span>
    </MarketingLink>
  );
}

function IconTile({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className='inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700'>
      <Icon className='h-5 w-5' aria-hidden />
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* hero and demo                                                       */
/* ------------------------------------------------------------------ */

function Hero() {
  return (
    <Section className='pt-8 pb-12 sm:pt-10 sm:pb-14'>
      <Container>
        <div className='flex items-center gap-4 sm:gap-5'>
          <RingeeWordmark className='h-8 sm:h-9' />
          <span
            aria-hidden
            className='text-muted-foreground text-2xl font-light'
          >
            ×
          </span>
          <HubspotLogo className='h-8 sm:h-9' />
        </div>
        <h1 className='mt-9'>
          The HubSpot dialer that <em>logs the call for you.</em>
        </h1>
        <p className='text-muted-foreground mt-6 max-w-2xl text-base leading-relaxed text-pretty sm:text-lg'>
          Call your HubSpot contacts from the browser. The call, its outcome,
          your notes and the recording land on the contact’s timeline.
        </p>
        <div className='mt-8 flex flex-col gap-3 sm:flex-row'>
          <ButtonLink href={CTA.primary.href}>
            {CTA.primary.label}
            <ArrowRight className='h-4 w-4' aria-hidden />
          </ButtonLink>
          <ButtonLink
            href={HUBSPOT.marketplaceUrl}
            variant='secondary'
            external
            withArrow
          >
            View on the HubSpot Marketplace
          </ButtonLink>
        </div>
        <ul className='text-muted-foreground mt-5 flex flex-col gap-x-6 gap-y-1.5 text-sm sm:flex-row sm:flex-wrap'>
          {[
            'Works with any HubSpot plan, Free included',
            `Unlimited users for $${PRICING.organization.price}/month, plus usage`
          ].map((fact) => (
            <li key={fact} className='flex items-center gap-2'>
              <Check
                className='h-4 w-4 shrink-0 text-emerald-700'
                aria-hidden
              />
              {fact}
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}

function Demo() {
  return (
    <Section id='demo' className='py-12 sm:py-16'>
      <Container>
        <SectionHeading
          eyebrow='34-second demo'
          title='Call in Ringee. Find it in HubSpot.'
          align='left'
        />
        <MarketingVideo id='ringee-for-hubspot' className='mt-8' />
        <p className='text-muted-foreground mt-4 text-sm'>
          Recorded in Ringee and HubSpot with a demo contact.
        </p>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* what syncs                                                          */
/* ------------------------------------------------------------------ */

function SyncPanel({
  to,
  title,
  items,
  className,
  listClassName
}: {
  to: 'ringee' | 'hubspot';
  title: string;
  items: HubspotSyncItem[];
  className?: string;
  listClassName?: string;
}) {
  const ringee = <RingeeWordmark key='ringee' className='h-5' />;
  const hubspot = <HubspotLogo key='hubspot' className='h-5' />;
  return (
    <div className={cn('p-6 sm:p-8', className)}>
      <div aria-hidden className='flex items-center gap-3'>
        {to === 'ringee' ? hubspot : ringee}
        <ArrowRight className='text-muted-foreground h-4 w-4' />
        {to === 'ringee' ? ringee : hubspot}
      </div>
      <h3 className='mt-6 text-xl font-semibold tracking-tight'>{title}</h3>
      <ul className={cn('mt-6 grid gap-x-8 gap-y-6', listClassName)}>
        {items.map(({ name, detail, icon: Icon }) => (
          <li key={name} className='flex items-start gap-3'>
            <Icon
              className='mt-1 h-4 w-4 shrink-0 text-emerald-700'
              aria-hidden
            />
            <div>
              <p className='font-semibold'>{name}</p>
              <p className='text-muted-foreground mt-0.5 text-sm text-pretty'>
                {detail}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function WhatSyncs() {
  return (
    <Section id='what-syncs' className='py-12 sm:py-16'>
      <Container>
        <SectionHeading
          eyebrow='Two-way sync'
          title='What syncs between Ringee and HubSpot'
          description='Contacts come in. What happens on the call goes back.'
          align='left'
        />
        <Card className='mt-10 overflow-hidden p-0'>
          <div className='grid lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]'>
            <SyncPanel
              to='ringee'
              title='Comes into Ringee'
              items={HUBSPOT_INBOUND}
              className='border-border/70 border-b lg:border-r lg:border-b-0'
            />
            <SyncPanel
              to='hubspot'
              title='Goes back to HubSpot'
              items={HUBSPOT_OUTBOUND}
              listClassName='sm:grid-cols-2'
            />
          </div>
          <div className='border-border/70 bg-muted/60 flex flex-col gap-x-10 gap-y-2 border-t px-6 py-4 text-sm sm:px-8 lg:flex-row lg:justify-between'>
            <p className='flex items-start gap-2.5'>
              <ShieldCheck
                className='mt-0.5 h-4 w-4 shrink-0 text-emerald-700'
                aria-hidden
              />
              Ringee fills in empty fields. It never replaces a name, email or
              phone number in HubSpot.
            </p>
            <p className='text-muted-foreground flex items-start gap-2.5'>
              <Clock className='mt-0.5 h-4 w-4 shrink-0' aria-hidden />
              Checks HubSpot every 30 minutes.
            </p>
          </div>
        </Card>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* power dialer                                                        */
/* ------------------------------------------------------------------ */

/** A HubSpot property on the left, the Ringee campaign it fills on the right. */
function CampaignScene() {
  return (
    <div aria-hidden className='w-full max-w-sm shrink-0 text-sm'>
      <div className='border-border/70 bg-background rounded-xl border p-4 shadow-sm'>
        <div className='flex items-center justify-between gap-4'>
          <HubspotLogo className='h-4' />
          <span className='text-muted-foreground text-xs'>Emily Carter</span>
        </div>
        <p className='text-muted-foreground mt-3 text-xs'>Ringee Campaign</p>
        <p className='border-border/70 mt-1 truncate rounded-md border px-2.5 py-1.5 font-mono text-xs'>
          3f1b2c4d-5e6f-4a7b-8c9d
        </p>
      </div>
      <div className='flex justify-center py-2'>
        <ArrowDown className='h-4 w-4 text-emerald-700' />
      </div>
      <div className='rounded-xl border border-emerald-600/40 bg-emerald-500/[0.06] p-4'>
        <div className='flex items-center justify-between gap-4'>
          <span className='flex items-center gap-2 font-semibold'>
            <RingeeMark className='h-4 w-4 text-emerald-700' />
            January demos
          </span>
          <span className='text-muted-foreground text-xs'>24 to call</span>
        </div>
        <div className='bg-background mt-3 flex items-center justify-between gap-4 rounded-lg px-3 py-2'>
          <span className='font-medium'>Emily Carter</span>
          <span className='rounded-full bg-emerald-700 px-2 py-0.5 text-xs font-semibold text-white'>
            Next
          </span>
        </div>
      </div>
    </div>
  );
}

const DIALER_POINTS: { title: string; body: string; icon: LucideIcon }[] = [
  {
    title: 'Local caller ID',
    body: 'Rotate your numbers and match the contact’s area code when you have one.',
    icon: MapPin
  },
  {
    title: 'Calling hours and retries',
    body: 'Campaigns dial only in the hours you set and stop at your retry limit.',
    icon: Clock
  },
  {
    title: 'Do-not-call checks',
    body: 'Every dial checks your do-not-call list first.',
    icon: ListChecks
  }
];

function PowerDialer() {
  return (
    <Section id='power-dialer' className='py-12 sm:py-16'>
      <Container>
        <SectionHeading
          eyebrow='Power dialer for HubSpot'
          title='Turn HubSpot contacts into a calling queue'
          description='Ringee dials the next contact as soon as your rep is free. One at a time, so whoever answers gets a person right away.'
          align='left'
        />
        <div className='mt-10 grid gap-4 md:grid-cols-3'>
          <Card className='flex flex-col gap-8 p-6 sm:p-8 md:col-span-3 md:flex-row md:items-center md:justify-between md:gap-12'>
            <div className='max-w-md'>
              <h3 className='text-2xl font-semibold tracking-tight text-balance'>
                Fill a campaign from HubSpot
              </h3>
              <p className='text-muted-foreground mt-3 text-pretty'>
                Create a contact property called <b>Ringee Campaign</b> and
                paste the campaign’s ID. Those contacts join the queue on the
                next sync.
              </p>
              <TextLink href='/power-dialer' className='mt-5'>
                How the power dialer works
              </TextLink>
            </div>
            <CampaignScene />
          </Card>
          {DIALER_POINTS.map((point) => (
            <Card key={point.title}>
              <IconTile icon={point.icon} />
              <h3 className='mt-4 text-lg font-semibold tracking-tight'>
                {point.title}
              </h3>
              <p className='text-muted-foreground mt-2 text-sm text-pretty'>
                {point.body}
              </p>
            </Card>
          ))}
        </div>
        <p className='text-muted-foreground mt-5 text-sm text-pretty'>
          Campaigns need the {PRICING.organization.name} plan. On{' '}
          {PRICING.freelancer.name}, build a call list from your HubSpot
          contacts and work through it.
        </p>
        <div className='mt-8 rounded-2xl border border-emerald-600/20 bg-emerald-500/[0.06] p-6 sm:p-8'>
          <h3 className='text-lg font-semibold tracking-tight'>
            How is this different from HubSpot’s own power dialer?
          </h3>
          <p className='text-muted-foreground mt-2 max-w-3xl text-pretty'>
            HubSpot’s sales power dialer is available with Sales Hub Enterprise
            and needs a HubSpot-provided number. Ringee’s works with any HubSpot
            plan, Free included, for ${PRICING.organization.price}/month plus
            usage.
          </p>
          <TextLink href={HUBSPOT.nativeDialer.url} external className='mt-4'>
            HubSpot documentation, checked {HUBSPOT.nativeDialer.checkedLabel}
          </TextLink>
        </div>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* AI voice agents, on a dark band                                     */
/* ------------------------------------------------------------------ */

const AGENT_POINTS: { title: string; body: string; icon: LucideIcon }[] = [
  {
    title: 'Voicemail detection',
    body: 'If a machine answers, the agent hangs up or leaves your message.',
    icon: Voicemail
  },
  {
    title: 'Meetings in HubSpot',
    body: 'What the agent books appears on the contact.',
    icon: CalendarCheck
  },
  {
    title: 'On both plans',
    body: `${PRICING.freelancer.name} and ${PRICING.organization.name}. Calls, voice and model usage are billed separately.`,
    icon: UsersRound
  }
];

function FlowRow({
  mark,
  title,
  detail
}: {
  mark: 'hubspot' | 'ringee';
  title: string;
  detail: string;
}) {
  return (
    <li className='flex items-center gap-4 rounded-xl border border-white/10 bg-white/[0.04] p-4'>
      <span className='flex h-10 w-[84px] shrink-0 items-center justify-center rounded-lg bg-white px-2 text-zinc-950'>
        {mark === 'hubspot' ? (
          <HubspotLogo className='h-[18px]' />
        ) : (
          <RingeeMark className='h-5 w-5 text-emerald-700' />
        )}
      </span>
      <span className='min-w-0'>
        <span className='block font-semibold'>{title}</span>
        <span className='block text-sm text-zinc-400'>{detail}</span>
      </span>
    </li>
  );
}

/** What the n8n template does, from the new contact to the logged call. */
function AgentFlow() {
  const wire = <li className='ml-[57px] h-4 w-px bg-emerald-400/50' />;
  // Two wires where the call forks: one into each answer, one out of each.
  const fork = (
    <li className='grid grid-cols-2 gap-3'>
      <span className='ml-[57px] block h-4 w-px bg-emerald-400/50' />
      <span className='ml-[57px] block h-4 w-px bg-emerald-400/50' />
    </li>
  );
  return (
    <figure>
      <figcaption className='sr-only'>
        A new HubSpot contact starts a call from your AI voice agent. If a
        person answers, the conversation starts. If a voicemail answers, the
        agent hangs up or leaves your message. The call is then logged on the
        HubSpot contact.
      </figcaption>
      <ul aria-hidden>
        <FlowRow
          mark='hubspot'
          title='New contact'
          detail='Emily Carter · Demo request'
        />
        {wire}
        <FlowRow
          mark='ringee'
          title='Your agent calls'
          detail='Recorded and transcribed'
        />
        {fork}
        <li className='grid grid-cols-2 gap-3'>
          {[
            {
              icon: UserRound,
              title: 'A person answers',
              detail: 'The conversation starts'
            },
            {
              icon: Voicemail,
              title: 'Voicemail',
              detail: 'Hangs up or leaves your message'
            }
          ].map(({ icon: Icon, title, detail }) => (
            <span
              key={title}
              className='block rounded-xl border border-emerald-400/30 bg-emerald-400/[0.07] p-4'
            >
              <Icon className='h-4 w-4 text-emerald-300' />
              <span className='mt-3 block text-sm font-semibold'>{title}</span>
              <span className='mt-0.5 block text-sm text-zinc-400'>
                {detail}
              </span>
            </span>
          ))}
        </li>
        {fork}
        <FlowRow
          mark='hubspot'
          title='Logged on the contact'
          detail='Outcome and summary'
        />
      </ul>
    </figure>
  );
}

function AgentBand() {
  return (
    <Section id='ai-voice-agents' className='py-12 sm:py-16'>
      <Container>
        <div className='relative overflow-hidden rounded-3xl border border-white/[0.08] bg-zinc-950 px-6 py-10 text-white sm:px-10 sm:py-12'>
          <div
            aria-hidden
            className='pointer-events-none absolute inset-0 bg-[radial-gradient(60%_90%_at_100%_0%,rgba(16,185,129,0.22),transparent_70%)]'
          />
          <div className='relative grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-center lg:gap-14'>
            <div>
              <p className='text-[13px] leading-4 font-semibold tracking-[0.12em] text-emerald-300 uppercase'>
                AI Voice Agents
              </p>
              <h2 className='mt-4 text-3xl font-semibold tracking-tight text-balance sm:text-4xl'>
                Let an agent call every new HubSpot lead
              </h2>
              <p className='mt-5 text-lg leading-relaxed text-pretty text-zinc-300'>
                When a contact is created in HubSpot, your agent calls them.
                When the call ends, its outcome and summary are logged on the
                contact. A ready-made n8n template connects the two.
              </p>
              <ul className='mt-7 flex flex-col gap-4'>
                {AGENT_POINTS.map(({ title, body, icon: Icon }) => (
                  <li key={title} className='flex items-start gap-3'>
                    <Icon
                      className='mt-1 h-4 w-4 shrink-0 text-emerald-300'
                      aria-hidden
                    />
                    <p className='text-zinc-300'>
                      <b className='font-semibold text-white'>{title}.</b>{' '}
                      {body}
                    </p>
                  </li>
                ))}
              </ul>
              <div className='mt-8 flex flex-wrap gap-x-6 gap-y-3'>
                <TextLink href={HUBSPOT.agentTemplateUrl} onDark>
                  Get the n8n template
                </TextLink>
                <TextLink href='/ai-voice-agents' onDark>
                  How AI Voice Agents work
                </TextLink>
              </div>
              <p className='mt-6 text-sm text-zinc-400'>
                Call only people who agreed to hear from you.
              </p>
            </div>
            <AgentFlow />
          </div>
        </div>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* set up                                                              */
/* ------------------------------------------------------------------ */

function SetUp() {
  return (
    <Section id='set-up' className='py-12 sm:py-16'>
      <Container>
        <SectionHeading
          eyebrow='Set up'
          title='Connect Ringee to HubSpot in four steps'
          align='left'
        />
        <ol className='mt-10 grid gap-4 sm:grid-cols-2'>
          {HUBSPOT_STEPS.map((step, index) => (
            <li key={step.title}>
              <Card className='h-full'>
                <span className='inline-flex h-8 w-8 items-center justify-center rounded-full bg-emerald-700 text-sm font-bold text-white'>
                  {index + 1}
                </span>
                <h3 className='mt-4 text-lg font-semibold tracking-tight'>
                  {step.title}
                </h3>
                <p className='text-muted-foreground mt-2 text-sm text-pretty'>
                  {step.body}
                </p>
              </Card>
            </li>
          ))}
        </ol>
        <Card className='mt-4 p-6 sm:p-8'>
          <div className='flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between'>
            <h3 className='text-lg font-semibold tracking-tight'>
              What Ringee can access in HubSpot
            </h3>
            <TextLink href={HUBSPOT.docsUrl} external>
              Setup guide
            </TextLink>
          </div>
          <dl className='mt-5 text-sm'>
            {HUBSPOT_PERMISSIONS.map((permission) => (
              <div
                key={permission.scope}
                className='border-border/60 grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-0.5 border-t py-3 sm:grid-cols-[10rem_9rem_minmax(0,1fr)]'
              >
                <dt className='font-semibold'>{permission.scope}</dt>
                <dd className='text-muted-foreground'>{permission.access}</dd>
                <dd className='text-muted-foreground col-span-2 sm:col-span-1'>
                  {permission.use}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* pricing                                                             */
/* ------------------------------------------------------------------ */

const PLANS = [
  {
    plan: PRICING.freelancer,
    per: '/month for one person',
    items: [
      'HubSpot sync for your own calls',
      'Manual dialer and call lists',
      'AI voice agents with voicemail detection'
    ]
  },
  {
    plan: PRICING.organization,
    per: '/month per organization',
    items: [
      'One HubSpot connection for the whole team',
      'Unlimited users and power dialer campaigns',
      'AI voice agents with voicemail detection'
    ]
  }
];

function Pricing() {
  return (
    <Section id='pricing' className='py-12 sm:py-16'>
      <Container>
        <SectionHeading
          eyebrow='Pricing'
          title='No extra fee for HubSpot'
          description='The integration is included in both plans.'
          align='left'
        />
        <div className='mt-10 grid gap-4 sm:grid-cols-2'>
          {PLANS.map(({ plan, per, items }) => (
            <Card key={plan.name} className='p-6 sm:p-7'>
              <h3 className='font-semibold'>{plan.name}</h3>
              <p className='mt-3 flex flex-wrap items-baseline gap-x-2'>
                <span className='text-5xl font-semibold tracking-tight'>
                  ${plan.price}
                </span>
                <span className='text-muted-foreground text-sm'>{per}</span>
              </p>
              <CheckList className='mt-5 text-sm' items={items} />
            </Card>
          ))}
        </div>
        <div className='mt-5 flex flex-wrap items-baseline gap-x-4 gap-y-2'>
          <p className='text-muted-foreground text-sm text-pretty'>
            Calls, phone numbers and AI usage are billed separately, pay as you
            go.
          </p>
          <TextLink href='/pricing'>See pricing</TextLink>
        </div>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* page                                                                */
/* ------------------------------------------------------------------ */

const RELATED: [string, string][] = [
  ['Power dialer', '/power-dialer'],
  ['AI Voice Agents', '/ai-voice-agents'],
  ['CRM sync', '/features/crm-sync'],
  ['n8n', '/integrations/n8n'],
  ['Attio', '/integrations/attio'],
  ['Odoo', '/integrations/odoo'],
  ['All integrations', '/integrations']
];

export function HubspotIntegrationPage() {
  return (
    <DetailLayout
      items={[
        { name: 'Home', href: '/' },
        { name: 'Integrations', href: '/integrations' },
        { name: 'HubSpot', href: '/integrations/hubspot' }
      ]}
      cta={
        <CtaSection
          title='Your next HubSpot call logs itself.'
          description='Get Ringee access, connect HubSpot and call your first contact.'
          primaryLabel={CTA.primary.label}
          secondaryHref={HUBSPOT.docsUrl}
          secondaryLabel='Read the setup guide'
        />
      }
    >
      <Hero />
      <Demo />
      <WhatSyncs />
      <PowerDialer />
      <AgentBand />
      <SetUp />
      <Pricing />
      <FaqSection faqs={HUBSPOT_FAQS} />
      <Section className='py-6 sm:py-8'>
        <Container>
          <nav
            aria-label='Related'
            className='flex flex-wrap items-center gap-2 text-sm'
          >
            <span className='text-muted-foreground mr-2'>Related</span>
            {RELATED.map(([label, href]) => (
              <MarketingLink
                key={href}
                href={href}
                className='border-border/70 hover:border-foreground/30 hover:text-foreground text-muted-foreground rounded-full border px-3 py-1 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:outline-none'
              >
                {label}
              </MarketingLink>
            ))}
          </nav>
        </Container>
      </Section>
    </DetailLayout>
  );
}
