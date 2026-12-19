import { Download, Phone } from 'lucide-react';
import {
  COMMERCIAL_N8N_TEMPLATES,
  type CommercialN8nTemplate
} from '../content/n8n-commercial';
import { SITE_URL } from '../site';
import { DetailLayout } from './detail-layout';
import { JsonLd } from './json-ld';
import { N8nLink } from './n8n-link';
import {
  Card,
  Container,
  Eyebrow,
  Section,
  SectionHeading
} from './primitives';

const templatePath = (slug: string) => '/integrations/n8n/templates/' + slug;

export function CommercialN8nTemplateCollection() {
  return (
    <Section id='templates' className='py-12 sm:py-16'>
      <Container>
        <SectionHeading
          eyebrow='Workflow collection'
          title='A useful phone call, connected to the next step'
          description='Practical automations for appointments, sales and customer operations. Each includes an importable workflow and a complete setup guide.'
          align='left'
        />
        <div className='mt-8 grid gap-4 sm:grid-cols-2'>
          {COMMERCIAL_N8N_TEMPLATES.map((template) => (
            <Card key={template.slug} className='flex h-full flex-col p-6'>
              <p className='text-muted-foreground text-sm'>
                {template.services.join(' · ')}
              </p>
              <h3 className='mt-3 text-lg font-semibold tracking-tight'>
                <N8nLink
                  href={templatePath(template.slug)}
                  action='templates'
                  placement='commercial_collection'
                  templateId={template.slug}
                  variant='plain'
                >
                  {template.title}
                </N8nLink>
              </h3>
              <p className='text-muted-foreground mt-3 flex-1 text-base leading-relaxed'>
                {template.problem}
              </p>
              <div className='mt-5 flex flex-wrap gap-x-5 gap-y-3'>
                <N8nLink
                  href={templatePath(template.slug)}
                  action='documentation'
                  placement='commercial_collection'
                  templateId={template.slug}
                >
                  Setup and use case
                </N8nLink>
                <N8nLink
                  href={template.download}
                  download={template.slug + '.json'}
                  action='template_download'
                  placement='commercial_collection'
                  templateId={template.slug}
                >
                  <Download className='h-3.5 w-3.5' aria-hidden /> JSON
                </N8nLink>
              </div>
            </Card>
          ))}
        </div>
        <p className='text-muted-foreground mt-6 text-sm leading-relaxed'>
          Calling workflows are inactive and calls are disabled by default.
          Configure your services and test an authorized number before
          activation. These are Ringee workflow downloads; official n8n library
          links appear only after publication.
        </p>
      </Container>
    </Section>
  );
}

export function CommercialN8nTemplatePage({
  template
}: {
  template: CommercialN8nTemplate;
}) {
  const path = templatePath(template.slug);
  return (
    <>
      <DetailLayout
        items={[
          { name: 'Home', href: '/' },
          { name: 'n8n integration', href: '/integrations/n8n' },
          { name: template.title, href: path }
        ]}
      >
        <Section className='pt-8 pb-12'>
          <Container>
            <Eyebrow>Ringee × n8n workflow</Eyebrow>
            <h1 className='mt-4 text-3xl leading-tight font-semibold tracking-tight text-balance sm:text-4xl'>
              {template.title}
            </h1>
            <p className='text-muted-foreground mt-5 text-lg leading-relaxed'>
              {template.problem}
            </p>
            <p className='text-muted-foreground mt-4 text-base'>
              {template.services.join(' · ')}
            </p>
            <div className='mt-7 flex flex-wrap gap-3'>
              <N8nLink
                href={template.download}
                download={template.slug + '.json'}
                action='template_download'
                placement='template_hero'
                templateId={template.slug}
                variant='primary'
              >
                <Download className='h-4 w-4' aria-hidden /> Download workflow
                JSON
              </N8nLink>
              <N8nLink
                href='/auth/sign-up'
                action='registration'
                placement='template_hero'
                templateId={template.slug}
                variant='secondary'
              >
                Create a Ringee account
              </N8nLink>
            </div>
            <p className='text-muted-foreground mt-4 text-sm'>
              Free workflow. Ringee calls consume workspace credit. Bring your
              own service credentials.
            </p>
          </Container>
        </Section>

        <Section id='business-outcome' className='py-8'>
          <Container>
            <SectionHeading
              title='Who this helps'
              description={template.audience}
              align='left'
            />
            <Card className='mt-5 border-emerald-500/20 bg-emerald-500/5 p-6'>
              <Phone className='mb-3 h-5 w-5 text-emerald-700' aria-hidden />
              <p className='font-medium'>{template.outcome}</p>
            </Card>
          </Container>
        </Section>

        <Section id='how-it-works' className='py-8'>
          <Container>
            <SectionHeading title='How the automation works' align='left' />
            <p className='text-muted-foreground mt-5 leading-relaxed'>
              {template.howItWorks}
            </p>
            {template.diagram && (
              <>
                <p className='text-muted-foreground mt-4 text-base leading-relaxed'>
                  The diagram shows the nodes and connections in this exact
                  download. Open it at full size to inspect each branch; setup
                  notes are included in the imported workflow.
                </p>
                <div className='border-border mt-5 max-w-full overflow-x-auto rounded-xl border bg-slate-50 p-4'>
                  <object
                    data={template.diagram}
                    type='image/svg+xml'
                    aria-label={template.title + ' workflow diagram'}
                    className='block h-96 w-full min-w-[42rem]'
                  >
                    <a href={template.diagram}>Open the workflow diagram</a>
                  </object>
                </div>
                <div className='mt-4'>
                  <N8nLink
                    href={template.diagram}
                    action='documentation'
                    placement='template_diagram'
                    templateId={template.slug}
                    external
                  >
                    Inspect the full workflow diagram
                  </N8nLink>
                </div>
              </>
            )}
          </Container>
        </Section>

        <Section id='setup' className='py-8'>
          <Container>
            <SectionHeading title='Set up the workflow' align='left' />
            <ol className='mt-5 list-decimal space-y-3 pl-5 text-base leading-relaxed'>
              <li>
                Download the JSON and import it as a new workflow using n8n’s
                Import from File command.
              </li>
              <li>
                Install the verified Ringee node from the n8n Cloud editor, or
                use Settings → Community nodes on a compatible self-hosted
                instance.
              </li>
              <li>
                Create a Ringee Custom Integration and store its API key in an
                n8n Ringee API credential. Signed triggers also need the Signing
                Secret.
              </li>
              <li>
                Connect Ringee and the source service. Configure every output
                you keep, or remove optional outputs using the instructions
                below.
              </li>
              <li>
                Follow the workflow’s Configuration node and section notes. Test
                your destination records with dedicated demonstration data
                before activation.
              </li>
            </ol>
            <p className='text-muted-foreground mt-6 text-base leading-relaxed'>
              {template.setupDetail}
            </p>
            {template.optionalWrites.length > 0 && (
              <>
                <h3 className='mt-7 font-semibold'>
                  Optional outputs and validation limits
                </h3>
                <p className='text-muted-foreground mt-3 text-base leading-relaxed'>
                  The core result is the confirmation conversation and its
                  outcome in Ringee. Calendar colors, a Sheets copy and Slack
                  alerts are optional. The downloaded graph chains these outputs
                  after Business result. To omit all three, remove Save actual
                  call result, Color the existing appointment and Notify the
                  responsible team, then connect Business result directly to
                  Pace the next record. Keep the source Calendar read. Configure
                  every optional node you retain; leaving it unconfigured can
                  stop the run.
                </p>
                <ul className='text-muted-foreground mt-4 space-y-4 text-base leading-relaxed'>
                  {template.optionalWrites.map((output) => (
                    <li key={output.node}>
                      <strong className='text-foreground'>
                        {output.service} — {output.operation}:
                      </strong>{' '}
                      {output.configuration} <span>{output.validation}</span>
                    </li>
                  ))}
                </ul>
                <p className='text-muted-foreground mt-4 text-base leading-relaxed'>
                  Accepted for publication using local validation, a clean n8n
                  Cloud import and production read-only evidence with genuine
                  reminder outcomes. Calendar intake and external writes were
                  not exercised with live Google or Slack accounts. New call
                  initiation and elapsed waits were verified locally with mocks;
                  no new telephone call was placed for acceptance. Configure the
                  source Calendar and check your retained destinations before
                  activation.
                </p>
              </>
            )}
            <h3 className='mt-7 font-semibold'>Prerequisites</h3>
            <ul className='text-muted-foreground mt-3 list-disc space-y-2 pl-5 text-base leading-relaxed'>
              {template.prerequisites.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            {template.services.includes('HubSpot') && (
              <p className='text-muted-foreground mt-5 text-base leading-relaxed'>
                Create the HubSpot text properties ringee_last_call_id,
                ringee_last_outcome, ringee_last_summary and ringee_last_route.
                The workflow matches a real contact email and skips the CRM
                write if none is available.
              </p>
            )}
            {template.columns.length > 0 && (
              <>
                <h3 className='mt-7 font-semibold'>
                  Destination sheet columns
                </h3>
                <ul className='text-muted-foreground mt-3 space-y-3 text-base'>
                  {template.columns.map((row) => (
                    <li key={row.node}>
                      <strong className='text-foreground'>{row.node}:</strong>{' '}
                      {row.fields}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className='text-muted-foreground mt-6 text-sm'>
              Planning estimate: {template.estimatedSetup}.{' '}
              {template.estimateBasis}
            </p>
          </Container>
        </Section>

        <Section id='example-input' className='py-8'>
          <Container>
            <SectionHeading
              title='Example input'
              description='Synthetic demonstration data. Permission fields remain false until you supply genuine authorization.'
              align='left'
            />
            <pre className='border-border bg-muted/30 mt-5 max-w-full overflow-x-auto rounded-xl border p-5 text-sm leading-relaxed'>
              <code>{JSON.stringify(template.example, null, 2)}</code>
            </pre>
            {template.calling && (
              <p className='text-muted-foreground mt-5 text-base leading-relaxed'>
                Keep callsEnabled false while configuring. The default limit is
                one call per execution, with a maximum of five. Each recipient
                needs a valid E.164 phone number, a current suppression check,
                explicit permission and an IANA timezone. Ringee enforces its
                financial, do-not-call and capacity gates; you remain
                responsible for permitted customer communications and recording.
              </p>
            )}
          </Container>
        </Section>

        <Section id='questions' className='py-8'>
          <Container>
            <SectionHeading title='Configuration questions' align='left' />
            <div className='mt-6 space-y-6'>
              {template.faqs.map(([question, answer]) => (
                <div key={question}>
                  <h3 className='font-semibold'>{question}</h3>
                  <p className='text-muted-foreground mt-2 text-base leading-relaxed'>
                    {answer}
                  </p>
                </div>
              ))}
            </div>
          </Container>
        </Section>

        <Section id='troubleshooting' className='py-8'>
          <Container>
            <SectionHeading title='When a run needs attention' align='left' />
            <ul className='text-muted-foreground mt-5 list-disc space-y-3 pl-5 text-base leading-relaxed'>
              <li>
                Inspect held records for missing permission evidence, local
                calling hours, invalid numbers or a previous attempt.
              </li>
              <li>
                If a result is pending, inspect the existing call in Ringee. Do
                not start a replacement just because analysis has not arrived.
              </li>
              <li>
                If a service write fails, reconcile the accepted call and
                destination record before rerunning. Keep the original source ID
                and call key.
              </li>
              <li>
                Check credentials, refresh resource selections and create the
                exact sheet columns or CRM properties. Missing data is never
                treated as a successful outcome.
              </li>
            </ul>
            <p className='text-muted-foreground mt-5 text-base'>
              Targeted with n8n 2.49.7 and published n8n-nodes-ringee 0.1.2.
              Verified Ringee is available on n8n Cloud. Validate your own
              connected services and destination mappings before relying on the
              automation.
            </p>
            <p className='text-muted-foreground mt-4 text-base'>
              Validation reuses local workflow runs with simulated external
              services and clean n8n Cloud imports. Shared production read-only
              Ringee checks are recorded separately. Live CRM, calendar,
              spreadsheet, Slack and model connections are untested where
              required; this is not a complete live end-to-end test claim. See
              the{' '}
              <N8nLink
                href='https://github.com/ringee-io/n8n-nodes-ringee/blob/main/docs/distribution/publication-tracker.md'
                action='documentation'
                placement='template_acceptance'
                templateId={template.slug}
                external
              >
                acceptance tracker
              </N8nLink>
              .
            </p>
            {template.validationNotes.length > 0 && (
              <>
                <h3 className='mt-6 font-semibold'>
                  Service-specific setup limits
                </h3>
                <ul className='text-muted-foreground mt-3 list-disc space-y-3 pl-5 text-base leading-relaxed'>
                  {template.validationNotes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
                <div className='mt-4'>
                  <N8nLink
                    href={
                      'https://github.com/ringee-io/n8n-nodes-ringee/blob/main/docs/distribution/template-risks.md#' +
                      template.slug
                    }
                    action='documentation'
                    placement='template_risks'
                    templateId={template.slug}
                    external
                  >
                    Read the integration review
                  </N8nLink>
                </div>
              </>
            )}
            {template.calling && (
              <p className='text-muted-foreground mt-4 text-base'>
                The public node has no DNC-query operation or hard
                monetary-budget operation. Check your authoritative suppression
                source and monitor workspace credit. The one-to-five call limit
                applies per execution and does not enforce a global spending
                budget.
              </p>
            )}
          </Container>
        </Section>

        <Section className='pt-8 pb-12'>
          <Container>
            <div className='flex flex-wrap gap-5'>
              <N8nLink
                href='/integrations/n8n#templates'
                action='templates'
                placement='template_footer'
              >
                Browse all templates
              </N8nLink>
              <N8nLink
                href={
                  'https://github.com/ringee-io/n8n-nodes-ringee/blob/main/workflows/commercial/' +
                  template.slug +
                  '/README.md'
                }
                action='documentation'
                placement='template_github'
                templateId={template.slug}
                external
              >
                View setup on GitHub
              </N8nLink>
              <N8nLink
                href='https://docs.ringee.io/api/overview'
                action='documentation'
                placement='template_footer'
                external
              >
                Ringee API documentation
              </N8nLink>
              {template.officialUrl && (
                <N8nLink
                  href={template.officialUrl}
                  action='templates'
                  placement='template_footer'
                  external
                >
                  Official n8n listing
                </N8nLink>
              )}
            </div>
          </Container>
        </Section>
      </DetailLayout>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'SoftwareSourceCode',
          name: template.title,
          description: template.description,
          url: SITE_URL + path,
          downloadUrl: SITE_URL + template.download,
          programmingLanguage: 'n8n workflow JSON',
          runtimePlatform: 'n8n',
          license: 'https://opensource.org/license/mit',
          publisher: { '@id': SITE_URL + '/#organization' }
        }}
      />
    </>
  );
}
