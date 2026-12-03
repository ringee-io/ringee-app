import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Download,
  Info,
  Phone,
  Send,
  ShieldCheck,
  Zap,
  type LucideIcon
} from 'lucide-react';
import type { ReactNode } from 'react';
import { RingeeMark } from '@ringee/frontend-shared/components/ringee-mark';
import { cn } from '@ringee/frontend-shared/lib/utils';

import {
  N8N,
  N8N_CAPABILITIES,
  N8N_EVENTS,
  N8N_FAQS,
  N8N_TEMPLATES,
  N8N_USE_CASES,
  type N8nUseCase
} from '../content/n8n';
import { CTA, DOCS_API_URL, DOCS_MCP_URL, PRICING, SIGN_UP_URL } from '../site';
import { CtaSection } from './cta-section';
import { DetailLayout } from './detail-layout';
import { FaqSection } from './faq';
import { N8nDemoVideo } from './n8n-demo-video';
import { N8nLink } from './n8n-link';
import { N8nMark, RingeeN8nLockup } from './n8n-logo';
import {
  Card,
  CheckList,
  Container,
  Eyebrow,
  Section,
  SectionHeading
} from './primitives';
import { TeamPlanNote } from './team-plan-note';
import styles from './n8n-page.module.css';
import { CommercialN8nTemplateCollection } from './n8n-commercial';

/* ------------------------------------------------------------------ */
/* atoms                                                               */
/* ------------------------------------------------------------------ */

/** A small neutral pill: an app a template connects, or an operation. */
function Chip({
  children,
  mono = false,
  className
}: {
  children: ReactNode;
  mono?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'border-border/70 bg-background/60 text-muted-foreground inline-flex items-center rounded-md border px-2 py-0.5 text-xs',
        mono && 'font-mono text-[11px]',
        className
      )}
    >
      {children}
    </span>
  );
}

/** The emerald icon tile used across Ringee's marketing cards. */
function IconTile({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className='inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'>
      <Icon className='h-5 w-5' aria-hidden />
    </span>
  );
}

const TEMPLATE_BY_ID = new Map(
  N8N_TEMPLATES.map((template) => [template.id, template])
);

/* ------------------------------------------------------------------ */
/* hero                                                                */
/* ------------------------------------------------------------------ */

function Hero() {
  return (
    <Section className='pt-8 pb-12 sm:pt-10 sm:pb-14'>
      <Container>
        <RingeeN8nLockup size='lg' />
        <h1 className='mt-9 max-w-3xl text-4xl leading-[1.06] font-semibold tracking-[-0.045em] text-balance sm:text-5xl xl:text-[3.5rem]'>
          Give your n8n workflows the power to{' '}
          <span className='text-emerald-700 dark:text-emerald-400'>
            make real phone calls.
          </span>
        </h1>
        <p className='text-muted-foreground mt-6 max-w-2xl text-base leading-relaxed text-pretty sm:text-lg'>
          Start an AI voice call from any workflow, then send the outcome,
          summary and transcript to your CRM, Slack or next step.
        </p>
        <div className='mt-8 flex flex-col gap-3 sm:flex-row'>
          <N8nLink
            href={CTA.primary.href}
            action='access_request'
            placement='hero'
            variant='primary'
          >
            {CTA.primary.label}
            <ArrowRight className='h-4 w-4' aria-hidden />
          </N8nLink>
          <N8nLink
            href='#templates'
            action='templates'
            placement='hero'
            variant='secondary'
          >
            Browse {N8N_TEMPLATES.length} templates
          </N8nLink>
        </div>
        <TeamPlanNote ai className='mt-4 text-left' />
        <ul
          aria-label='Availability'
          className='mt-8 flex flex-wrap items-center gap-2 text-xs font-medium'
        >
          <li>
            <N8nLink
              href={N8N.npmUrl}
              action='npm'
              placement='hero'
              variant='plain'
              external
              className='border-border/70 bg-background/60 hover:border-foreground/30 inline-flex items-center gap-2 rounded-full border px-3 py-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:outline-none'
            >
              <span className='font-mono'>{N8N.packageName}</span>
              <span className='text-muted-foreground'>
                v{N8N.packageVersion} on npm
              </span>
              <ArrowUpRight
                className='text-muted-foreground h-3.5 w-3.5'
                aria-hidden
              />
            </N8nLink>
          </li>
          <li className='inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-emerald-800 dark:text-emerald-300'>
            <ShieldCheck className='h-4 w-4 shrink-0' aria-hidden />
            {N8N.availability.cloud}
          </li>
          <li className='border-border/70 bg-background/60 text-muted-foreground inline-flex items-center gap-2 rounded-full border px-3 py-1.5'>
            {N8N.availability.selfHosted}
          </li>
        </ul>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* how it works: an example workflow, drawn like an n8n canvas         */
/* ------------------------------------------------------------------ */

type FlowNode = {
  title: string;
  detail: string;
  /** Ringee nodes carry the Ringee mark; the rest their own icon. */
  ringee?: boolean;
  icon?: LucideIcon;
  trigger?: boolean;
};

const FLOW: FlowNode[] = [
  {
    title: 'New lead',
    detail: 'Form, CRM or sheet',
    icon: Zap,
    trigger: true
  },
  { title: 'Start Call', detail: 'Your AI voice agent calls', ringee: true },
  {
    title: 'Get Call Result',
    detail: 'Outcome, summary, transcript',
    ringee: true
  },
  { title: 'Next step', detail: 'CRM, Slack or email', icon: Send }
];

/** Get Call Result's own field names, with sample values. */
const RESULT_FIELDS: { field: string; value: string; accent?: boolean }[] = [
  { field: 'status', value: '"completed"' },
  { field: 'outcome', value: '"interested"', accent: true },
  { field: 'sentiment', value: '"positive"' },
  { field: 'summary', value: '"Wants a demo next Tuesday."' },
  { field: 'extractedData', value: '{ "team_size": "12" }' }
];

function FlowTile({ node }: { node: FlowNode }) {
  const Icon = node.icon;
  return (
    <span
      className={cn(
        'bg-card relative z-10 flex h-16 w-16 shrink-0 items-center justify-center border shadow-sm',
        node.trigger ? 'rounded-l-[2rem] rounded-r-2xl' : 'rounded-2xl',
        node.ringee
          ? 'border-emerald-500/50 text-emerald-700 shadow-emerald-700/10 dark:text-emerald-400'
          : 'border-border text-foreground'
      )}
    >
      {node.ringee ? (
        <RingeeMark className='h-7 w-7' />
      ) : Icon ? (
        <Icon className='h-6 w-6' aria-hidden />
      ) : null}
    </span>
  );
}

function HowItWorks() {
  return (
    <Section id='how-it-works' className='py-12 sm:py-16'>
      <Container>
        <SectionHeading
          eyebrow='How it works'
          title='Trigger, call, result.'
          description='n8n starts the call. Your Ringee AI voice agent holds the conversation. n8n gets the result and runs the next step.'
          align='left'
        />
        <figure className='border-border/70 bg-muted/30 relative mt-10 overflow-hidden rounded-3xl border p-6 sm:p-10'>
          {/* The canvas texture n8n draws behind a workflow. */}
          <div
            aria-hidden
            className='pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgba(0,0,0,0.08)_1px,transparent_0)] [background-size:18px_18px] dark:bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,0.07)_1px,transparent_0)]'
          />
          <figcaption className='text-muted-foreground relative mb-8 flex items-center justify-between gap-3 text-xs'>
            <span className='inline-flex items-center gap-2 font-medium'>
              <N8nMark className='h-3' />
              Example workflow
            </span>
            <span className='font-mono'>4 nodes</span>
          </figcaption>

          <ol className='relative grid gap-6 sm:grid-cols-4 sm:gap-3'>
            {/* The wire: across on wide screens, down when the nodes stack. */}
            <span
              aria-hidden
              className='bg-border absolute top-8 right-[12.5%] left-[12.5%] hidden h-px sm:block'
            >
              <span className={cn('absolute inset-0', styles.wire)} />
            </span>
            <span
              aria-hidden
              className='bg-border absolute top-8 bottom-8 left-8 w-px sm:hidden'
            >
              <span className={cn('absolute inset-0', styles.wireVertical)} />
            </span>
            {FLOW.map((node) => (
              <li
                key={node.title}
                className='relative flex items-center gap-4 sm:flex-col sm:gap-3 sm:text-center'
              >
                <FlowTile node={node} />
                <div className='min-w-0'>
                  <p className='text-sm font-semibold'>{node.title}</p>
                  <p className='text-muted-foreground mt-0.5 text-xs leading-relaxed'>
                    {node.detail}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          {/* Get Call Result's output, hanging from its node: on the same
              four columns as the nodes, centred under the third. */}
          <div className='relative mt-10 sm:grid sm:grid-cols-4 sm:gap-3'>
            <div className='relative sm:col-span-3 sm:col-start-2'>
              <span
                aria-hidden
                className='absolute bottom-full left-1/2 hidden h-10 border-l border-dashed border-emerald-500/50 sm:block'
              />
              <div className='border-border/70 bg-card overflow-hidden rounded-2xl border shadow-sm'>
                <div className='border-border/60 flex items-center justify-between gap-3 border-b px-4 py-2.5'>
                  <span className='inline-flex items-center gap-2 text-xs font-medium'>
                    <RingeeMark className='h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400' />
                    Get Call Result · output
                  </span>
                  <span className='text-muted-foreground font-mono text-[10px] tracking-widest uppercase'>
                    Sample
                  </span>
                </div>
                <dl className='divide-border/50 divide-y font-mono text-xs'>
                  {RESULT_FIELDS.map((row) => (
                    <div
                      key={row.field}
                      className='flex items-baseline justify-between gap-4 px-4 py-2'
                    >
                      <dt className='text-muted-foreground shrink-0'>
                        {row.field}
                      </dt>
                      <dd
                        className={cn(
                          'min-w-0 text-right',
                          row.accent
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-foreground'
                        )}
                      >
                        {row.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </div>
        </figure>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* use cases                                                           */
/* ------------------------------------------------------------------ */

/** A Google Calendar event after the reminder call: green means confirmed. */
function AppointmentScene() {
  return (
    <div
      aria-hidden
      className='border-border/70 bg-background/80 w-full max-w-xs rounded-xl border p-4 shadow-sm'
    >
      <div className='text-muted-foreground flex items-center justify-between text-[11px]'>
        <span>Google Calendar</span>
        <span>Tomorrow · 10:00</span>
      </div>
      <div className='mt-3 flex gap-3'>
        <span className='w-1 shrink-0 rounded-full bg-emerald-500' />
        <p className='min-w-0 truncate py-0.5 text-sm font-semibold'>
          Check-up · Marta Ibáñez
        </p>
      </div>
      <div className='mt-4 flex flex-wrap items-center gap-2 text-[11px] font-medium'>
        <span className='border-border/70 text-muted-foreground inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5'>
          <Phone className='h-3 w-3' />
          Called by Ringee
        </span>
        <span className='inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2 py-0.5 text-emerald-700 dark:text-emerald-300'>
          <Check className='h-3 w-3' />
          Confirmed
        </span>
      </div>
    </div>
  );
}

/** The Slack message the transcripts template posts after a call. */
function SlackScene() {
  return (
    <div
      aria-hidden
      className='border-border/70 bg-background/80 w-full max-w-sm rounded-xl border p-4 shadow-sm'
    >
      <p className='text-muted-foreground text-[11px] font-medium'>
        # sales-calls
      </p>
      <div className='mt-3 flex gap-3'>
        <span className='border-border/70 bg-card flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border'>
          <N8nMark className='h-2.5' />
        </span>
        <div className='min-w-0 text-sm'>
          <p className='text-xs'>
            <span className='font-semibold'>n8n</span>{' '}
            <span className='text-muted-foreground'>10:42</span>
          </p>
          <p className='mt-1'>
            Call with Marta Ibáñez ·{' '}
            <span className='font-medium text-emerald-700 dark:text-emerald-400'>
              interested
            </span>
          </p>
          <p className='text-muted-foreground mt-1 text-xs'>
            “Wants a demo next Tuesday. Team of 12, calling Mexico and Spain.”
          </p>
        </div>
      </div>
    </div>
  );
}

/** The wide use-case cards, keyed by template; the rest have no scene. */
const USE_CASE_SCENES: Partial<Record<string, () => ReactNode>> = {
  '01-ai-appointment-reminder': AppointmentScene,
  '09-call-transcripts-to-slack': SlackScene
};

function UseCaseCard({ useCase }: { useCase: N8nUseCase }) {
  const Scene = USE_CASE_SCENES[useCase.template];
  const template = TEMPLATE_BY_ID.get(useCase.template);
  return (
    <Card
      className={cn(
        'flex h-full flex-col',
        Scene &&
          'relative overflow-hidden sm:col-span-2 sm:flex-row sm:items-center sm:justify-between sm:gap-8 sm:p-8'
      )}
    >
      {Scene ? (
        <div
          aria-hidden
          className='pointer-events-none absolute -top-20 -right-20 h-56 w-56 rounded-full bg-emerald-500/10 blur-3xl'
        />
      ) : null}
      <div className='relative flex flex-1 flex-col'>
        <IconTile icon={useCase.icon} />
        <h3
          className={cn(
            'mt-4 font-semibold tracking-tight',
            Scene ? 'text-2xl' : 'text-lg'
          )}
        >
          {useCase.title}
        </h3>
        <p className='text-muted-foreground mt-2 text-sm leading-relaxed text-pretty'>
          {useCase.description}
        </p>
        {template ? (
          <N8nLink
            href={`#template-${template.id}`}
            action='templates'
            placement='use_case'
            className='mt-4'
          >
            {template.title}
            <ArrowRight className='h-3.5 w-3.5' aria-hidden />
          </N8nLink>
        ) : null}
      </div>
      {Scene ? (
        <div className='relative mt-6 flex justify-center sm:mt-0 sm:shrink-0'>
          <Scene />
        </div>
      ) : null}
    </Card>
  );
}

function UseCases() {
  return (
    <Section id='use-cases' className='py-12 sm:py-16'>
      <Container>
        <SectionHeading
          eyebrow='Use cases'
          title='What you can build'
          description='Each one is a template you can import and adapt.'
          align='left'
        />
        <div className='mt-10 grid gap-4 sm:grid-cols-2'>
          {N8N_USE_CASES.map((useCase) => (
            <UseCaseCard key={useCase.title} useCase={useCase} />
          ))}
        </div>
        <p className='text-muted-foreground mt-6 flex items-start gap-2.5 text-sm text-pretty'>
          <ShieldCheck
            className='mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400'
            aria-hidden
          />
          Call only people who agreed to hear from you, at suitable hours.
          Ringee enforces Do-Not-Call and credit checks; your workflow supplies
          consent and eligibility.
        </p>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* the n8n AI Agent, on a dark band                                    */
/* ------------------------------------------------------------------ */

type ChatLine =
  | { from: 'you' | 'agent'; text: string }
  | { from: 'tool'; text: string; result?: string };

/** The conversation template 10 is built for, with its own tool names. */
const AGENT_CHAT: ChatLine[] = [
  { from: 'you', text: 'Call Marta and confirm tomorrow at 10:00.' },
  { from: 'tool', text: 'Find contact' },
  { from: 'agent', text: 'Found Marta Ibáñez. Shall I call her now?' },
  { from: 'you', text: 'Yes.' },
  { from: 'tool', text: 'Start call' },
  { from: 'tool', text: 'Get call result', result: 'confirmed' },
  { from: 'agent', text: 'Marta confirmed tomorrow at 10:00.' }
];

function AgentChat() {
  return (
    <div
      aria-hidden
      className='rounded-2xl border border-white/10 bg-white/[0.03] p-4 shadow-2xl shadow-black/40 sm:p-5'
    >
      <div className='flex items-center justify-between border-b border-white/10 pb-3 text-xs text-zinc-400'>
        <span className='inline-flex items-center gap-2 font-medium text-zinc-200'>
          <N8nMark className='h-2.5' />
          Phone assistant
        </span>
        <span className='font-mono'>n8n AI Agent</span>
      </div>
      <ul className='mt-4 flex flex-col gap-2.5 text-sm'>
        {AGENT_CHAT.map((line) =>
          line.from === 'tool' ? (
            <li
              key={line.text}
              className='flex items-start gap-2 font-mono text-[11px] leading-relaxed text-zinc-400'
            >
              <RingeeMark className='mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400' />
              <span className='min-w-0 flex-1'>{line.text}</span>
              {line.result ? (
                <span className='shrink-0 rounded border border-emerald-400/40 px-1.5 text-emerald-300'>
                  {line.result}
                </span>
              ) : (
                <Check className='mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400' />
              )}
            </li>
          ) : (
            <li
              key={line.text}
              className={cn(
                'max-w-[85%] rounded-2xl px-3.5 py-2 leading-relaxed',
                line.from === 'you'
                  ? 'self-end rounded-br-md bg-emerald-600 text-white'
                  : 'self-start rounded-bl-md bg-white/[0.07] text-zinc-100'
              )}
            >
              {line.text}
            </li>
          )
        )}
      </ul>
    </div>
  );
}

function AgentToolBand() {
  return (
    <Section id='ai-agent-tool' className='py-10 sm:py-14'>
      <Container>
        <div className='relative overflow-hidden rounded-3xl border border-white/[0.08] bg-zinc-950 px-6 py-10 text-white sm:px-10 sm:py-12'>
          <div
            aria-hidden
            className='pointer-events-none absolute inset-0 bg-[radial-gradient(60%_90%_at_100%_0%,rgba(16,185,129,0.25),transparent_70%)]'
          />
          {/* `grid-cols-1` is minmax(0, 1fr): the one-line code below scrolls
              inside its box instead of widening the column on a phone. */}
          <div className='relative grid grid-cols-1 gap-10 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] xl:items-center'>
            <div>
              <p className='text-sm font-semibold tracking-wide text-emerald-300 uppercase'>
                n8n AI Agent tool
              </p>
              <h2 className='mt-4 text-3xl font-bold tracking-tight text-balance sm:text-4xl'>
                Give your AI agent a phone.
              </h2>
              <p className='mt-5 text-lg leading-relaxed text-pretty text-zinc-300'>
                Attach Ringee to a native n8n AI Agent. It finds the contact,
                checks with you, starts the call and reads the result. The
                conversation itself runs in Ringee.
              </p>
              <div className='mt-6'>
                <p className='text-sm leading-relaxed text-zinc-300'>
                  Available on n8n Cloud with the verified Ringee node
                  installed.
                </p>
                <p className='mt-3 text-xs text-zinc-400'>
                  On self-hosted n8n, allow community nodes as tools:
                </p>
                <code className='mt-2 block overflow-x-auto rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 font-mono text-[11px] whitespace-nowrap text-zinc-200'>
                  N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true
                </code>
              </div>
              <div className='mt-6 flex flex-wrap gap-x-6 gap-y-2'>
                <N8nLink
                  href={N8N.toolsDocsUrl}
                  action='documentation'
                  placement='ai_tools'
                  external
                  className='text-emerald-300 dark:text-emerald-300'
                >
                  AI Agent Tool guide
                  <ArrowUpRight className='h-3.5 w-3.5' aria-hidden />
                </N8nLink>
                <N8nLink
                  href='#template-10-ai-agent-that-makes-phone-calls'
                  action='templates'
                  placement='ai_tools'
                  className='text-emerald-300 dark:text-emerald-300'
                >
                  Get the template
                  <ArrowRight className='h-3.5 w-3.5' aria-hidden />
                </N8nLink>
              </div>
            </div>
            <AgentChat />
          </div>
        </div>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* inside the node                                                     */
/* ------------------------------------------------------------------ */

const ACTION_COUNT = N8N_CAPABILITIES.reduce(
  (total, capability) => total + capability.operations.length,
  0
);

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <p className='flex items-baseline gap-3'>
      <span className='text-6xl font-semibold tracking-[-0.05em] text-emerald-700 tabular-nums dark:text-emerald-400'>
        {value}
      </span>
      <span className='text-lg font-semibold'>{label}</span>
    </p>
  );
}

function InsideTheNode() {
  return (
    <Section id='inside-the-node' className='py-12 sm:py-16'>
      <Container>
        <SectionHeading
          eyebrow='Inside the node'
          title='Everything the Ringee node does'
          description='Set up agents, calendars and numbers in Ringee. Use them from any workflow.'
          align='left'
        />
        <Card className='mt-10 p-6 sm:p-8'>
          <div className='flex flex-wrap items-end justify-between gap-x-6 gap-y-2'>
            <Stat value={ACTION_COUNT} label='actions' />
            <p className='text-muted-foreground pb-2 text-sm'>
              In the Ringee node, across {N8N_CAPABILITIES.length} resources
            </p>
          </div>
          <ul className='mt-6 grid gap-x-8 gap-y-6 sm:grid-cols-2'>
            {N8N_CAPABILITIES.map((capability) => (
              <li
                key={capability.resource}
                className='border-border/60 border-t pt-5'
              >
                <h3 className='font-semibold'>{capability.resource}</h3>
                <p className='text-muted-foreground mt-1 text-sm text-pretty'>
                  {capability.description}
                </p>
                <div className='mt-3 flex flex-wrap gap-1.5'>
                  {capability.operations.map((operation) => (
                    <Chip key={operation} mono>
                      {operation}
                    </Chip>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card className='mt-4 p-6 sm:p-8'>
          <div className='flex flex-wrap items-end justify-between gap-x-6 gap-y-2'>
            <Stat value={N8N_EVENTS.length} label='triggers' />
            <p className='text-muted-foreground pb-2 text-sm'>
              Signed events from your Ringee workspace start a workflow
            </p>
          </div>
          <ul className='mt-6 flex flex-wrap gap-2'>
            {N8N_EVENTS.map((event) => (
              <li
                key={event}
                className='border-border/60 bg-background/60 inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm'
              >
                <Zap
                  className='h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400'
                  aria-hidden
                />
                {event}
              </li>
            ))}
          </ul>
          <N8nLink
            href={N8N.eventsDocsUrl}
            action='documentation'
            placement='events'
            external
            className='mt-6'
          >
            Events and results guide
            <ArrowUpRight className='h-3.5 w-3.5' aria-hidden />
          </N8nLink>
        </Card>
        <p className='text-muted-foreground mt-5 max-w-3xl text-sm leading-relaxed text-pretty'>
          Create and edit voice agents, configure calendars and booking, assign
          an inbound receptionist, buy numbers and connect carriers in Ringee.
          The native node uses those configured resources and receives their
          events; it does not perform those setup operations.
        </p>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* templates                                                           */
/* ------------------------------------------------------------------ */

type Template = (typeof N8N_TEMPLATES)[number];

function templateDownload(template: Template) {
  return {
    href: `/integrations/n8n/workflows/${template.file}`,
    download: template.file.split('/').pop()
  };
}

function FeaturedTemplate({ template }: { template: Template }) {
  return (
    <Card
      id={`template-${template.id}`}
      className='relative mt-10 scroll-mt-28 overflow-hidden border-emerald-500/30 bg-emerald-500/[0.04] p-6 sm:p-8'
    >
      <div
        aria-hidden
        className='pointer-events-none absolute -top-24 -right-16 h-56 w-56 rounded-full bg-emerald-500/15 blur-3xl'
      />
      <div className='relative flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between'>
        <div className='max-w-lg'>
          <span className='inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300'>
            Start here
          </span>
          <h3 className='mt-3 text-2xl font-semibold tracking-tight'>
            {template.title}
          </h3>
          <p className='text-muted-foreground mt-2 text-pretty'>
            Call your own phone and read the result in n8n before you build
            anything bigger.
          </p>
        </div>
        <N8nLink
          {...templateDownload(template)}
          action='template_download'
          placement='template_card'
          templateId={template.id}
          variant='primary'
          className='shrink-0'
        >
          <Download className='h-4 w-4' aria-hidden />
          Download JSON
        </N8nLink>
      </div>
    </Card>
  );
}

function TemplateCard({ template }: { template: Template }) {
  return (
    <article
      id={`template-${template.id}`}
      className='border-border/70 bg-card flex scroll-mt-28 flex-col rounded-2xl border p-5 shadow-sm'
    >
      <div className='flex items-start justify-between gap-3'>
        <div className='flex flex-wrap gap-1.5'>
          {template.connects.map((app) => (
            <Chip key={app}>{app}</Chip>
          ))}
        </div>
        <N8nLink
          {...templateDownload(template)}
          action='template_download'
          placement='template_card'
          templateId={template.id}
          variant='secondary'
          className='-mt-1 -mr-1 h-8 shrink-0 gap-1.5 rounded-lg px-2.5 text-xs'
        >
          <Download className='h-3.5 w-3.5' aria-hidden />
          <span className='sr-only'>Download {template.title} as</span>
          JSON
        </N8nLink>
      </div>
      <h3 className='mt-4 font-semibold tracking-tight'>{template.title}</h3>
      {/* Two lines kept for every description, so closed cards line up
          without stretching an open card's neighbour. */}
      <p className='text-muted-foreground mt-1.5 min-h-10 text-sm text-pretty'>
        {template.problem}
      </p>
      <details className='group pt-3'>
        <summary className='text-muted-foreground hover:text-foreground inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md text-xs font-semibold focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:outline-none [&::-webkit-details-marker]:hidden'>
          How it works
          <ChevronDown
            className='h-3.5 w-3.5 transition-transform group-open:rotate-180'
            aria-hidden
          />
        </summary>
        <dl className='text-muted-foreground mt-3 space-y-2 text-xs leading-relaxed'>
          {[
            ['Trigger', template.trigger],
            ['Ringee', template.action],
            ['Result', template.result],
            ['You need', template.requires]
          ].map(([label, value]) => (
            <div key={label}>
              <dt className='text-foreground font-semibold'>{label}</dt>
              <dd className='mt-0.5'>{value}</dd>
            </div>
          ))}
        </dl>
      </details>
    </article>
  );
}

function Templates() {
  const [first, ...rest] = N8N_TEMPLATES;
  return (
    <Section id='starter-templates' className='py-12 sm:py-16'>
      <Container>
        <SectionHeading
          eyebrow='Workflow templates'
          title='Start from a working workflow'
          description={`${N8N_TEMPLATES.length} workflows to import into n8n. Connect your accounts, then adapt the rules.`}
          align='left'
        />
        <FeaturedTemplate template={first} />
        <div className='mt-4 grid gap-4 sm:grid-cols-2 sm:items-start'>
          {rest.map((template) => (
            <TemplateCard key={template.id} template={template} />
          ))}
        </div>
        <div className='mt-6 flex flex-wrap gap-x-6 gap-y-2'>
          <N8nLink
            href={N8N.templatesDocsUrl}
            action='documentation'
            placement='templates'
            external
          >
            Setup guide for each template
            <ArrowUpRight className='h-3.5 w-3.5' aria-hidden />
          </N8nLink>
          <N8nLink
            href={`${N8N.repositoryUrl}/tree/main/workflows`}
            action='repository'
            placement='templates'
            external
          >
            All templates on GitHub
            <ArrowUpRight className='h-3.5 w-3.5' aria-hidden />
          </N8nLink>
        </div>
        <p className='text-muted-foreground mt-4 max-w-3xl text-xs leading-relaxed text-pretty'>
          Repository templates, not listings in n8n’s official library. Import
          one with Import from File, connect your own accounts and test it
          before you activate it. The sample phone numbers are fictional.
        </p>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* get started                                                         */
/* ------------------------------------------------------------------ */

const STEPS: { title: string; body: ReactNode }[] = [
  {
    title: 'Create your Ringee account',
    body: (
      <>
        <N8nLink
          href={SIGN_UP_URL}
          action='registration'
          placement='getting_started'
        >
          Register for Ringee
        </N8nLink>{' '}
        or use the free-access request above. For AI calls, activate
        Organization, add credit and configure a voice agent with an eligible
        caller number in Ringee.
      </>
    )
  },
  {
    title: 'Create a Custom Integration',
    body: 'In your Ringee workspace, open Integrations → Custom Integrations and create an integration. Copy its API key and signing secret when shown; both are shown only once.'
  },
  {
    title: 'Open the n8n workflow editor',
    body: 'Create a workflow or open an existing one in n8n Cloud. Open the nodes panel with the + button.'
  },
  {
    title: 'Search for Ringee',
    body: 'Search for Ringee in the nodes panel. The verified node appears under More from the community if it is not already installed.'
  },
  {
    title: 'Add the Ringee node',
    body: 'Select Ringee, choose Install if prompted, then add it to your workflow. An instance owner or admin installs it once for all members. Cloud users do not need to install the npm package manually.'
  },
  {
    title: 'Connect your Ringee credentials',
    body: 'Create a Ringee API credential in n8n. Paste the Custom Integration API key, keep https://api.ringee.io as the Base URL for hosted Ringee, and click Test. Add the Webhook Signing Secret if you use Ringee Trigger.'
  },
  {
    title: 'Configure your first automation',
    body: 'Download the first-call workflow below and use Import from File in n8n, or select AI Voice Agent → Start Call manually. Select your Ringee credential and configured agent, and replace the sample destination with your own phone number.'
  },
  {
    title: 'Execute your first phone call',
    body: 'Click Execute workflow and answer your phone. Start Call returns a call ID immediately; the first-call template waits before reading the result. The final analysis may take longer, so read the result again if it is not ready.'
  }
];

function GetStarted() {
  const first = N8N_TEMPLATES[0];
  return (
    <Section id='get-started' className='py-12 sm:py-16'>
      <Container>
        <SectionHeading
          eyebrow='Get started'
          title='From account to first phone call'
          description='Start on n8n Cloud with the verified Ringee node, or follow the self-hosted instructions below.'
          align='left'
        />
        <ol className='mt-10 grid gap-4 sm:grid-cols-2'>
          {STEPS.map((step, index) => (
            <li key={step.title}>
              <Card className='h-full'>
                <span className='inline-flex h-8 w-8 items-center justify-center rounded-full bg-emerald-700 text-sm font-bold text-white dark:bg-emerald-500'>
                  {index + 1}
                </span>
                <h3 className='mt-4 text-lg font-semibold'>{step.title}</h3>
                <p className='text-muted-foreground mt-2 text-sm text-pretty'>
                  {step.body}
                </p>
              </Card>
            </li>
          ))}
        </ol>
        <div className='mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap'>
          <N8nLink
            {...templateDownload(first)}
            action='template_download'
            placement='getting_started'
            templateId={first.id}
            variant='primary'
          >
            <Download className='h-4 w-4' aria-hidden />
            Download the first-call workflow
          </N8nLink>
          <N8nLink
            href={N8N.cloudDocsUrl}
            action='documentation'
            placement='cloud_installation'
            variant='secondary'
            external
          >
            Installation documentation
            <ArrowUpRight className='h-4 w-4' aria-hidden />
          </N8nLink>
        </div>
        <p className='text-muted-foreground mt-6 flex max-w-3xl items-start gap-2.5 text-xs leading-relaxed text-pretty'>
          <Info className='mt-0.5 h-3.5 w-3.5 shrink-0' aria-hidden />
          {N8N.availability.detail}
        </p>
        <Card className='mt-6'>
          <h3 className='text-lg font-semibold'>Using self-hosted n8n?</h3>
          <p className='text-muted-foreground mt-2 text-sm leading-relaxed text-pretty'>
            On a compatible installation with community nodes enabled, an
            instance owner or admin can open Settings → Community nodes →
            Install, enter{' '}
            <code className='text-foreground font-mono'>{N8N.packageName}</code>
            , and install it. Then connect the Ringee API credential and follow
            the configuration and first-call steps above. Developed and tested
            on n8n 2.x; AI tools need a version supporting usableAsTool and{' '}
            <code className='font-mono break-all'>
              N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true
            </code>
            .
          </p>
          <N8nLink
            href={N8N.selfHostedDocsUrl}
            action='documentation'
            placement='self_hosted_installation'
            external
            className='mt-3'
          >
            Self-hosted installation guide
            <ArrowUpRight className='h-3.5 w-3.5' aria-hidden />
          </N8nLink>
        </Card>
        <p className='text-muted-foreground mt-4 max-w-3xl text-sm leading-relaxed text-pretty'>
          Using Ringee Trigger? Copy its Production URL into the Custom
          Integration’s Outbound URL in Ringee, select the events there too, and
          use that integration’s signing secret in the n8n credential. Use one
          Custom Integration per trigger workflow.
        </p>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* pricing                                                             */
/* ------------------------------------------------------------------ */

function Pricing() {
  return (
    <Section id='pricing' className='py-12 sm:py-16'>
      <Container>
        <SectionHeading
          eyebrow='Pricing'
          title='No extra fee for n8n'
          description='The node is free and open source. You pay for Ringee as usual.'
          align='left'
        />
        <div className='mt-10 grid gap-4 sm:grid-cols-2'>
          <Card className='p-6 sm:p-7'>
            <h3 className='font-semibold'>{PRICING.freelancer.name}</h3>
            <p className='mt-3 flex items-baseline gap-2'>
              <span className='text-5xl font-semibold tracking-tight'>
                ${PRICING.freelancer.price}
              </span>
              <span className='text-muted-foreground text-sm'>/month</span>
            </p>
            <p className='text-muted-foreground mt-4 text-sm text-pretty'>
              For one person: human calling, contacts, call history and
              integrations. No AI voice agents.
            </p>
          </Card>
          <Card className='border-emerald-500/40 p-6 ring-1 ring-emerald-500/10 sm:p-7'>
            <h3 className='font-semibold'>{PRICING.organization.name}</h3>
            <p className='mt-3 flex items-baseline gap-2'>
              <span className='text-5xl font-semibold tracking-tight'>
                ${PRICING.organization.price}
              </span>
              <span className='text-muted-foreground text-sm'>
                /month per organization
              </span>
            </p>
            <CheckList
              className='mt-4 text-sm'
              items={[
                'Unlimited members, no per-user fees',
                'AI voice agents and calling campaigns',
                'Human and AI calls in one history'
              ]}
            />
          </Card>
        </div>
        <p className='text-muted-foreground mt-5 text-sm text-pretty'>
          Calls, phone numbers and AI usage are billed separately, pay-as-you-go
          from credit.{' '}
          <N8nLink href='/pricing' action='pricing' placement='pricing'>
            See pricing
          </N8nLink>
        </p>
        <div className='mt-8 flex flex-col gap-5 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-6 sm:flex-row sm:items-center sm:justify-between'>
          <div>
            <h3 className='text-lg font-semibold'>Building for clients?</h3>
            <p className='text-muted-foreground mt-1 max-w-xl text-sm text-pretty'>
              Package appointment confirmations, lead qualification and sales
              follow-ups as reusable client workflows. Adapt the agent,
              credentials and CRM mappings for each client’s Organization:
              separate data, subscription and usage.
            </p>
          </div>
          <N8nLink
            href={CTA.primary.href}
            action='agency_inquiry'
            placement='agencies'
            variant='secondary'
            className='shrink-0'
          >
            Discuss agency workflows
          </N8nLink>
        </div>
      </Container>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* page                                                                */
/* ------------------------------------------------------------------ */

const RELATED: [string, string][] = [
  ['AI Voice Agents', '/ai-voice-agents'],
  ['Open source', '/open-source'],
  ['Self-hosting', '/self-hosted'],
  ['API docs', DOCS_API_URL],
  ['MCP', DOCS_MCP_URL],
  ['All integrations', '/integrations']
];

export function N8nIntegrationPage() {
  return (
    <DetailLayout
      items={[
        { name: 'Home', href: '/' },
        { name: 'Integrations', href: '/integrations' },
        { name: 'n8n', href: '/integrations/n8n' }
      ]}
      cta={
        <CtaSection
          title='Your next workflow can make the call.'
          description='Get Ringee access, import a template and call your own phone first.'
          actions={
            <N8nLink
              href={CTA.primary.href}
              action='access_request'
              placement='closing'
              variant='primary'
              size='lg'
            >
              {CTA.primary.label}
              <ArrowRight className='h-4 w-4' aria-hidden />
            </N8nLink>
          }
          ai
        />
      }
    >
      <Hero />

      <Section id='demo' className='pt-0 pb-12 sm:pt-0 sm:pb-16'>
        <Container>
          <N8nDemoVideo
            heading={
              <div>
                <Eyebrow>60-second demo</Eyebrow>
                <h2 className='mt-3 text-2xl font-bold tracking-tight sm:text-3xl'>
                  See it working in n8n
                </h2>
              </div>
            }
          />
          <p className='text-muted-foreground mt-4 text-sm'>
            Recorded in n8n with the published Ringee node. Turn on sound for
            the narration.
          </p>
        </Container>
      </Section>

      <HowItWorks />
      <UseCases />
      <AgentToolBand />
      <InsideTheNode />
      <CommercialN8nTemplateCollection />
      <Templates />
      <GetStarted />
      <Pricing />

      <FaqSection
        faqs={N8N_FAQS}
        description='Straight answers about calls, the node, n8n Cloud and costs.'
      />

      <Section className='pt-0 pb-4 sm:pt-0 sm:pb-4'>
        <Container>
          <nav
            aria-label='Related'
            className='flex flex-wrap items-center gap-2 text-sm'
          >
            <span className='text-muted-foreground mr-2'>Related</span>
            {RELATED.map(([label, href]) => (
              <N8nLink
                key={href}
                href={href}
                action='documentation'
                placement='resources'
                variant='plain'
                external={href.startsWith('https://')}
                className='border-border/70 hover:border-foreground/30 hover:text-foreground text-muted-foreground rounded-full border px-3 py-1 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:outline-none'
              >
                {label}
              </N8nLink>
            ))}
          </nav>
        </Container>
      </Section>
    </DetailLayout>
  );
}
