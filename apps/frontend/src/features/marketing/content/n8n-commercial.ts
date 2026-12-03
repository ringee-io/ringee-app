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
  }
];
export type CommercialN8nTemplate = (typeof COMMERCIAL_N8N_TEMPLATES)[number];
