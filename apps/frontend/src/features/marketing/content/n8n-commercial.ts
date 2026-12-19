// Generated from the n8n integration catalog. No private identifiers or credentials.
export const COMMERCIAL_N8N_TEMPLATES = [
  {
    slug: '01-appointment-confirmation',
    title:
      'Automatically confirm Google Calendar appointments with Ringee AI phone calls',
    seoTitle: 'n8n AI appointment confirmation with Calendar | Ringee',
    description:
      'Confirm eligible Calendar appointments with Ringee AI phone calls and read real outcomes. Optional Calendar colors, Sheets logging and Slack alerts.',
    problem:
      'Confirm eligible Google Calendar appointments with Ringee AI phone calls and read the actual confirmation outcome. Calendar colors, Sheets logging and Slack alerts are optional.',
    audience:
      'Clinics, consultants, real estate teams, appointment businesses and automation agencies.',
    services: ['Ringee', 'Google Calendar'],
    optionalWrites: [
      {
        node: 'Color the existing appointment',
        service: 'Google Calendar',
        operation: 'Update event color',
        configuration:
          'Calendar OAuth with permission to edit the chosen calendar; same calendar as intake; existing eventId; green 10 / red 11 / yellow 5.',
        validation:
          'Local fixture and color-expression checks passed. No live Calendar write performed.'
      },
      {
        node: 'Save actual call result',
        service: 'Google Sheets',
        operation: 'Append or update result by recordId',
        configuration:
          'Sheets OAuth with access to the chosen spreadsheet/tab; recordId, callKey, call_id, status, outcome, summary, sentiment, route and attemptCount columns; match recordId.',
        validation:
          'Local fixture and mapping checks passed. No live Sheets write performed.'
      },
      {
        node: 'Notify the responsible team',
        service: 'Slack',
        operation: 'Post a result reference',
        configuration:
          'Slack OAuth able to post in the selected channel; select channelId and invite the integration where required.',
        validation:
          'Local fixture and mapping checks passed. No live Slack message posted.'
      }
    ],
    validationNotes: [],
    howItWorks:
      'A schedule reads timed Google Calendar events in a configurable reminder window. Eligible guests receive one reminder call; supported confirmed/cannot_attend outcomes color the existing event, and unresolved conversations go to the team.',
    outcome:
      'A customer confirmation, a cancellation signal or a clear manual follow-up record.',
    prerequisites: [
      'Install n8n-nodes-ringee@0.1.2 from the verified n8n editor listing on Cloud, or Settings → Community nodes on compatible self-hosted n8n.',
      'Create a Ringee account and workspace Custom Integration; store its API key in a native n8n Ringee API credential.',
      'Select the source calendar with Calendar OAuth. Optional Calendar updates, Sheets logging and Slack notifications each require their documented credential/resource if retained.',
      'A Ringee Organization with credits, an eligible caller number and a voice agent configured in Ringee; no agent management API operation is required.',
      'Recipient permission evidence, a current suppression check, explicit do-not-call state, an IANA recipient timezone, and a persistent source record ID.'
    ],
    setupDetail:
      'Set reminderMinutes (default 60). Every 15 minutes, intake reads all timed Calendar events in the next reminder window. Configure the source Calendar and genuine permission labels. Keep callsEnabled false until your own setup is ready. Optional output nodes must be configured or removed and the result path reconnected as described below.',
    columns: [],
    example: {
      id: 'demo-calendar-event',
      summary: 'Consultation',
      start: {
        dateTime: '2026-12-03T15:00:00-05:00'
      },
      description:
        'Phone: +14155550123\nName: Alex Example\nEmail: alex@example.com\nTimezone: America/New_York\nConsent: false\nConsentRecordedAt: 2026-12-02T12:00:00Z\nAuthorized: false\nSuppressionChecked: false\nDoNotCall: false\nAttemptCount: 0'
    },
    calling: true,
    priority: 'P0',
    estimatedSetup: '25–45 minutes',
    estimateBasis:
      'Planning estimate for an already approved Ringee account and existing service credentials; not a timed live-account setup.',
    download:
      '/integrations/n8n/workflows/commercial/01-appointment-confirmation.json',
    diagram:
      '/integrations/n8n/workflows/commercial/01-appointment-confirmation.svg',
    faqs: [
      [
        'How do I choose when reminders run?',
        'Set the reminder interval in the Configuration node. A 15-minute poll reads timed events in that window. Only events with the documented permission and phone fields can start a call.'
      ],
      [
        'Does a cancellation delete the appointment?',
        'No. Ringee retains the actual cannot_attend result. If you configure the optional Calendar write, it changes the existing event color. The workflow never deletes or reschedules the event.'
      ],
      [
        'Can this call a guest twice?',
        'Repeated processing uses the same calendar-event call key. Keep the client namespace and event ID stable. A new event ID represents a new call intention.'
      ]
    ],
    officialUrl: null
  },
  {
    slug: '02-lead-qualification',
    title: 'Qualify new leads with Ringee AI voice calls and Google Sheets',
    seoTitle: 'n8n AI lead qualification calls | Ringee',
    description:
      'Call opted-in leads from Google Sheets with Ringee AI. Save actual conversation outcomes and route sales-ready leads to Slack.',
    problem:
      'Contact opted-in leads from a shared queue, retain the actual AI result and send sales-ready conversations to Slack.',
    audience: 'Lead generation, B2B sales, real estate and marketing agencies.',
    services: ['Ringee', 'Google Sheets', 'Slack'],
    optionalWrites: [],
    validationNotes: [
      'Live integration operations not exercised: Google Sheets trigger and result upsert, Slack message delivery, New live call initiation and fresh asynchronous completion.',
      'Published Ringee 0.1.2 does not expose a direct qualification score. Routing uses actual supported outcomes, not an invented score.',
      'Use a unique input record ID, current source permission/suppression evidence and a recipient IANA timezone. Configure the selected result tab and Slack channel.'
    ],
    howItWorks:
      'New sheet rows are normalized and checked for permission, suppression status and local calling hours. A configured Ringee agent asks the qualifying questions. Actual booking and callback outcomes determine routing; unrecognized or missing analysis requires review.',
    outcome:
      'A lead record with the conversation outcome and a sales handoff where supported.',
    prerequisites: [
      'Install n8n-nodes-ringee@0.1.2 from the verified n8n editor listing on Cloud, or Settings → Community nodes on compatible self-hosted n8n.',
      'Create a Ringee account and a workspace Custom Integration. Keep its API key and, for Ringee Trigger, Signing Secret in an n8n Ringee API credential.',
      'Prepare dedicated demonstration resources and retention settings. All service destinations must be configured before activation.',
      'A Ringee Organization with credits, an eligible caller number and a voice agent configured in Ringee; no agent management API operation is required.',
      'Recipient permission evidence, a current suppression check, explicit do-not-call state, an IANA recipient timezone, and a persistent source record ID.'
    ],
    setupDetail:
      'Use a Ringee agent configured in the Ringee UI. Example instructions: “Introduce yourself and explain why the opted-in lead requested contact. Ask about their need, decision process, timeframe and whether they want an appointment. Do not invent answers or promise qualification. Respect a refusal. Use the agent’s configured booking or callback capability only with permission.” Map only variable keys shown for your agent. This published node reads outcome, summary, sentiment and extracted_data; it does not create qualification agents or calculate a qualification score. meeting_booked / appointment_booked routes to sales_ready; callback_requested / callback_scheduled routes to follow_up; no answer or missing analysis never becomes disqualified.',
    columns: [
      {
        node: 'Save actual call result',
        fields:
          'recordId, callKey, call_id, status, outcome, summary, sentiment, route, attemptCount.'
      }
    ],
    example: {
      recordId: 'demo-request-001',
      name: 'Alex Example',
      phone: '+14155550123',
      email: 'alex@example.com',
      timezone: 'America/New_York',
      consent: false,
      consentRecordedAt: '2026-12-02T12:00:00Z',
      authorized: false,
      suppressionChecked: false,
      doNotCall: false,
      attemptCount: 0,
      status: 'ready'
    },
    calling: true,
    priority: 'P0',
    estimatedSetup: '25–45 minutes',
    estimateBasis:
      'Planning estimate for an already approved Ringee account and existing service credentials; not a timed live-account setup.',
    download:
      '/integrations/n8n/workflows/commercial/02-lead-qualification.json',
    diagram: '/integrations/n8n/workflows/commercial/02-lead-qualification.svg',
    faqs: [
      [
        'Does the workflow assign a qualification score?',
        'The published integration routes supported booking and callback outcomes. It does not invent a score or treat an unanswered call as a disqualified lead. Review the actual summary and extracted data.'
      ],
      [
        'Where do I set the qualifying questions?',
        'Configure the voice agent in Ringee, then select it in n8n. Ask about the lead’s need, timeframe and next step. The template does not create or manage agents through an unpublished operation.'
      ],
      [
        'What happens to a lead without consent?',
        'The workflow holds the row with a reason. It does not make a call or ask the language model to infer permission.'
      ]
    ],
    officialUrl: null
  },
  {
    slug: '03-instant-inbound-leads',
    title: 'Call new inbound leads instantly with Ringee AI and HubSpot',
    seoTitle: 'n8n speed-to-lead calls with HubSpot | Ringee',
    description:
      'Respond to inbound form or CRM leads with authorized AI calls during local hours, then update HubSpot and notify sales.',
    problem:
      'Respond to authorized form or CRM leads during their local calling hours and retain the result for sales follow-up.',
    audience:
      'Inbound sales, home services, real estate and marketing agencies.',
    services: [
      'Ringee',
      'Authenticated webhook',
      'HubSpot',
      'Google Sheets',
      'Slack'
    ],
    optionalWrites: [],
    validationNotes: [
      'Live integration operations not exercised: Production authenticated-intake delivery, HubSpot contact upsert and custom properties, Google Sheets result upsert and Slack post, New live call initiation and fresh completion.',
      'A webhook payload must come from a trusted form/CRM and cannot invent permission. Configure native header authentication and replace source placeholders.',
      'HubSpot writes contact properties, not a timeline-note engagement. Missing email skips that write. Connected destinations must be configured; failure after initiation requires reconciliation, never a replacement call.'
    ],
    howItWorks:
      'A server-side form or CRM sends an authenticated normalized lead. The workflow checks consent and calling hours, upserts the Ringee contact, starts one call, waits for analysis and updates HubSpot by email when one is available.',
    outcome:
      'A first-contact result, updated HubSpot contact properties when a real email is available, and an explicit handoff for unresolved leads.',
    prerequisites: [
      'Install n8n-nodes-ringee@0.1.2 from the verified n8n editor listing on Cloud, or Settings → Community nodes on compatible self-hosted n8n.',
      'Create a Ringee account and a workspace Custom Integration. Keep its API key and, for Ringee Trigger, Signing Secret in an n8n Ringee API credential.',
      'Prepare dedicated demonstration resources and retention settings. All service destinations must be configured before activation.',
      'A Ringee Organization with credits, an eligible caller number and a voice agent configured in Ringee; no agent management API operation is required.',
      'Recipient permission evidence, a current suppression check, explicit do-not-call state, an IANA recipient timezone, and a persistent source record ID.'
    ],
    setupDetail:
      'Send the normalized example from a trusted server-side form/CRM automation. Typeform/Tally can use their native trigger plus a field-mapping step; Facebook Lead Ads fields are under data with Simplify Output; HubSpot workflows should send a stable submission/activity ID. Do not expose the intake credential in a browser form. Set Header Auth on the webhook credential. The immediate webhook response acknowledges receipt; it does not mean a call succeeded. After-hours requests are held for manual scheduling, never dialed later automatically.',
    columns: [
      {
        node: 'Save actual call result',
        fields:
          'recordId, callKey, call_id, status, outcome, summary, sentiment, route, attemptCount.'
      }
    ],
    example: {
      recordId: 'demo-request-001',
      name: 'Alex Example',
      phone: '+14155550123',
      email: 'alex@example.com',
      timezone: 'America/New_York',
      consent: false,
      consentRecordedAt: '2026-12-02T12:00:00Z',
      authorized: false,
      suppressionChecked: false,
      doNotCall: false,
      attemptCount: 0,
      status: 'ready'
    },
    calling: true,
    priority: 'P0',
    estimatedSetup: '30–50 minutes',
    estimateBasis:
      'Planning estimate for an already approved Ringee account and existing service credentials; not a timed live-account setup.',
    download:
      '/integrations/n8n/workflows/commercial/03-instant-inbound-leads.json',
    diagram:
      '/integrations/n8n/workflows/commercial/03-instant-inbound-leads.svg',
    faqs: [
      [
        'Which forms and CRMs can send leads?',
        'A trusted server-side form handler or CRM automation can send the documented JSON to the authenticated webhook. Native Typeform, Tally and Facebook Lead Ads triggers can replace intake after you map their fields.'
      ],
      [
        'Does instant mean calls run outside business hours?',
        'No. The recipient’s IANA timezone and permitted calling window take priority. After-hours leads are held for manual scheduling.'
      ],
      [
        'Is an email address required to call?',
        'An eligible phone number and permission evidence are required. A real email is needed only for HubSpot matching; without one, the call result still goes to the results sheet and sales team.'
      ]
    ],
    officialUrl: null
  },
  {
    slug: '04-missed-call-recovery',
    title: 'Recover missed inbound calls with authorized Ringee AI callbacks',
    seoTitle: 'n8n missed call recovery with AI callbacks | Ringee',
    description:
      'Turn signed Ringee missed-call events into authorized AI callbacks, with caller deduplication, local calling hours and a final outcome log.',
    problem:
      'Recover eligible missed inquiries with one controlled callback per caller and local day, and record the final result.',
    audience:
      'Local businesses, clinics, professional services and support teams.',
    services: ['Ringee', 'Ringee Trigger', 'Google Sheets', 'Slack'],
    optionalWrites: [],
    validationNotes: [
      'Live integration operations not exercised: Genuine production missed-call delivery and detail reconciliation, Google Sheets permission lookup/result write, Slack notification and a new real callback.',
      'A missed call is not consent. Call Get establishes inbound human direction because call.missed alone does not. Keep callback permissions separate from result rows.',
      'Configure the native Ringee Trigger signing secret, HTTPS production URL and subscribed events. HMAC freshness, loop guards and bounded dedupe were checked locally; delivery is not exactly once.'
    ],
    howItWorks:
      'A signed call.missed event leads to a call-detail read to confirm inbound direction. An existing contact and permission row are retrieved. Only recent human inbound misses with documented callback authorization pass. AI and callback-generated events are rejected.',
    outcome:
      'A recorded callback outcome and a team notification without recursive callback loops.',
    prerequisites: [
      'Install n8n-nodes-ringee@0.1.2 from the verified n8n editor listing on Cloud, or Settings → Community nodes on compatible self-hosted n8n.',
      'Create a Ringee account and a workspace Custom Integration. Keep its API key and, for Ringee Trigger, Signing Secret in an n8n Ringee API credential.',
      'Prepare dedicated demonstration resources and retention settings. All service destinations must be configured before activation.',
      'A Ringee Organization with credits, an eligible caller number and a voice agent configured in Ringee; no agent management API operation is required.',
      'Recipient permission evidence, a current suppression check, explicit do-not-call state, an IANA recipient timezone, and a persistent source record ID.',
      'A publicly reachable HTTPS Ringee Trigger Production URL in the Custom Integration Outbound URL, and subscriptions matching the canvas.'
    ],
    setupDetail:
      'Use a separate permission sheet keyed by the caller’s exact E.164 phone. A missed call alone is not blanket authorization. Call details are retrieved to prove inbound direction; events without it fail closed. Reject AI-origin calls, callback-prefixed events and events older than 30 minutes. The same caller can receive at most one call per local day under this client namespace; the call key is stable across duplicate missed-call events. Different client workspaces need separate Ringee credentials. There is no second callback attempt.',
    columns: [
      {
        node: 'Save actual call result',
        fields:
          'recordId, callKey, call_id, status, outcome, summary, sentiment, route, attemptCount.'
      }
    ],
    example: {
      event: {
        event: 'call.missed',
        eventId: 'demo-missed-event',
        occurredAt: '2026-12-02T15:00:00Z',
        data: {
          callId: '55555555-5555-4555-8555-555555555555',
          fromNumber: '+14155550123',
          toNumber: '+14155550100'
        }
      },
      permissionRow: {
        recordId: 'demo-request-001',
        name: 'Alex Example',
        phone: '+14155550123',
        email: 'alex@example.com',
        timezone: 'America/New_York',
        consent: false,
        consentRecordedAt: '2026-12-02T12:00:00Z',
        authorized: false,
        suppressionChecked: false,
        doNotCall: false,
        attemptCount: 0,
        status: 'ready'
      }
    },
    calling: true,
    priority: 'P0',
    estimatedSetup: '30–50 minutes',
    estimateBasis:
      'Planning estimate for an already approved Ringee account and existing service credentials; not a timed live-account setup.',
    download:
      '/integrations/n8n/workflows/commercial/04-missed-call-recovery.json',
    diagram:
      '/integrations/n8n/workflows/commercial/04-missed-call-recovery.svg',
    faqs: [
      [
        'Is a missed call enough permission for an automated callback?',
        'The workflow requires a separate, current permission row for the caller. A missed-call event alone does not satisfy its authorization gate.'
      ],
      [
        'How are callback loops prevented?',
        'Only a recent human inbound missed call can pass. The workflow rejects AI-origin calls and callback-generated references, and uses one caller-and-day call key.'
      ],
      [
        'What if several missed calls arrive from one caller?',
        'Within the same local day and client namespace they resolve to the same intended callback. The template does not automatically redial an unanswered callback.'
      ]
    ],
    officialUrl: null
  },
  {
    slug: '05-ai-agent-phone-tool',
    title: 'Give your n8n AI Agent an approved Ringee phone call tool',
    seoTitle: 'n8n AI Agent phone call tool | Ringee',
    description:
      'Attach a native Ringee tool to an n8n AI Agent for one pre-approved phone call. Keep billable targets outside model control.',
    problem:
      'Let an internal AI assistant use native Ringee tools for a single pre-approved phone call and retrieve its result.',
    audience:
      'AI automation agencies, agent developers and internal operations teams.',
    services: [
      'Ringee',
      'Authenticated webhook',
      'n8n AI Agent',
      'OpenAI-compatible chat model',
      'Google Sheets',
      'Slack'
    ],
    optionalWrites: [],
    validationNotes: [
      'Live integration operations not exercised: Live OpenAI/model-provider credentials, tool invocation and selected model behavior, Production authenticated intake, Sheets result upsert, Slack post and fresh telephone lifecycle.',
      'Recipient, agent and idempotency key stay outside model control. A model response cannot grant consent or change the approved billable target. Destructive operations are not tools.',
      'Use the documented n8n 2.49.7/Ringee 0.1.2 native generated Tool variant. Configure a tool-capable chat model; self-hosted community-tool usage must be enabled where required.'
    ],
    howItWorks:
      'An authenticated staff request carries a persistent authorization ID and an approved target. Deterministic gates run before the native AI Agent. Its Ringee Start Call tool has a fixed phone, selected voice agent and stable key. A subsequent public agent-call list read matches that exact external key, withdraws queued work and waits for the actual result.',
    outcome:
      'An assistant that can make the approved call, explain its call ID and look up supported conversation results.',
    prerequisites: [
      'Install n8n-nodes-ringee@0.1.2 from the verified n8n editor listing on Cloud, or Settings → Community nodes on compatible self-hosted n8n.',
      'Create a Ringee account and a workspace Custom Integration. Keep its API key and, for Ringee Trigger, Signing Secret in an n8n Ringee API credential.',
      'Prepare dedicated demonstration resources and retention settings. All service destinations must be configured before activation.',
      'A Ringee Organization with credits, an eligible caller number and a voice agent configured in Ringee; no agent management API operation is required.',
      'Recipient permission evidence, a current suppression check, explicit do-not-call state, an IANA recipient timezone, and a persistent source record ID.'
    ],
    setupDetail:
      'Only a trusted internal approval system may send approved=true with a persistent authorizationId. A customer or model cannot grant that approval. The native AI Agent has a selectable chat model and direct Ringee Tool connections. Its billable target, voice agent and idempotency key are fixed outside $fromAI. Read tools discover contacts, agents, caller numbers and a known call result. Example operator request: “Call the pre-approved contact about their requested appointment, once, and return the call ID.” The assistant call ID is reconciled against the selected voice agent’s recent calls using metadata.external_id equal to the persistent approval key. Select the same voice agent in the tool and in Find calls for the approved voice agent. A missing or ambiguous match stops for manual reconciliation. The workflow then withdraws a queued call and reads its result with bounded waits, just like the deterministic calling templates. It never trusts a model-written call ID for cancellation.',
    columns: [
      {
        node: 'Save actual call result',
        fields:
          'recordId, callKey, call_id, status, outcome, summary, sentiment, route, attemptCount.'
      }
    ],
    example: {
      recordId: 'demo-request-001',
      name: 'Alex Example',
      phone: '+14155550123',
      email: 'alex@example.com',
      timezone: 'America/New_York',
      consent: false,
      consentRecordedAt: '2026-12-02T12:00:00Z',
      authorized: false,
      suppressionChecked: false,
      doNotCall: false,
      attemptCount: 0,
      status: 'ready',
      authorizationId: 'demo-approval-001',
      approved: false
    },
    calling: true,
    priority: 'P0',
    estimatedSetup: '35–60 minutes',
    estimateBasis:
      'Planning estimate for an already approved Ringee account and existing service credentials; not a timed live-account setup.',
    download:
      '/integrations/n8n/workflows/commercial/05-ai-agent-phone-tool.json',
    diagram:
      '/integrations/n8n/workflows/commercial/05-ai-agent-phone-tool.svg',
    faqs: [
      [
        'Can the AI choose a different person to call?',
        'The billable tool’s target, voice agent and idempotency key are configured outside model control. The model can request the approved tool but cannot replace those parameters.'
      ],
      [
        'How is approval represented?',
        'A trusted internal system sends an approved request with a persistent authorization ID and recipient permission evidence. A customer message or model response cannot grant that approval.'
      ],
      [
        'When is the conversation result available?',
        'Telephone calls complete asynchronously. The workflow reconciles the accepted call by its exact external key, handles queued work and uses bounded result reads. Pending analysis remains visible.'
      ]
    ],
    officialUrl: null
  },
  {
    slug: '06-crm-sales-follow-up',
    title: 'Automate authorized HubSpot sales follow-up calls with Ringee',
    seoTitle: 'n8n HubSpot sales follow-up calls | Ringee',
    description:
      'Start authorized AI follow-up calls from due HubSpot activities. Save actual outcomes and create deduplicated follow-up tasks.',
    problem:
      'Turn due CRM follow-ups into controlled calls and write actual conversation outcomes back to HubSpot.',
    audience: 'Sales teams and agencies operating repeatable client pipelines.',
    services: [
      'Ringee',
      'Authenticated webhook',
      'HubSpot',
      'Google Sheets',
      'Slack'
    ],
    optionalWrites: [],
    validationNotes: [
      'Live integration operations not exercised: CRM automation delivery, HubSpot contact read/upsert and properties, Sheets results/task upserts and Slack post, New live call initiation and fresh asynchronous completion.',
      'The customer CRM automation supplies a stable due-activity ID and permission evidence. This export does not poll or create a native HubSpot engagement.',
      'Follow-up tasks are upserted in a dedicated Sheets Tasks tab. Match real email and configure the four documented HubSpot text properties; preserve activity IDs for duplicate prevention.'
    ],
    howItWorks:
      'A CRM automation sends a due follow-up with a stable activity ID and permission evidence. The workflow retrieves the HubSpot contact, checks the intended stage and due time, then records the call result and creates a follow-up task when needed.',
    outcome:
      'A recorded Ringee result, HubSpot contact properties and a deduplicated Sheets follow-up task for the sales owner.',
    prerequisites: [
      'Install n8n-nodes-ringee@0.1.2 from the verified n8n editor listing on Cloud, or Settings → Community nodes on compatible self-hosted n8n.',
      'Create a Ringee account and a workspace Custom Integration. Keep its API key and, for Ringee Trigger, Signing Secret in an n8n Ringee API credential.',
      'Prepare dedicated demonstration resources and retention settings. All service destinations must be configured before activation.',
      'A Ringee Organization with credits, an eligible caller number and a voice agent configured in Ringee; no agent management API operation is required.',
      'Recipient permission evidence, a current suppression check, explicit do-not-call state, an IANA recipient timezone, and a persistent source record ID.'
    ],
    setupDetail:
      'Configure the CRM automation to send a due activity ID, hubspotContactId, followUpAt and stage, plus the permission fields. eligibleStage defaults to follow_up. Only activities due within the previous 24 hours pass. Retrieve HubSpot phone and email rather than trusting a model. A new approved follow-up needs a new source activity ID and fresh eligibility evidence. The Tasks sheet is an idempotent task queue keyed by call ID; assign it to the sales owner. It is not a native HubSpot task.',
    columns: [
      {
        node: 'Save actual call result',
        fields:
          'recordId, callKey, call_id, status, outcome, summary, sentiment, route, attemptCount.'
      },
      {
        node: 'Upsert follow-up task',
        fields: 'taskId, recordId, status, dueAt, reason, call_id.'
      }
    ],
    example: {
      recordId: 'demo-request-001',
      name: 'Alex Example',
      phone: '+14155550123',
      email: 'alex@example.com',
      timezone: 'America/New_York',
      consent: false,
      consentRecordedAt: '2026-12-02T12:00:00Z',
      authorized: false,
      suppressionChecked: false,
      doNotCall: false,
      attemptCount: 0,
      status: 'ready',
      hubspotContactId: '',
      followUpAt: '2026-12-02T15:00:00Z',
      stage: 'follow_up'
    },
    calling: true,
    priority: 'P1',
    estimatedSetup: '30–50 minutes',
    estimateBasis:
      'Planning estimate for an already approved Ringee account and existing service credentials; not a timed live-account setup.',
    download:
      '/integrations/n8n/workflows/commercial/06-crm-sales-follow-up.json',
    diagram:
      '/integrations/n8n/workflows/commercial/06-crm-sales-follow-up.svg',
    faqs: [
      [
        'What makes a CRM follow-up eligible?',
        'The source activity must be due, in the configured pipeline stage, authorized and within the recipient’s calling hours. Its activity ID remains stable across retries.'
      ],
      [
        'Does the template create a task in HubSpot?',
        'It updates HubSpot contact properties and upserts a task in a dedicated Tasks sheet. This avoids duplicate CRM engagement creation during repeated event delivery.'
      ],
      [
        'Can I schedule another follow-up later?',
        'A separate, deliberately approved activity needs its own stable activity ID and fresh eligibility evidence. The template does not automatically retry the prior call.'
      ]
    ],
    officialUrl: null
  },
  {
    slug: '07-call-summary-to-crm',
    title: 'Summarize Ringee phone calls and update HubSpot automatically',
    seoTitle: 'n8n call summaries and outcomes to HubSpot | Ringee',
    description:
      'Send Ringee call summaries and outcomes to HubSpot. Keep available transcripts in Ringee and queue follow-ups in Google Sheets.',
    problem:
      'Keep actual call summaries and outcomes with the HubSpot contact and queue supported follow-ups. Available transcript text stays in Ringee and the Conversation record by default.',
    audience: 'Sales operations, account managers and CRM automation agencies.',
    services: ['Ringee', 'Ringee Trigger', 'HubSpot', 'Google Sheets', 'Slack'],
    optionalWrites: [],
    validationNotes: [
      'Live integration operations not exercised: Genuine production completion/recording events for this workflow, HubSpot contact-property upsert, Sheets result/task upserts and Slack message delivery.',
      'Available transcript text stays in the Conversation record/Ringee; the export does not copy it to HubSpot or Slack by default. CRM summary writes are essential to the advertised CRM sync and require configuration.',
      'Analysis/transcripts can be missing or delayed; bounded reads retain analysis_pending. A real email is required for the CRM match. Follow-up tasks use Sheets, not duplicate-prone CRM engagements. This workflow initiates no calls.'
    ],
    howItWorks:
      'Signed completion or recording events initiate bounded call-detail reads. The workflow waits for AI analysis, labels missing transcripts, writes a record keyed by call ID and updates HubSpot only for an existing caller email. Callback outcomes create a task.',
    outcome:
      'Call context in the CRM and a visible queue for conversations that still need review.',
    prerequisites: [
      'Install n8n-nodes-ringee@0.1.2 from the verified n8n editor listing on Cloud, or Settings → Community nodes on compatible self-hosted n8n.',
      'Create a Ringee account and a workspace Custom Integration. Keep its API key and, for Ringee Trigger, Signing Secret in an n8n Ringee API credential.',
      'Prepare dedicated demonstration resources and retention settings. All service destinations must be configured before activation.',
      'A publicly reachable HTTPS Ringee Trigger Production URL in the Custom Integration Outbound URL, and subscriptions matching the canvas.'
    ],
    setupDetail:
      'Subscribe to Call Completed and Recording Ready. Events may arrive before analysis or without a transcript. Two reads wait up to seven minutes; ready=false remains visible. The full detail is read using Call → Get with Simplify off. Transcript text is available in Conversation record but is not sent to Slack or copied to the CRM by default. Keep recording/transcription consent and retention policies in your own systems. Tasks are upserted into a Tasks sheet, not created as duplicate-prone CRM engagements.',
    columns: [
      {
        node: 'Save actual call result',
        fields:
          'recordId, callKey, call_id, status, outcome, summary, sentiment, route, attemptCount.'
      },
      {
        node: 'Upsert follow-up task',
        fields: 'taskId, recordId, status, dueAt, reason, call_id.'
      }
    ],
    example: {
      event: 'call.completed',
      eventId: 'demo-completed-event',
      occurredAt: '2026-12-02T15:00:00Z',
      data: {
        callId: '55555555-5555-4555-8555-555555555555'
      }
    },
    calling: false,
    priority: 'P1',
    estimatedSetup: '25–45 minutes',
    estimateBasis:
      'Planning estimate for an already approved Ringee account and existing service credentials; not a timed live-account setup.',
    download:
      '/integrations/n8n/workflows/commercial/07-call-summary-to-crm.json',
    diagram:
      '/integrations/n8n/workflows/commercial/07-call-summary-to-crm.svg',
    faqs: [
      [
        'Does every completed call have a transcript?',
        'No. Completion, recording, transcription and AI analysis can become available at different times. The workflow marks missing data and stops after bounded waits.'
      ],
      [
        'Are full transcripts posted to Slack?',
        'No. Slack receives the call reference and supported outcome. Available transcript text stays in the conversation record unless you deliberately configure a destination for it.'
      ],
      [
        'How are follow-up tasks deduplicated?',
        'The Tasks sheet uses the call ID as an upsert key. CRM contact properties also use stable updates. Team notifications remain best effort and may repeat after a crash.'
      ]
    ],
    officialUrl: null
  },
  {
    slug: '08-ai-receptionist-handoff',
    title: 'Connect your Ringee AI receptionist to Slack and HubSpot',
    seoTitle: 'n8n AI receptionist handoffs to Slack and HubSpot | Ringee',
    description:
      'Route Ringee AI receptionist conversations to Slack and HubSpot. The receptionist handles the call; n8n coordinates the handoff.',
    problem:
      'Bring completed inbound receptionist conversations into the team inbox and CRM without rebuilding the voice receptionist in n8n.',
    audience:
      'Reception teams, local services, clinics and client-facing agencies.',
    services: ['Ringee', 'Ringee Trigger', 'HubSpot', 'Google Sheets', 'Slack'],
    optionalWrites: [],
    validationNotes: [
      'Live integration operations not exercised: A genuine inbound receptionist call/event and delayed analysis, HubSpot contact properties, Sheets result upsert and Slack handoff.',
      'The receptionist answers inside Ringee and must already be assigned to a number. This workflow coordinates records and notifications; it is not a live phone-transfer operation.',
      'Use supported returned fields, not an assumed department/urgency schema. Missing email skips CRM; incomplete analysis requires human review. Configure retained handoff destinations. This workflow initiates no outbound call.'
    ],
    howItWorks:
      'The receptionist already running in Ringee answers the phone. n8n verifies a signed completion event, confirms inbound AI direction, retrieves delayed analysis and upserts the CRM contact when an email exists. Slack receives the call reference and outcome, with review required for incomplete analysis.',
    outcome: 'A team handoff backed by the actual receptionist conversation.',
    prerequisites: [
      'Install n8n-nodes-ringee@0.1.2 from the verified n8n editor listing on Cloud, or Settings → Community nodes on compatible self-hosted n8n.',
      'Create a Ringee account and a workspace Custom Integration. Keep its API key and, for Ringee Trigger, Signing Secret in an n8n Ringee API credential.',
      'Prepare dedicated demonstration resources and retention settings. All service destinations must be configured before activation.',
      'A publicly reachable HTTPS Ringee Trigger Production URL in the Custom Integration Outbound URL, and subscriptions matching the canvas.'
    ],
    setupDetail:
      'Configure the receptionist and incoming number inside Ringee before using this workflow. n8n does not answer or stream the audio. Only inbound AI conversations pass the use-case gate. The actual summary and extractedData remain available for your team to review; this template does not assume an urgency or department schema. Customize routing only after observing your own agent’s actual output. Missing email skips CRM upsert and still reaches Slack.',
    columns: [
      {
        node: 'Save actual call result',
        fields:
          'recordId, callKey, call_id, status, outcome, summary, sentiment, route, attemptCount.'
      }
    ],
    example: {
      event: 'call.completed',
      eventId: 'demo-completed-event',
      occurredAt: '2026-12-02T15:00:00Z',
      data: {
        callId: '55555555-5555-4555-8555-555555555555'
      }
    },
    calling: false,
    priority: 'P1',
    estimatedSetup: '25–45 minutes',
    estimateBasis:
      'Planning estimate for an already approved Ringee account and existing service credentials; not a timed live-account setup.',
    download:
      '/integrations/n8n/workflows/commercial/08-ai-receptionist-handoff.json',
    diagram:
      '/integrations/n8n/workflows/commercial/08-ai-receptionist-handoff.svg',
    faqs: [
      [
        'Does n8n answer the incoming call?',
        'The AI receptionist runs inside Ringee and is already assigned to a Ringee number. n8n processes its supported completion event and hands the result to your team.'
      ],
      [
        'Can I route by department or urgency?',
        'Use only fields your configured receptionist actually returns. This template does not assume a department or urgency schema; unresolved inquiries go to human review.'
      ],
      [
        'What happens if the caller has no email?',
        'The CRM email match is skipped. The supported call outcome still reaches the private team channel and results log.'
      ]
    ],
    officialUrl: null
  },
  {
    slug: '09-ai-appointment-booking',
    title: 'Book appointments through Ringee AI calls and sync the booking log',
    seoTitle: 'n8n AI appointment booking and call outcomes | Ringee',
    description:
      'Use a configured Ringee booking agent to call eligible prospects, then sync genuine meeting events into Google Sheets.',
    problem:
      'Contact eligible prospects with a Ringee booking agent and synchronize genuine meeting events into Google Sheets.',
    audience:
      'Consultants, sales teams, real estate businesses and scheduling agencies.',
    services: ['Ringee', 'Google Sheets', 'Ringee Trigger', 'Slack'],
    optionalWrites: [],
    validationNotes: [
      "Live integration operations not exercised: Live Sheets intake/result/booking upserts and Slack posts, The agent's real calendar write and genuine production meeting.created delivery, A new live booking call and asynchronous completion.",
      'Configure the booking agent and its connected calendar in Ringee. A meeting_booked outcome alone does not prove an external calendar write.',
      'Sync the actual meetingId/scheduledAt/duration and optional externalEventId from the signed event. Never create a second Calendar event from an outcome or depend on an appointment object absent from the published result serializer.'
    ],
    howItWorks:
      'A ready prospect row starts an authorized call with a booking agent configured inside Ringee. The agent uses its connected calendar. A separate signed meeting.created branch upserts the actual meeting ID, scheduled time and duration into a bookings sheet. It never creates a second calendar booking.',
    outcome:
      'A genuine Ringee booking and a deduplicated external booking log.',
    prerequisites: [
      'Install n8n-nodes-ringee@0.1.2 from the verified n8n editor listing on Cloud, or Settings → Community nodes on compatible self-hosted n8n.',
      'Create a Ringee account and a workspace Custom Integration. Keep its API key and, for Ringee Trigger, Signing Secret in an n8n Ringee API credential.',
      'Prepare dedicated demonstration resources and retention settings. All service destinations must be configured before activation.',
      'A Ringee Organization with credits, an eligible caller number and a voice agent configured in Ringee; no agent management API operation is required.',
      'Recipient permission evidence, a current suppression check, explicit do-not-call state, an IANA recipient timezone, and a persistent source record ID.',
      'A publicly reachable HTTPS Ringee Trigger Production URL in the Custom Integration Outbound URL, and subscriptions matching the canvas.'
    ],
    setupDetail:
      'Configure an Appointment Booking agent and its real scheduling calendar inside Ringee. The node cannot manage that calendar. Use the separate Meeting Created trigger branch to sync data.meetingId, scheduledAt, duration and externalEventId where present into a Bookings sheet. A call outcome alone does not prove an external calendar event exists. Never create a second Google Calendar event from a booking signal. The exported node’s result type mentions appointment, but the inspected server result serializer does not emit it, so this workflow deliberately uses the actual meeting event.',
    columns: [
      {
        node: 'Save actual call result',
        fields:
          'recordId, callKey, call_id, status, outcome, summary, sentiment, route, attemptCount.'
      },
      {
        node: 'Sync existing booking to sheet',
        fields:
          'meetingId, scheduledAt, duration, status, callId, externalEventId.'
      }
    ],
    example: {
      recordId: 'demo-request-001',
      name: 'Alex Example',
      phone: '+14155550123',
      email: 'alex@example.com',
      timezone: 'America/New_York',
      consent: false,
      consentRecordedAt: '2026-12-02T12:00:00Z',
      authorized: false,
      suppressionChecked: false,
      doNotCall: false,
      attemptCount: 0,
      status: 'ready'
    },
    calling: true,
    priority: 'P1',
    estimatedSetup: '30–50 minutes',
    estimateBasis:
      'Planning estimate for an already approved Ringee account and existing service credentials; not a timed live-account setup.',
    download:
      '/integrations/n8n/workflows/commercial/09-ai-appointment-booking.json',
    diagram:
      '/integrations/n8n/workflows/commercial/09-ai-appointment-booking.svg',
    faqs: [
      [
        'Where does the booking agent find available times?',
        'Configure the voice agent’s real scheduling calendar in Ringee. The n8n node starts the call and consumes its supported results; it does not administer the agent’s calendar.'
      ],
      [
        'Does this create another Google Calendar event?',
        'No. The workflow synchronizes the existing meeting ID and scheduled time from meeting.created into a Bookings sheet. It avoids making a second booking from a call outcome.'
      ],
      [
        'Does a meeting_booked outcome prove calendar synchronization?',
        'A call outcome is not proof of an external calendar write. Use the genuine meeting event and inspect externalEventId when present.'
      ]
    ],
    officialUrl: null
  },
  {
    slug: '10-authorized-payment-reminders',
    title:
      'Send authorized invoice reminder calls with Ringee AI and Google Sheets',
    seoTitle: 'n8n authorized invoice reminder phone calls | Ringee',
    description:
      'Send authorized invoice reminder calls from Google Sheets with Ringee AI. Route outcomes to staff without collecting payment details.',
    problem:
      'Replace manual customer invoice reminder calls with a restrained, permission-checked workflow and staff review.',
    audience:
      'Finance operations, small service businesses and automation agencies.',
    services: ['Ringee', 'Google Sheets', 'Slack'],
    optionalWrites: [],
    validationNotes: [
      'Live integration operations not exercised: Live Sheets invoice reads/result upserts and Slack delivery, Configured reminder agent behavior and a fresh real call.',
      'Only authorized, open, undisputed invoices in the documented due window qualify. Paid/disputed/previously attempted records are held.',
      'The agent must not collect card/bank credentials, passwords or payment tokens. The workflow neither charges a customer nor marks an invoice paid; staff verify payment in the billing system.'
    ],
    howItWorks:
      'A schedule reads open invoices due within three days or overdue by at most thirty days. Disputed, paid, unauthorized and previously attempted records are held. A reminders agent offers a staff callback; it never requests card details or sensitive financial information.',
    outcome:
      'A recorded reminder conversation and a staff follow-up signal, without claiming an invoice was paid.',
    prerequisites: [
      'Install n8n-nodes-ringee@0.1.2 from the verified n8n editor listing on Cloud, or Settings → Community nodes on compatible self-hosted n8n.',
      'Create a Ringee account and a workspace Custom Integration. Keep its API key and, for Ringee Trigger, Signing Secret in an n8n Ringee API credential.',
      'Prepare dedicated demonstration resources and retention settings. All service destinations must be configured before activation.',
      'A Ringee Organization with credits, an eligible caller number and a voice agent configured in Ringee; no agent management API operation is required.',
      'Recipient permission evidence, a current suppression check, explicit do-not-call state, an IANA recipient timezone, and a persistent source record ID.'
    ],
    setupDetail:
      'Maintain the source invoice sheet from your billing system with recordId=invoice ID, invoiceStatus, amountDue, dueAt and disputed. Only open, undisputed invoices due in at most three days or overdue by at most thirty days pass; every invoice has at most one attempted call. A staff member must authorize each reminder. Suggested voice instructions: identify the business, verify the intended recipient without requesting sensitive information, offer a staff callback and stop on refusal. Never request card numbers, bank details, passwords, payment tokens or sensitive account information. The conversation does not mark an invoice paid. Staff verify payment in the billing system and update the source. Customer communication laws and opt-outs remain your responsibility.',
    columns: [
      {
        node: 'Save actual call result',
        fields:
          'recordId, callKey, call_id, status, outcome, summary, sentiment, route, attemptCount.'
      }
    ],
    example: {
      recordId: 'demo-invoice-001',
      name: 'Alex Example',
      phone: '+14155550123',
      email: 'alex@example.com',
      timezone: 'America/New_York',
      consent: false,
      consentRecordedAt: '2026-12-02T12:00:00Z',
      authorized: false,
      suppressionChecked: false,
      doNotCall: false,
      attemptCount: 0,
      status: 'ready',
      invoiceStatus: 'open',
      amountDue: 100,
      dueAt: '2026-12-04T12:00:00Z',
      disputed: false
    },
    calling: true,
    priority: 'P1',
    estimatedSetup: '25–45 minutes',
    estimateBasis:
      'Planning estimate for an already approved Ringee account and existing service credentials; not a timed live-account setup.',
    download:
      '/integrations/n8n/workflows/commercial/10-authorized-payment-reminders.json',
    diagram:
      '/integrations/n8n/workflows/commercial/10-authorized-payment-reminders.svg',
    faqs: [
      [
        'Which invoices can enter the calling path?',
        'Only authorized, open and undisputed invoices due within three days or overdue by at most thirty days. Paid, disputed, previously attempted and ineligible records are held.'
      ],
      [
        'Does the agent take payment details?',
        'No. The reminder offers an appropriate staff follow-up. It must never request card details, bank credentials, passwords or payment tokens.'
      ],
      [
        'Does the workflow mark an invoice paid?',
        'No. Staff verify payment in the billing system. A conversation outcome does not prove payment and does not change the invoice balance.'
      ]
    ],
    officialUrl: null
  },
  {
    slug: '11-controlled-sheet-calling',
    title: 'Turn Google Sheets contacts into controlled Ringee AI call batches',
    seoTitle: 'n8n Google Sheets AI call batches | Ringee',
    description:
      'Run small AI call batches from Google Sheets with Ringee. Check local hours and consent, then save the actual call results.',
    problem:
      'Process a small approved contact queue with serial calls, deduplication, local calling hours and explicit attempt limits.',
    audience:
      'Operations teams and agencies managing consented customer call queues.',
    services: ['Ringee', 'Google Sheets', 'Slack'],
    optionalWrites: [],
    validationNotes: [
      'Live integration operations not exercised: Live Sheets queue/result operations and Slack notification, Fresh real batch calling and asynchronous provider timing.',
      'Default one call per run; hard cap five. This is a per-execution count limit, not a global currency budget or cross-execution mutex.',
      'No public DNC-query or hard spending-budget operation is used. Supply authoritative suppression/permission data and monitor credit; keep stable row IDs and namespace after an ambiguous initiation.'
    ],
    howItWorks:
      'A manual run reads ready sheet rows, normalizes international phone numbers and separates held records. At most the configured one-to-five eligible records proceed serially. Each call uses the persistent row identity and writes its actual result back to the same row. There is no automatic redial.',
    outcome:
      'A small calling queue with traceable results and explicit hold reasons.',
    prerequisites: [
      'Install n8n-nodes-ringee@0.1.2 from the verified n8n editor listing on Cloud, or Settings → Community nodes on compatible self-hosted n8n.',
      'Create a Ringee account and a workspace Custom Integration. Keep its API key and, for Ringee Trigger, Signing Secret in an n8n Ringee API credential.',
      'Prepare dedicated demonstration resources and retention settings. All service destinations must be configured before activation.',
      'A Ringee Organization with credits, an eligible caller number and a voice agent configured in Ringee; no agent management API operation is required.',
      'Recipient permission evidence, a current suppression check, explicit do-not-call state, an IANA recipient timezone, and a persistent source record ID.'
    ],
    setupDetail:
      'Create an input queue with the example fields. Use the same document and queue tab for Read approved source rows and Save actual call result. Results overwrite by recordId and set attemptCount=1; status changes away from ready. Deduplication within an input is by normalized phone; across repeated runs Ringee’s persistent call key prevents another paid call for the same record. Keep record IDs stable and never reuse an ID for a different customer. Overflow and after-hours rows are held; a deliberate later run rechecks eligibility. Calls are serial in one execution. Global concurrency is still controlled by Ringee, not by a workflow-global mutex.',
    columns: [
      {
        node: 'Save actual call result',
        fields:
          'recordId, callKey, call_id, status, outcome, summary, sentiment, route, attemptCount.'
      }
    ],
    example: {
      recordId: 'demo-request-001',
      name: 'Alex Example',
      phone: '+14155550123',
      email: 'alex@example.com',
      timezone: 'America/New_York',
      consent: false,
      consentRecordedAt: '2026-12-02T12:00:00Z',
      authorized: false,
      suppressionChecked: false,
      doNotCall: false,
      attemptCount: 0,
      status: 'ready'
    },
    calling: true,
    priority: 'P1',
    estimatedSetup: '25–45 minutes',
    estimateBasis:
      'Planning estimate for an already approved Ringee account and existing service credentials; not a timed live-account setup.',
    download:
      '/integrations/n8n/workflows/commercial/11-controlled-sheet-calling.json',
    diagram:
      '/integrations/n8n/workflows/commercial/11-controlled-sheet-calling.svg',
    faqs: [
      [
        'How large is a batch?',
        'The default is one call per execution, with a hard maximum of five eligible records. Calls proceed serially within that execution and use stable row identities.'
      ],
      [
        'Is this an unrestricted bulk dialer?',
        'No. Every record needs permission, a current suppression check, a valid international phone number and a recipient timezone. Attempted and after-hours records are held.'
      ],
      [
        'Is the call cap a currency budget?',
        'No. It limits call count. Ringee enforces its credit and capacity protections; you must choose an appropriate workspace balance and monitor actual usage.'
      ]
    ],
    officialUrl: null
  },
  {
    slug: '12-sales-call-performance-report',
    title: 'Send daily or weekly Ringee sales call reports to Slack',
    seoTitle: 'n8n daily and weekly sales call reports | Ringee',
    description:
      'Aggregate Ringee call records into daily or weekly Slack reports, with real answer timestamps, duration and canonical outcome counts.',
    problem:
      'Give sales managers a consistent call activity report using actual public call records and canonical outcomes.',
    audience: 'Sales managers, agency account owners and operations teams.',
    services: ['Ringee', 'Slack'],
    optionalWrites: [],
    validationNotes: [
      'Live integration operations not exercised: The real reporting-period dataset/pagination for this workflow, Slack destination/permissions and scheduled delivery.',
      'Completed is not proof of an answered or successful sales call. Use answeredAt, recorded duration and canonical outcomes; do not infer revenue, conversion, cost or qualification scores.',
      'Configure the reporting period, schedule/timezone, Ringee credential and Slack channel. Empty periods still produce a report; local pagination coverage included 205 records. This workflow initiates no calls.'
    ],
    howItWorks:
      'A schedule retrieves every page of calls for a bounded previous-day or previous-week window. The workflow deduplicates by call ID and aggregates total calls, calls with answeredAt, recorded duration and canonical outcome counts. It sends a concise report to Slack.',
    outcome:
      'A repeatable activity report without invented revenue, cost or qualification metrics.',
    prerequisites: [
      'Install n8n-nodes-ringee@0.1.2 from the verified n8n editor listing on Cloud, or Settings → Community nodes on compatible self-hosted n8n.',
      'Create a Ringee account and a workspace Custom Integration. Keep its API key and, for Ringee Trigger, Signing Secret in an n8n Ringee API credential.',
      'Prepare dedicated demonstration resources and retention settings. All service destinations must be configured before activation.'
    ],
    setupDetail:
      'Set reportDays to 1 or 7 and select a private Slack destination. The default weekday 09:00 schedule uses the workflow timezone; change the schedule for weekly reporting. The window covers the preceding complete one or seven days, ending before today. Counts are based on call createdAt and actual canonical outcomes. answeredAt, when present, is the answer signal; completed does not mean a successful conversation. Duration is recorded seconds, not billable duration. No revenue, costs, qualification conversion or agent-specific reminder outcomes are inferred. A zero-call report is delivered. Overlapping report windows can intentionally report the same call in different reports.',
    columns: [],
    example: {
      id: '55555555-5555-4555-8555-555555555555',
      direction: 'outbound',
      status: 'completed',
      createdAt: '2026-12-01T15:00:00Z',
      answeredAt: '2026-12-01T15:00:10Z',
      durationSeconds: 60,
      outcome: 'meeting_booked'
    },
    calling: false,
    priority: 'P1',
    estimatedSetup: '15–25 minutes',
    estimateBasis:
      'Planning estimate for an already approved Ringee account and existing service credentials; not a timed live-account setup.',
    download:
      '/integrations/n8n/workflows/commercial/12-sales-call-performance-report.json',
    diagram:
      '/integrations/n8n/workflows/commercial/12-sales-call-performance-report.svg',
    faqs: [
      [
        'Which metrics are included?',
        'Total calls, records with answeredAt, recorded duration in seconds and counts of actual canonical outcomes. Records are grouped by their creation time.'
      ],
      [
        'Does completed mean a successful sales conversation?',
        'No. The report keeps completion, answering and outcome counts distinct. It does not infer qualification, revenue or conversions from a completed status.'
      ],
      [
        'Can I run a weekly report?',
        'Set the reporting period to seven days and change the native schedule. Pagination reads the complete selected period; an empty period still produces a report.'
      ]
    ],
    officialUrl: null
  },
  {
    slug: '13-odoo-contact-call-review',
    title: 'Review a Ringee call next to its Odoo contact',
    seoTitle: 'n8n Ringee call review for Odoo contacts | Ringee',
    description:
      'Read one Ringee call and one Odoo contact, match their phone numbers and prepare the call outcome for review.',
    problem:
      'Check that a Ringee call belongs to the right Odoo contact before using its outcome in a sales workflow.',
    audience: 'Sales operations teams connecting Ringee and Odoo.',
    services: ['Ringee', 'Odoo'],
    optionalWrites: [],
    validationNotes: [
      'The workflow reads both records and keeps the result in n8n. Use dedicated test records when setting up the two credentials.'
    ],
    howItWorks:
      'Start manually, read the two selected records and compare their international phone numbers. The result includes call status and outcome only when the numbers match. Treat a mismatch or unavailable phone as a record to review.',
    outcome:
      'A bounded review record with the call reference, contact reference and verified matching state.',
    prerequisites: [
      'Install the verified Ringee node in n8n and create a Ringee API credential for your workspace Custom Integration.',
      'Add an Odoo API credential with read access to the selected contacts. The workflow uses version 2 of the native Odoo node.',
      'Choose a call UUID and Odoo contact ID from records you can access. Store phone numbers in international format.'
    ],
    setupDetail:
      'Enter the two IDs in Choose call and contact, select the two credentials and run manually. Review the pairing before using the outcome. The workflow performs no dial, CRM write or notification.',
    columns: [],
    example: {
      ringeeCallId: '55555555-5555-4555-8555-555555555555',
      odooContactId: 1,
      reviewStatus: 'phone_matches_review_required',
      callStatus: 'completed',
      outcome: 'meeting_booked'
    },
    calling: false,
    priority: 'P2',
    estimatedSetup: '10–20 minutes',
    estimateBasis:
      'Planning estimate for an n8n instance with both read credentials available.',
    download:
      '/integrations/n8n/workflows/commercial/13-odoo-contact-call-review.json',
    diagram: null,
    faqs: [
      [
        'Does this workflow place a call or write to Odoo?',
        'It reads one previously placed Ringee call and one Odoo contact. Use the result for manual review.'
      ],
      [
        'What happens if the numbers differ?',
        'The result marks the pairing as unverified and omits the call outcome. Check both records in their own workspace.'
      ]
    ],
    officialUrl: null
  }
];
export type CommercialN8nTemplate = (typeof COMMERCIAL_N8N_TEMPLATES)[number];
