import { MarketingLink as Link } from '@/features/marketing/components/marketing-link';
import type { Metadata } from 'next';
import {
  BookText,
  Bot,
  Github,
  Package,
  ServerCog,
  Terminal,
  Workflow
} from 'lucide-react';

import { buildMetadata } from '@/features/marketing/seo';
import { DetailLayout } from '@/features/marketing/components/detail-layout';
import {
  Card,
  Container,
  CtaButtons,
  Section,
  SectionHeading
} from '@/features/marketing/components/primitives';
import { FaqSection } from '@/features/marketing/components/faq';
import {
  NamedSection,
  RelatedLinks,
  WorkflowList
} from '@/features/marketing/components/detail';
import {
  CLI_NPM_URL,
  DOCS_INSTALL_URL,
  DOCS_URL,
  GITHUB_URL,
  PRICING,
  SOURCE_LICENSE
} from '@/features/marketing/site';

export const metadata: Metadata = buildMetadata({
  title: 'Open-Source Dialer & Call Center Software (AGPL) | Ringee',
  description:
    'Use Ringee Cloud or self-host an open-source sales dialer, AI voice agents and bring-your-own-carrier over SIP. AGPL-3.0 with API, CLI and MCP.',
  path: '/open-source'
});

const PILLARS = [
  {
    icon: Workflow,
    title: 'MCP-compatible agents',
    body: 'Ringee ships an MCP server so any compatible agent — including ChatGPT and Claude — can drive prospecting, human calling sessions, AI voice agent calls, results, and follow-ups.'
  },
  {
    icon: Terminal,
    title: 'CLI workflows',
    body: 'Script your outbound from the command line and your own tooling for repeatable, version-controllable automation.'
  },
  {
    icon: Bot,
    title: 'Developer automation',
    body: 'Built to be automated, not just clicked. Wire Ringee into the tools and pipelines you already run.'
  },
  {
    icon: ServerCog,
    title: 'Self-hostable',
    body: 'Run Ringee on your own infrastructure for full control of your data, storage, and connections.'
  }
];

const OPEN_SOURCE_FAQS = [
  {
    question: 'Is Ringee really open source?',
    answer: `Yes. The Ringee platform is published under ${SOURCE_LICENSE.name} on GitHub. You can inspect the source and self-host it under the repository’s license. Separately published packages, such as the Dialer SDK and n8n node, have their own licenses.`
  },
  {
    question: 'Where can I find the code?',
    answer:
      'The project is hosted on GitHub. Use the GitHub link on this page to view the repository.'
  },
  {
    question: 'Can I automate Ringee without writing code?',
    answer:
      'Yes. Non-developers can drive outbound through ChatGPT or Claude over the MCP server. Developers can additionally script workflows from the CLI.'
  },
  {
    question: 'Do I have to self-host to use Ringee?',
    answer:
      'No. You can use the hosted cloud version, or self-host for full control. Both run the same open codebase.'
  },
  {
    question: 'Which dialing modes does the open-source sales dialer support?',
    answer:
      'Ringee supports progressive and preview dialing. Progressive mode advances through the queue when the rep is ready; preview mode lets the rep inspect the next contact before dialing. Ringee does not support predictive or parallel dialing.'
  },
  {
    question: 'Does open source mean phone calls are free?',
    answer: `The hosted Freelancer plan costs $${PRICING.freelancer.price}/month for one person’s human calling and automation. The hosted Organization plan costs $${PRICING.organization.price}/month for unlimited users, campaigns and AI voice agents. Calling, numbers and AI usage are billed separately. Self-hosting also requires infrastructure and connected providers.`
  },
  {
    question: 'Can I keep my existing carrier and phone numbers?',
    answer:
      'An organization can connect its SIP carrier or PBX as an extension for human calling from Ringee’s browser dialer. The numbers stay with that carrier; porting them to Ringee is not required for this setup.'
  }
];

const DIALING_OPTIONS = [
  {
    mode: 'Progressive dialing',
    fit: 'Reps working through a lead queue',
    behavior:
      'The next lead is dialed when the rep is ready. Each rep handles one conversation at a time.'
  },
  {
    mode: 'Preview dialing',
    fit: 'Calls that need preparation',
    behavior:
      'The rep reviews the contact and context before starting the next call.'
  },
  {
    mode: 'AI voice agent calls',
    fit: 'Appointment booking, reminders and follow-ups',
    behavior:
      'A configured voice agent places the call, holds the conversation and returns the outcome.'
  },
  {
    mode: 'Predictive or parallel dialing',
    fit: 'Not supported',
    behavior:
      'Choose a different dialer if your workflow requires dialing several leads simultaneously for one rep.'
  }
];

const CALLING_WORKFLOWS = [
  {
    name: 'Open-source sales dialer',
    href: '/sales-dialer',
    tagline:
      'Work a shared lead queue with progressive or preview dialing, call notes and outcomes.'
  },
  {
    name: 'AI appointment setter',
    href: '/ai-voice-agents/appointment-setter',
    tagline:
      'Let a voice agent call interested leads, check your calendar and book an agreed meeting.'
  },
  {
    name: 'n8n phone call automation',
    href: '/integrations/n8n',
    tagline:
      'Start real phone calls from your workflows and use their outcomes in the next step.'
  }
];

export default function OpenSourcePage() {
  return (
    <DetailLayout
      items={[
        { name: 'Home', href: '/' },
        { name: 'Open Source', href: '/open-source' }
      ]}
    >
      <Section className='pt-8 pb-4'>
        <Container className='max-w-3xl'>
          <div className='border-border/70 bg-muted/40 text-muted-foreground mb-6 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium'>
            <Github className='h-3.5 w-3.5' /> Open source
          </div>
          <h1 className='text-4xl font-bold tracking-tight text-balance sm:text-5xl'>
            An open-source sales dialer for human teams and AI agents
          </h1>
          <p className='text-muted-foreground mt-6 text-lg text-pretty'>
            Ringee is an open-source sales dialer and AI calling platform. Human
            reps use progressive or preview dialing; configured AI voice agents
            call leads, book meetings and return structured results. Both use
            the same workspace, numbers and call history.
          </p>
          <p className='text-muted-foreground mt-4 text-lg text-pretty'>
            Use the hosted service or self-host the platform. Connect calling to
            Claude, ChatGPT, n8n or your own software through MCP, the CLI and
            the API.
          </p>
          <div className='mt-8 flex flex-col gap-3 sm:flex-row'>
            <CtaButtons
              primaryHref={GITHUB_URL}
              primaryLabel='View on GitHub'
              secondaryHref='/self-hosted'
              secondaryLabel='Self-hosting guide'
            />
          </div>
        </Container>
      </Section>

      <RelatedLinks
        title='Choose what your calling stack will do'
        items={CALLING_WORKFLOWS}
      />

      <NamedSection
        title='Which calling mode fits your team?'
        description='Choose the operator and dialing behavior before you choose how to host Ringee.'
      >
        <div className='border-border/70 overflow-x-auto rounded-2xl border'>
          <table className='w-full min-w-[640px] text-left text-sm'>
            <caption className='sr-only'>
              Calling modes available in Ringee
            </caption>
            <thead className='bg-muted/40'>
              <tr>
                <th scope='col' className='p-4 font-semibold'>
                  Calling mode
                </th>
                <th scope='col' className='p-4 font-semibold'>
                  Best for
                </th>
                <th scope='col' className='p-4 font-semibold'>
                  How it works
                </th>
              </tr>
            </thead>
            <tbody>
              {DIALING_OPTIONS.map((option) => (
                <tr key={option.mode} className='border-border/70 border-t'>
                  <th scope='row' className='p-4 align-top font-semibold'>
                    {option.mode}
                  </th>
                  <td className='text-muted-foreground p-4 align-top'>
                    {option.fit}
                  </td>
                  <td className='text-muted-foreground p-4 align-top'>
                    {option.behavior}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </NamedSection>

      <WorkflowList
        title='Start with one calling workflow'
        steps={[
          'Choose Ringee Cloud for a managed service, or follow the self-hosting guide to run the platform on your infrastructure.',
          'For human calling, import contacts and choose progressive or preview dialing. For AI calling, configure a voice agent, an eligible caller number and its calendar when booking appointments.',
          'Place a test call to your own number, review the actual outcome and connect the working flow to n8n, MCP or your CRM.'
        ]}
      />

      <NamedSection title='What does an open-source calling stack cost?'>
        <div className='grid gap-6 md:grid-cols-2'>
          <Card>
            <h3 className='text-lg font-semibold'>Use Ringee Cloud</h3>
            <p className='text-muted-foreground mt-3 text-sm'>
              The Freelancer plan is ${PRICING.freelancer.price}/month for one
              person’s human calling and automation. The Organization plan is $
              {PRICING.organization.price}/month for unlimited users, team
              campaigns and AI voice agents. Calling, phone numbers and AI usage
              are billed separately.
            </p>
            <Link
              href='/pricing'
              className='mt-4 inline-block text-sm font-semibold underline underline-offset-4'
            >
              See hosted pricing and usage costs
            </Link>
          </Card>
          <Card>
            <h3 className='text-lg font-semibold'>
              Host the platform yourself
            </h3>
            <p className='text-muted-foreground mt-3 text-sm'>
              The platform source is published under{' '}
              <Link
                href={SOURCE_LICENSE.url}
                target='_blank'
                rel='noreferrer noopener'
                className='underline underline-offset-4'
              >
                {SOURCE_LICENSE.name}
              </Link>
              . Budget for your servers, storage, maintenance and connected
              telephony and AI providers.
            </p>
            <Link
              href={DOCS_INSTALL_URL}
              target='_blank'
              rel='noreferrer noopener'
              className='mt-4 inline-block text-sm font-semibold underline underline-offset-4'
            >
              Read the installation guide
            </Link>
          </Card>
        </div>
      </NamedSection>

      <Section className='pt-4'>
        <Container>
          <SectionHeading
            title='A developer-first foundation'
            description='Ringee is designed for teams that want their calling stack to be programmable.'
          />
          <div className='mt-12 grid gap-5 sm:grid-cols-2'>
            {PILLARS.map((pillar) => (
              <Card key={pillar.title}>
                <pillar.icon className='text-primary h-7 w-7' />
                <h3 className='mt-4 text-xl font-semibold'>{pillar.title}</h3>
                <p className='text-muted-foreground mt-2 text-sm'>
                  {pillar.body}
                </p>
              </Card>
            ))}
          </div>
        </Container>
      </Section>

      <Section className='bg-muted/20'>
        <Container>
          <Card className='flex flex-col items-start gap-5 md:flex-row md:items-center md:justify-between'>
            <div className='flex items-start gap-4'>
              <Github className='text-primary mt-1 h-8 w-8 shrink-0' />
              <div>
                <h2 className='text-xl font-semibold'>Explore the project</h2>
                <p className='text-muted-foreground mt-2 max-w-2xl text-sm'>
                  Read the developer docs, install the <code>ringee</code> CLI
                  from npm, see how Ringee is built, and follow development on
                  GitHub.
                </p>
              </div>
            </div>
            <div className='flex flex-wrap items-center gap-3'>
              <Link
                href={DOCS_URL}
                target='_blank'
                rel='noreferrer noopener'
                className='border-border/80 hover:bg-muted/60 inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl border px-5 text-sm font-semibold'
              >
                <BookText className='h-4 w-4' /> Docs
              </Link>
              <Link
                href={CLI_NPM_URL}
                target='_blank'
                rel='noreferrer noopener'
                className='border-border/80 hover:bg-muted/60 inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl border px-5 text-sm font-semibold'
              >
                <Package className='h-4 w-4' /> CLI on npm
              </Link>
              <Link
                href={GITHUB_URL}
                target='_blank'
                rel='noreferrer noopener'
                className='inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-neutral-900 px-5 text-sm font-semibold text-white dark:bg-white dark:text-neutral-900'
              >
                <Github className='h-4 w-4' /> GitHub
              </Link>
            </div>
          </Card>
        </Container>
      </Section>

      <FaqSection faqs={OPEN_SOURCE_FAQS} />
    </DetailLayout>
  );
}
