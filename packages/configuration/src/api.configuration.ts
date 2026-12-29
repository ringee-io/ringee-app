const positiveInteger = (name: string, fallback: number): number => {
  const value = Number(process.env[name] ?? fallback);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

const nonNegativeInteger = (name: string, fallback: number): number => {
  const value = Number(process.env[name] ?? fallback);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
};

/**
 * A finite number inside `[min, max]`. Anything else — a typo, `NaN`, a value
 * out of range — falls back to the default with a warning instead of refusing
 * to boot, for settings whose safe value is known (outbound pacing limits).
 */
const boundedNumber = (
  name: string,
  fallback: number,
  min: number,
  max: number,
): number => {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (Number.isFinite(value) && value >= min && value <= max) return value;
  console.warn(
    `${name}=${JSON.stringify(raw)} is not a number between ${min} and ${max}; using ${fallback}.`,
  );
  return fallback;
};

/**
 * How the shared outbound pacing behaves. An unknown value is `enforce`: a typo must not switch off cost protection.
 */
const parseCpsMode = (
  raw: string | undefined,
): "off" | "observe" | "enforce" => {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "off" || value === "observe" || value === "enforce")
    return value;
  if (value) {
    console.warn(`TELNYX_CPS_MODE is invalid; using enforce.`);
  }
  return "enforce";
};

const PILOT_USER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Personal workspaces admitted to AI Voice Agents (AGENT-011): `*` admits
 * every one (the result is then `["*"]`), otherwise each entry must be a user
 * id. A malformed entry admits nobody — it is dropped with a warning instead
 * of refusing to boot, so a typo closes the pilot rather than the API.
 */
const parsePersonalPilotUserIds = (raw: string | undefined): string[] => {
  const entries = (raw ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const rejected = entries.filter(
    (id) => id !== "*" && !PILOT_USER_ID.test(id),
  );
  if (rejected.length > 0) {
    console.warn(
      `AI_VOICE_AGENT_PERSONAL_PILOT_USER_IDS ignores ${rejected.length} entr${
        rejected.length === 1 ? "y" : "ies"
      } that are not user ids or "*".`,
    );
  }
  if (entries.includes("*")) return ["*"];
  return [
    ...new Set(
      entries
        .filter((id) => PILOT_USER_ID.test(id))
        .map((id) => id.toLowerCase()),
    ),
  ];
};

const apiConfiguration = {
  PORT: process.env.PORT || 3000,
  DATABASE_URL: process.env.DATABASE_URL!,
  WHATSAPP_PHONE_ID: process.env.WHATSAPP_PHONE_ID!,
  WHATSAPP_PHONE_NUMBER: process.env.WHATSAPP_PHONE_NUMBER!,
  WHATSAPP_TOKEN: process.env.WHATSAPP_TOKEN!,
  WHATSAPP_VERIFY_TOKEN: process.env.WHATSAPP_VERIFY_TOKEN!,
  FRONTEND_URL: process.env.FRONTEND_URL!,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY!,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY!,
  PUBLIC_BACKEND_URL: process.env.BACKEND_URL,
  REDIS_URL: process.env.REDIS_URL!,
  // ── Temporal (durable background jobs / orchestrator) ──
  // Plain gRPC address of the self-hosted Temporal frontend. For local dev,
  // `docker-compose up -d` starts it, or use `temporal server start-dev`.
  TEMPORAL_ADDRESS: process.env.TEMPORAL_ADDRESS || "localhost:7233",
  TEMPORAL_NAMESPACE: process.env.TEMPORAL_NAMESPACE || "default",
  TEMPORAL_TASK_QUEUE: process.env.TEMPORAL_TASK_QUEUE || "ringee",
  RESEND_API_KEY: process.env.RESEND_API_KEY!,
  EMAIL_FROM_NAME: process.env.EMAIL_FROM_NAME!,
  EMAIL_FROM_ADDRESS: process.env.EMAIL_FROM_ADDRESS!,
  BACKEND_URL: process.env.BACKEND_URL!,
  CLERK_WEBHOOK_SIGNING_SECRET: process.env.CLERK_WEBHOOK_SIGNING_SECRET!,
  CLERK_PUBLISHABLE_KEY: process.env.CLERK_PUBLISHABLE_KEY!,
  CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY!,
  APP_ENCRYPTION_SECRET: process.env.APP_ENCRYPTION_SECRET!,
  TELNYX_API_KEY: process.env.TELNYX_API_KEY!,
  TELNYX_CONNECTION_ID: process.env.TELNYX_CONNECTION_ID!,
  /**
   * Call Control Application used to ORIGINATE calls server-side (voicemail
   * drops). `POST /calls` accepts only a Call Control App with a webhook URL —
   * a Credential Connection (what TELNYX_CONNECTION_ID usually is, since it
   * backs the WebRTC SIP credentials) is rejected with error 10015. Falls back
   * to TELNYX_CONNECTION_ID for accounts where both are the same resource.
   */
  TELNYX_CALL_CONTROL_APP_ID:
    process.env.TELNYX_CALL_CONTROL_APP_ID || process.env.TELNYX_CONNECTION_ID,
  TELNYX_PUBLIC_KEY: process.env.TELNYX_PUBLIC_KEY,
  TELNYX_MESSAGING_PROFILE_ID: process.env.TELNYX_MESSAGING_PROFILE_ID,
  // Shared Outbound Voice Profile assigned to every desk-phone SIP connection
  // so outbound calls from physical phones bill through Ringee. Required only
  // when DESK_PHONES_ENABLED is true (validated lazily on device creation).
  TELNYX_OUTBOUND_VOICE_PROFILE_ID:
    process.env.TELNYX_OUTBOUND_VOICE_PROFILE_ID,
  // Master switch for the Desk Phones / SIP Devices feature. When false the
  // CRUD endpoints and the dedicated desk-phone webhook reject all traffic, so
  // the flow can be shipped dark and toggled on per environment.
  DESK_PHONES_ENABLED: process.env.DESK_PHONES_ENABLED === "true",
  /** @deprecated Dial authorization is always required; retained for consumers. */
  TELEPHONY_REQUIRE_DIAL_TOKEN: true,
  /** @deprecated UUIDs are identifiers, never MCP credentials. */
  MCP_LEGACY_UUID_URLS: false,
  // ── MCP OAuth (MCP-010) ── all optional. The authorization server is the
  // Clerk instance named by CLERK_PUBLISHABLE_KEY and the protected resource
  // is `${BACKEND_URL}/api/mcp`; these only override what is published.
  /** Issuer of the OAuth access tokens the MCP endpoint accepts. */
  MCP_OAUTH_ISSUER: process.env.MCP_OAUTH_ISSUER,
  /** Space/comma-separated authorization servers advertised in metadata. */
  MCP_OAUTH_AUTHORIZATION_SERVERS: process.env.MCP_OAUTH_AUTHORIZATION_SERVERS,
  /** Space/comma-separated scopes advertised to MCP clients. */
  MCP_OAUTH_SCOPES: process.env.MCP_OAUTH_SCOPES,
  // Hard per-call ceiling (minutes) for desk-phone outbound calls. Enforced as
  // a Telnyx `time_limit_secs` on the bridged call so an unattended phone can't
  // rack up runaway spend; the real cost is still settled from Telnyx CDRs.
  DESK_PHONE_MAX_CALL_MINUTES: Number(
    process.env.DESK_PHONE_MAX_CALL_MINUTES ?? 120,
  ),
  TELNYX_WEBHOOK_TOLERANCE_SECONDS: Number(
    process.env.TELNYX_WEBHOOK_TOLERANCE_SECONDS ?? 300,
  ),
  // ── Call & message pricing ──
  // Multiplier applied to the provider's cost to reach the customer price.
  // Read here (not from process.env at the call site) so a malformed value is
  // caught at boot instead of silently billing the wrong amount.
  CALL_PROFIT_MARGIN: Number(process.env.CALL_PROFIT_MARGIN ?? 1),
  // Recording cost parts carry their own multiplier; defaults to the call one.
  CALL_RECORDING_PROFIT_MARGIN: Number(
    process.env.CALL_RECORDING_PROFIT_MARGIN ??
      process.env.CALL_PROFIT_MARGIN ??
      1,
  ),
  // Added to CALL_PROFIT_MARGIN when the call presented a verified caller ID.
  // Defaults to 0 — i.e. no surcharge — which is the behaviour that was
  // actually in effect while this was hard-coded. Set it deliberately.
  CALLER_ID_PROFIT_MARGIN_SURCHARGE: Number(
    process.env.CALLER_ID_PROFIT_MARGIN_SURCHARGE ?? 0,
  ),
  MESSAGE_PROFIT_MARGIN: Number(process.env.MESSAGE_PROFIT_MARGIN ?? 1),
  // Flat fee charged per caller-ID verification attempt SENT.
  CALLER_ID_VERIFICATION_FEE: Number(
    process.env.CALLER_ID_VERIFICATION_FEE ?? 1.0,
  ),
  // ── Calendar OAuth (optional; the feature reports a clear error when unset) ──
  GOOGLE_CALENDAR_CLIENT_ID: process.env.GOOGLE_CALENDAR_CLIENT_ID,
  GOOGLE_CALENDAR_CLIENT_SECRET: process.env.GOOGLE_CALENDAR_CLIENT_SECRET,
  MICROSOFT_CALENDAR_CLIENT_ID: process.env.MICROSOFT_CALENDAR_CLIENT_ID,
  MICROSOFT_CALENDAR_CLIENT_SECRET:
    process.env.MICROSOFT_CALENDAR_CLIENT_SECRET,
  // Caller ID presented by Ringee-owned outbound flows when no workspace number
  // applies (optional).
  RINGEE_PUBLIC_CALLER_ID: process.env.RINGEE_PUBLIC_CALLER_ID,
  // Destination for internal free-trial / credit request notifications.
  RINGEE_TEAM_EMAIL:
    process.env.RINGEE_TEAM_EMAIL || process.env.EMAIL_FROM_ADDRESS,
  // Trustpilot's BCC invitation address. Any transactional email blind-copied
  // to it turns into a review invitation for that recipient, so it is only ever
  // added to mail the customer already expects. Optional: unset means no
  // invitation is triggered and the email is sent exactly as it is.
  TRUSTPILOT_INVITE_BCC_EMAIL: process.env.TRUSTPILOT_INVITE_BCC_EMAIL,
  // ── Call Recording & Transcription (Deepgram) ──
  // Optional: when unset, recording still works but transcription is disabled
  // and the service surfaces a clear error instead of crashing at boot.
  DEEPGRAM_API_KEY: process.env.DEEPGRAM_API_KEY,
  DEEPGRAM_MODEL: process.env.DEEPGRAM_MODEL || "nova-2",
  // Deepgram language hint. "multi" enables multilingual transcription; set a
  // concrete code (e.g. "en", "es") to lock the language.
  DEEPGRAM_LANGUAGE: process.env.DEEPGRAM_LANGUAGE || "multi",
  // Credits billed per transcribed minute before margin is applied.
  TRANSCRIPTION_CREDIT_COST_PER_MINUTE: Number(
    process.env.TRANSCRIPTION_CREDIT_COST_PER_MINUTE ?? 0.01,
  ),
  // Profit margin multiplier for transcription charges.
  // 1 = charge provider-equivalent cost, 1.5 = +50%.
  TRANSCRIPTION_CREDIT_PROFIT_MARGIN: Number(
    process.env.TRANSCRIPTION_CREDIT_PROFIT_MARGIN ?? 1,
  ),
  // Public wss:// URL Telnyx dials for the live media stream. The bridge runs
  // on the SAME host/port as the API (path /media-stream), so this is just the
  // public API origin with wss:// + /media-stream, e.g.
  // wss://api.example.com/media-stream. Required for realtime transcription.
  TRANSCRIPTION_MEDIA_STREAM_PUBLIC_URL:
    process.env.TRANSCRIPTION_MEDIA_STREAM_PUBLIC_URL,
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET!,
  // Number of reverse-proxy hops in front of Express. Keep at 0 when the API is
  // directly internet-facing; set the exact hop count in production so req.ip
  // cannot be spoofed through X-Forwarded-For.
  TRUST_PROXY_HOPS: nonNegativeInteger("TRUST_PROXY_HOPS", 0),
  // Stripe card-testing controls. Request limits stop PaymentIntent/SetupIntent
  // creation floods; failure limits are driven by signed Stripe webhooks.
  STRIPE_ABUSE_REQUEST_WINDOW_SECONDS: positiveInteger(
    "STRIPE_ABUSE_REQUEST_WINDOW_SECONDS",
    600,
  ),
  STRIPE_ABUSE_MAX_REQUESTS_PER_USER: positiveInteger(
    "STRIPE_ABUSE_MAX_REQUESTS_PER_USER",
    20,
  ),
  STRIPE_ABUSE_MAX_REQUESTS_PER_IP: positiveInteger(
    "STRIPE_ABUSE_MAX_REQUESTS_PER_IP",
    60,
  ),
  STRIPE_ABUSE_FAILURE_WINDOW_SECONDS: positiveInteger(
    "STRIPE_ABUSE_FAILURE_WINDOW_SECONDS",
    3600,
  ),
  STRIPE_ABUSE_MAX_FAILURES_PER_USER: positiveInteger(
    "STRIPE_ABUSE_MAX_FAILURES_PER_USER",
    5,
  ),
  STRIPE_ABUSE_MAX_FAILURES_PER_IP: positiveInteger(
    "STRIPE_ABUSE_MAX_FAILURES_PER_IP",
    15,
  ),
  STRIPE_ABUSE_BLOCK_SECONDS: positiveInteger(
    "STRIPE_ABUSE_BLOCK_SECONDS",
    86400,
  ),
  TRIGGERLOOP_BASE_URL: process.env.TRIGGERLOOP_BASE_URL!,
  TRIGGERLOOP_API_KEY: process.env.TRIGGERLOOP_API_KEY!,
  TRIGGERLOOP_PROJECT_KEY: process.env.TRIGGERLOOP_PROJECT_KEY || "ringee",
  // ── CRM Integrations ──
  // An OAuth CRM opens to new connections once its client id and secret are
  // set; until then the catalog shows it as coming soon.
  // CRMs connected with the customer's own API key have no credentials of ours
  // to wait for, so they open by name: a comma-separated list of `nocrm` and
  // `activecampaign`. Empty (the default) keeps both closed.
  CRM_API_KEY_PROVIDERS: (process.env.CRM_API_KEY_PROVIDERS ?? "")
    .split(",")
    .map((provider) => provider.trim())
    .filter(Boolean),
  PIPEDRIVE_OAUTH_CLIENT_ID: process.env.PIPEDRIVE_OAUTH_CLIENT_ID,
  PIPEDRIVE_OAUTH_CLIENT_SECRET: process.env.PIPEDRIVE_OAUTH_CLIENT_SECRET,
  PIPEDRIVE_DIALER_JWT_SECRET: process.env.PIPEDRIVE_DIALER_JWT_SECRET,
  CAPSULE_OAUTH_CLIENT_ID: process.env.CAPSULE_OAUTH_CLIENT_ID,
  CAPSULE_OAUTH_CLIENT_SECRET: process.env.CAPSULE_OAUTH_CLIENT_SECRET,
  MONDAY_OAUTH_CLIENT_ID: process.env.MONDAY_OAUTH_CLIENT_ID,
  MONDAY_OAUTH_CLIENT_SECRET: process.env.MONDAY_OAUTH_CLIENT_SECRET,
  MONDAY_WEBHOOK_SIGNING_SECRET: process.env.MONDAY_WEBHOOK_SIGNING_SECRET,
  BITRIX24_OAUTH_CLIENT_ID: process.env.BITRIX24_OAUTH_CLIENT_ID,
  BITRIX24_OAUTH_CLIENT_SECRET: process.env.BITRIX24_OAUTH_CLIENT_SECRET,
  KOMMO_OAUTH_CLIENT_ID: process.env.KOMMO_OAUTH_CLIENT_ID,
  KOMMO_OAUTH_CLIENT_SECRET: process.env.KOMMO_OAUTH_CLIENT_SECRET,
  ZOHO_OAUTH_CLIENT_ID: process.env.ZOHO_OAUTH_CLIENT_ID,
  ZOHO_OAUTH_CLIENT_SECRET: process.env.ZOHO_OAUTH_CLIENT_SECRET,
  ZOHO_OAUTH_REGIONAL_SECRETS: {
    us: process.env.ZOHO_OAUTH_CLIENT_SECRET_US,
    eu: process.env.ZOHO_OAUTH_CLIENT_SECRET_EU,
    au: process.env.ZOHO_OAUTH_CLIENT_SECRET_AU,
    in: process.env.ZOHO_OAUTH_CLIENT_SECRET_IN,
    cn: process.env.ZOHO_OAUTH_CLIENT_SECRET_CN,
    jp: process.env.ZOHO_OAUTH_CLIENT_SECRET_JP,
    ca: process.env.ZOHO_OAUTH_CLIENT_SECRET_CA,
  },
  ZOHO_OAUTH_AUTHORIZATION_REGION:
    process.env.ZOHO_OAUTH_AUTHORIZATION_REGION || "us",
  NOCRM_API_PARTNER_KEY: process.env.NOCRM_API_PARTNER_KEY,
  GOHIGHLEVEL_OAUTH_CLIENT_ID: process.env.GOHIGHLEVEL_OAUTH_CLIENT_ID,
  GOHIGHLEVEL_OAUTH_CLIENT_SECRET: process.env.GOHIGHLEVEL_OAUTH_CLIENT_SECRET,
  GOHIGHLEVEL_OAUTH_SCOPES:
    process.env.GOHIGHLEVEL_OAUTH_SCOPES ||
    "locations.readonly locations/customFields.readonly contacts.readonly contacts.write businesses.readonly businesses.write users.readonly",
  ATTIO_OAUTH_CLIENT_ID: process.env.ATTIO_OAUTH_CLIENT_ID,
  ATTIO_OAUTH_CLIENT_SECRET: process.env.ATTIO_OAUTH_CLIENT_SECRET,
  ATTIO_OAUTH_AUTHORIZE_URL:
    process.env.ATTIO_OAUTH_AUTHORIZE_URL || "https://app.attio.com/authorize",
  ATTIO_OAUTH_TOKEN_URL:
    process.env.ATTIO_OAUTH_TOKEN_URL || "https://app.attio.com/oauth/token",
  ATTIO_API_BASE_URL: process.env.ATTIO_API_BASE_URL || "https://api.attio.com",
  // Optional: without a client id/secret the HubSpot connect flow reports
  // that it is not configured instead of sending users to HubSpot.
  HUBSPOT_OAUTH_CLIENT_ID: process.env.HUBSPOT_OAUTH_CLIENT_ID,
  HUBSPOT_OAUTH_CLIENT_SECRET: process.env.HUBSPOT_OAUTH_CLIENT_SECRET,
  HUBSPOT_OAUTH_AUTHORIZE_URL:
    process.env.HUBSPOT_OAUTH_AUTHORIZE_URL ||
    "https://app.hubspot.com/oauth/authorize",
  HUBSPOT_API_BASE_URL:
    process.env.HUBSPOT_API_BASE_URL || "https://api.hubapi.com",
  // Space-separated. The required scopes must equal the ones configured on
  // the HubSpot app, or HubSpot rejects the install URL. Optional scopes gate
  // contact lists and recording uploads; set it to "" to request none.
  HUBSPOT_OAUTH_SCOPES:
    process.env.HUBSPOT_OAUTH_SCOPES ||
    "oauth crm.objects.contacts.read crm.objects.contacts.write crm.objects.companies.read crm.objects.owners.read",
  HUBSPOT_OAUTH_OPTIONAL_SCOPES:
    process.env.HUBSPOT_OAUTH_OPTIONAL_SCOPES ?? "crm.lists.read files.write",
  /**
   * Who on the team hears about each account Ringee creates and each demo
   * request it decides (LIFE-004, LIFE-005). Unset means Ringee's own team,
   * which a self-hosted deployment should replace with its own address.
   */
  ACCOUNTS_TEAM_EMAIL: process.env.ACCOUNTS_TEAM_EMAIL,
  CRM_DRY_RUN: process.env.CRM_DRY_RUN === "true",
  /**
   * Let servers a customer names — their Odoo, their Custom Integration
   * webhook — live on a private or loopback address. Only for a deployment
   * whose systems share its own network, or local development: on a shared
   * API it would let any tenant reach Ringee's.
   */
  OUTBOUND_ALLOW_PRIVATE_NETWORK:
    process.env.OUTBOUND_ALLOW_PRIVATE_NETWORK === "true",
  // ── Data Enrichment & Lead Search ──
  ENRICHMENT_FEATURE_ENABLED:
    process.env.ENRICHMENT_FEATURE_ENABLED !== "false",
  ENRICHMENT_DRY_RUN: process.env.ENRICHMENT_DRY_RUN === "true",
  ENRICHMENT_DEDUP_TTL_DAYS: Number(
    process.env.ENRICHMENT_DEDUP_TTL_DAYS ?? 30,
  ),
  PROSPEO_API_BASE_URL:
    process.env.PROSPEO_API_BASE_URL || "https://api.prospeo.io",
  APOLLO_API_BASE_URL:
    process.env.APOLLO_API_BASE_URL || "https://api.apollo.io",
  // ── Ringee AI ──
  AI_PROVIDER: (process.env.AI_PROVIDER || "openai") as
    | "openai"
    | "anthropic"
    | "google"
    | "groq",
  OPENAI_DEFAULT_MODEL: process.env.OPENAI_DEFAULT_MODEL || "gpt-5.4-mini",
  OPENAI_SUMMARY_MODEL: process.env.OPENAI_SUMMARY_MODEL || "gpt-5.4-mini",
  ANTHROPIC_DEFAULT_MODEL:
    process.env.ANTHROPIC_DEFAULT_MODEL || "claude-haiku-4-5",
  ANTHROPIC_SUMMARY_MODEL:
    process.env.ANTHROPIC_SUMMARY_MODEL || "claude-haiku-4-5",
  // Profit margin multiplier applied to raw token cost before debiting
  // credits. 1 = charge exactly the provider cost; 1.5 = +50% margin.
  AI_TOKEN_MARGIN: Number(process.env.AI_TOKEN_MARGIN ?? 1),
  AI_TEMPERATURE: Number(process.env.AI_TEMPERATURE ?? 0.4),
  AI_MAX_CONTEXT_MESSAGES: Number(process.env.AI_MAX_CONTEXT_MESSAGES ?? 20),
  AI_SUMMARY_TRIGGER_TOKENS: Number(
    process.env.AI_SUMMARY_TRIGGER_TOKENS ?? 6000,
  ),
  AI_PROMPT_CACHE_ENABLED: process.env.AI_PROMPT_CACHE_ENABLED !== "false",

  // ── Ringee assistant (the floating bar) ──
  // Always Claude, with a model and an effort of its own: it reads neither
  // AI_PROVIDER nor ANTHROPIC_DEFAULT_MODEL, and AI_TOKEN_MARGIN never applies
  // to it — people pay exactly what Claude charges (BILL-024). It is offered
  // only when ANTHROPIC_API_KEY is set and the model has a price.
  AI_ASSISTANT_ENABLED: process.env.AI_ASSISTANT_ENABLED !== "false",
  AI_ASSISTANT_MODEL: process.env.AI_ASSISTANT_MODEL || "claude-haiku-5-5",
  AI_ASSISTANT_EFFORT: (process.env.AI_ASSISTANT_EFFORT || "medium") as
    | "low"
    | "medium"
    | "high"
    | "xhigh"
    | "max",

  // ── AI Voice Agents ──
  // Margin multiplier applied to the provider's own reported cost for an agent
  // conversation (voice engine + LLM tokens) before debiting credits.
  // 1 = charge exactly what the provider charged.
  AI_VOICE_AGENT_PROFIT_MARGIN: Number(
    process.env.AI_VOICE_AGENT_PROFIT_MARGIN ?? 1,
  ),
  // Configurable per-clone base price. Zero keeps cloning free and hides its price.
  AI_VOICE_AGENT_CLONE_BASE_COST_USD:
    process.env.AI_VOICE_AGENT_CLONE_BASE_COST_USD?.trim()
      ? Number(process.env.AI_VOICE_AGENT_CLONE_BASE_COST_USD)
      : 0,
  AI_VOICE_AGENT_CLONE_PROFIT_MARGIN: Number(
    process.env.AI_VOICE_AGENT_CLONE_PROFIT_MARGIN ?? 1,
  ),
  // The model behind each user-facing choice. "Ringee AI" runs on a model the
  // provider hosts itself, so it needs no customer credential; the others are
  // third-party models the customer brings a key for.
  AI_VOICE_AGENT_RINGEE_MODEL:
    process.env.AI_VOICE_AGENT_RINGEE_MODEL || "moonshotai/Kimi-K2.6",
  AI_VOICE_AGENT_OPENAI_MODEL:
    process.env.AI_VOICE_AGENT_OPENAI_MODEL || "openai/gpt-5.2",
  AI_VOICE_AGENT_ANTHROPIC_MODEL:
    process.env.AI_VOICE_AGENT_ANTHROPIC_MODEL || "anthropic/claude-haiku-4-5",
  AI_VOICE_AGENT_GOOGLE_MODEL:
    process.env.AI_VOICE_AGENT_GOOGLE_MODEL || "google/gemini-2.5-flash",
  // Hard cap on an agent call, so an unattended conversation cannot run up
  // unbounded spend. Mirrors DESK_PHONE_MAX_CALL_MINUTES in intent.
  AI_VOICE_AGENT_MAX_CALL_SECONDS: Number(
    process.env.AI_VOICE_AGENT_MAX_CALL_SECONDS ?? 900,
  ),
  // How long a browser test session may keep an agent open to anonymous web
  // calls before the sweeper closes it again.
  AI_VOICE_AGENT_TEST_SESSION_TTL_SECONDS: Number(
    process.env.AI_VOICE_AGENT_TEST_SESSION_TTL_SECONDS ?? 600,
  ),
  // Region of the provider's object storage that holds agent knowledge bases.
  AI_VOICE_AGENT_STORAGE_REGION:
    process.env.AI_VOICE_AGENT_STORAGE_REGION || "us-central-1",
  // Largest knowledge document a user may upload, in megabytes.
  AI_VOICE_AGENT_MAX_DOCUMENT_MB: Number(
    process.env.AI_VOICE_AGENT_MAX_DOCUMENT_MB ?? 20,
  ),
  // Organizations the "Ringee IA Voice Agents" rail and its automations are on
  // for: a comma-separated list of organization ids, or "*" for every
  // organization. Empty (the default) ships the feature dark. The pilot flag
  // for AGENT-018: the rail, its setup endpoints, reminder calls and the
  // confirmation email all read it.
  AI_VOICE_AGENT_AUTOMATIONS_ORG_IDS: (
    process.env.AI_VOICE_AGENT_AUTOMATIONS_ORG_IDS ?? ""
  )
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
  // Personal workspaces enrolled in the AI Voice Agents pilot (AGENT-011,
  // AGENT-018): a comma-separated list of Ringee user ids, each naming one
  // owner's personal workspace. Enrollment opens the module, manual agent calls
  // and automated work for that personal workspace only. Explicit ids only —
  // "*" is not honored here, and neither is the organization list's "*".
  // Empty (the default) admits no personal workspace.
  AI_VOICE_AGENT_PERSONAL_PILOT_USER_IDS: parsePersonalPilotUserIds(
    process.env.AI_VOICE_AGENT_PERSONAL_PILOT_USER_IDS,
  ),
  // Answering-machine detection on outbound AI voice agent calls (AGENT-026).
  // The rollout switch and the emergency stop for the whole feature: off (the
  // default) places every agent call exactly as before — no detection
  // requested, no detection charged, no voicemail handling synced to the
  // provider — whatever each agent has saved. On, each agent's own setting
  // decides, and that setting is on by default.
  AI_VOICE_AGENT_AMD_ENABLED: process.env.AI_VOICE_AGENT_AMD_ENABLED === "true",
  // AI Pipeline — Follow-up Intelligence batch enrichment. Context activation
  // is already explicit, so AI runs unless it is deliberately disabled.
  AI_FOLLOWUP_AI_ENABLED: process.env.AI_FOLLOWUP_AI_ENABLED !== "false",
  // AI Pipeline — semantic, at-most-once full-transcript extraction. Pipeline
  // activation is already explicit per context, so AI is on unless disabled.
  AI_OBJECTION_AI_ENABLED: process.env.AI_OBJECTION_AI_ENABLED !== "false",
  // ── Product analytics and error tracking (Stage 4B) ──
  // The PostHog project token (`phc_…`). It is an ingestion key — the same
  // value the browser receives as NEXT_PUBLIC_POSTHOG_KEY — never a personal
  // or management key. Unset (the default) ships analytics dark: nothing is
  // recorded or sent, and every product path works as before.
  POSTHOG_PROJECT_TOKEN: process.env.POSTHOG_PROJECT_TOKEN,
  // Ingestion host of the project's region: https://us.i.posthog.com or
  // https://eu.i.posthog.com. An invalid value disables analytics, never the API.
  POSTHOG_HOST: process.env.POSTHOG_HOST || "https://us.i.posthog.com",
  // Kill switch for everything analytics does on the server, token or not.
  POSTHOG_ENABLED: process.env.POSTHOG_ENABLED !== "false",
  // Scoped error tracking can be switched off on its own.
  POSTHOG_ERROR_TRACKING_ENABLED:
    process.env.POSTHOG_ERROR_TRACKING_ENABLED !== "false",
  // What every analytics fact and captured exception is tagged with.
  RINGEE_ENVIRONMENT:
    process.env.RINGEE_ENVIRONMENT || process.env.NODE_ENV || "development",
  RINGEE_RELEASE: process.env.RINGEE_RELEASE || "unversioned",
  // ── Telnyx outbound CPS cost protection (docs/telnyx-cps-cost-protection.md) ──
  // Telnyx bills a monthly surcharge on the 95th percentile of the account's
  // hourly peak outbound calls-per-second above 5 CPS. These settings are the
  // durable defaults; the backoffice can override them at runtime (a Redis
  // flush or restart never raises a limit: the override lives in PostgreSQL).
  //
  // "off": no limiter, no counters. "observe": count every outbound
  // attempt and record what enforcement WOULD have deferred, never delay a call.
  // "enforce" (default): strict pacing across every replica and worker.
  TELNYX_CPS_MODE: parseCpsMode(process.env.TELNYX_CPS_MODE),
  // Every deployment sharing a provider BILLING account must use the same
  // coordination database, including staging. Never silently use REDIS_URL:
  // application caches commonly belong to different environments.
  PROVIDER_DISPATCH_REDIS_URL: process.env.PROVIDER_DISPATCH_REDIS_URL || "",
  // The CPS Telnyx bills nothing for. Raising it is a spending decision:
  // CPS 6-25 costs $12 per CPS-month, 26-200 $16, 201-250 $24, 251+ $30.
  TELNYX_CPS_CEILING: boundedNumber("TELNYX_CPS_CEILING", 5, 1, 1000),
  // Share of the ceiling kept unused to absorb network jitter between the
  // moment a call is paced and the moment Telnyx receives it. 0.2 paces at
  // 4 CPS under a 5 CPS ceiling and tolerates 250 ms of jitter.
  TELNYX_CPS_SAFETY_MARGIN: boundedNumber(
    "TELNYX_CPS_SAFETY_MARGIN",
    0.2,
    0,
    0.9,
  ),
  // Which Telnyx BILLING account the credentials belong to. The pacing budget
  // is shared by everything with the same reference, so rotating an API key
  // never resets it and a second key of the same account never doubles it.
  // Never a secret: it is written into Redis keys and logs.
  TELNYX_ACCOUNT_REF: process.env.TELNYX_ACCOUNT_REF || "ringee-managed",
  // Automated traffic (reminders, automations, API/n8n, MCP) one workspace may
  // start per second, on top of the account-wide ceiling.
  DISPATCH_ORG_AUTOMATION_CPS: boundedNumber(
    "DISPATCH_ORG_AUTOMATION_CPS",
    2,
    0.1,
    100,
  ),
  // Integration-started agent calls (public API, n8n, MCP, CLI) wait in a
  // durable queue when provider capacity is short. Off (default): they are
  // placed inline exactly as before. Needs the 20261124150000_provider_dispatch
  // migration and its status-values script applied first.
  DISPATCH_QUEUE_ENABLED: process.env.DISPATCH_QUEUE_ENABLED === "true",
  // Live agent calls one workspace may hold before queued calls wait for a slot.
  DISPATCH_ORG_CONCURRENCY: positiveInteger("DISPATCH_ORG_CONCURRENCY", 25),
  DISPATCH_QUEUE_MAX_PER_WORKSPACE: positiveInteger(
    "DISPATCH_QUEUE_MAX_PER_WORKSPACE",
    1000,
  ),
  DISPATCH_QUEUE_MAX_TOTAL: positiveInteger("DISPATCH_QUEUE_MAX_TOTAL", 5000),
  // How long a queued call may wait before it expires instead of dialing.
  DISPATCH_QUEUE_MAX_WAIT_MINUTES: positiveInteger(
    "DISPATCH_QUEUE_MAX_WAIT_MINUTES",
    120,
  ),
  // The monthly estimated surcharge, in USD, above which an alert fires.
  // 0 alerts on any estimated surcharge.
  TELNYX_CPS_SURCHARGE_BUDGET_USD: boundedNumber(
    "TELNYX_CPS_SURCHARGE_BUDGET_USD",
    0,
    0,
    10_000_000,
  ),
  // ── Backoffice (super admin) ──
  // Comma-separated email allowlist for the internal super-admin area. When
  // unset, the backend falls back to DEFAULT_SUPER_ADMIN_EMAILS (see the
  // SuperAdminGuard) so the module works out of the box for the founders.
  BACKOFFICE_SUPER_ADMIN_EMAILS: process.env.BACKOFFICE_SUPER_ADMIN_EMAILS,
};

const errors = [];

/**
 * A margin or fee must be a REAL number, not just `>= min`.
 *
 * `Number("Infinity")` and `Number("1e309")` both pass a bare `>= 0` check, and
 * an infinite margin silently produces an infinite call cost while an infinite
 * fee refuses every operation the balance is checked against. `Number.isFinite`
 * also rejects the `NaN` that a malformed value parses to.
 */
const isFiniteAtLeast = (value: number, min: number): boolean =>
  Number.isFinite(value) && value >= min;

if (!apiConfiguration.DATABASE_URL) {
  errors.push("DATABASE_URL is not defined");
}

if (!apiConfiguration.PORT) {
  errors.push("PORT is not defined");
}

if (!apiConfiguration.WHATSAPP_PHONE_ID) {
  errors.push("WHATSAPP_PHONE_ID is not defined");
}

if (!apiConfiguration.WHATSAPP_TOKEN) {
  errors.push("WHATSAPP_TOKEN is not defined");
}

if (!apiConfiguration.FRONTEND_URL) {
  errors.push("FRONTEND_URL is not defined");
}

if (!apiConfiguration.OPENAI_API_KEY) {
  errors.push("OPENAI_API_KEY is not defined");
}

if (
  apiConfiguration.AI_PROVIDER === "anthropic" &&
  !apiConfiguration.ANTHROPIC_API_KEY
) {
  errors.push(
    "ANTHROPIC_API_KEY is not defined (required when AI_PROVIDER=anthropic)",
  );
}

if (!isFiniteAtLeast(apiConfiguration.AI_TOKEN_MARGIN, 1)) {
  errors.push("AI_TOKEN_MARGIN must be a finite number >= 1");
}

if (
  !["low", "medium", "high", "xhigh", "max"].includes(
    apiConfiguration.AI_ASSISTANT_EFFORT,
  )
) {
  errors.push("AI_ASSISTANT_EFFORT must be low, medium, high, xhigh or max");
}

if (!isFiniteAtLeast(apiConfiguration.AI_VOICE_AGENT_PROFIT_MARGIN, 1)) {
  errors.push("AI_VOICE_AGENT_PROFIT_MARGIN must be a finite number >= 1");
}

if (!isFiniteAtLeast(apiConfiguration.AI_VOICE_AGENT_CLONE_BASE_COST_USD, 0)) {
  errors.push(
    "AI_VOICE_AGENT_CLONE_BASE_COST_USD must be a finite number >= 0",
  );
}
if (!isFiniteAtLeast(apiConfiguration.AI_VOICE_AGENT_CLONE_PROFIT_MARGIN, 1)) {
  errors.push(
    "AI_VOICE_AGENT_CLONE_PROFIT_MARGIN must be a finite number >= 1",
  );
}

if (!isFiniteAtLeast(apiConfiguration.AI_VOICE_AGENT_MAX_CALL_SECONDS, 30)) {
  errors.push("AI_VOICE_AGENT_MAX_CALL_SECONDS must be a finite number >= 30");
}

if (
  !isFiniteAtLeast(apiConfiguration.AI_VOICE_AGENT_TEST_SESSION_TTL_SECONDS, 60)
) {
  errors.push(
    "AI_VOICE_AGENT_TEST_SESSION_TTL_SECONDS must be a finite number >= 60",
  );
}

if (!isFiniteAtLeast(apiConfiguration.CALL_PROFIT_MARGIN, 0)) {
  errors.push("CALL_PROFIT_MARGIN must be a finite number >= 0");
}

if (!isFiniteAtLeast(apiConfiguration.CALL_RECORDING_PROFIT_MARGIN, 0)) {
  errors.push("CALL_RECORDING_PROFIT_MARGIN must be a finite number >= 0");
}

if (!isFiniteAtLeast(apiConfiguration.CALLER_ID_PROFIT_MARGIN_SURCHARGE, 0)) {
  errors.push("CALLER_ID_PROFIT_MARGIN_SURCHARGE must be a finite number >= 0");
}

if (!isFiniteAtLeast(apiConfiguration.MESSAGE_PROFIT_MARGIN, 0)) {
  errors.push("MESSAGE_PROFIT_MARGIN must be a finite number >= 0");
}

if (!isFiniteAtLeast(apiConfiguration.CALLER_ID_VERIFICATION_FEE, 0)) {
  errors.push("CALLER_ID_VERIFICATION_FEE must be a finite number >= 0");
}

if (
  !isFiniteAtLeast(apiConfiguration.TRANSCRIPTION_CREDIT_COST_PER_MINUTE, 0)
) {
  errors.push(
    "TRANSCRIPTION_CREDIT_COST_PER_MINUTE must be a finite number >= 0",
  );
}

if (!isFiniteAtLeast(apiConfiguration.TRANSCRIPTION_CREDIT_PROFIT_MARGIN, 1)) {
  errors.push(
    "TRANSCRIPTION_CREDIT_PROFIT_MARGIN must be a finite number >= 1",
  );
}

if (!apiConfiguration.PUBLIC_BACKEND_URL) {
  errors.push("PUBLIC_BACKEND_URL is not defined");
}

if (!apiConfiguration.WHATSAPP_VERIFY_TOKEN) {
  errors.push("WHATSAPP_VERIFY_TOKEN is not defined");
}

if (!apiConfiguration.REDIS_URL) {
  errors.push("REDIS_URL is not defined");
}

if (!apiConfiguration.RESEND_API_KEY) {
  errors.push("RESEND_API_KEY is not defined");
}

if (!apiConfiguration.EMAIL_FROM_NAME) {
  errors.push("EMAIL_FROM_NAME is not defined");
}

if (!apiConfiguration.EMAIL_FROM_ADDRESS) {
  errors.push("EMAIL_FROM_ADDRESS is not defined");
}

if (!apiConfiguration.BACKEND_URL) {
  errors.push("BACKEND_URL is not defined");
}

if (!apiConfiguration.CLERK_WEBHOOK_SIGNING_SECRET) {
  errors.push("CLERK_WEBHOOK_SIGNING_SECRET is not defined");
}

if (!apiConfiguration.APP_ENCRYPTION_SECRET) {
  errors.push("APP_ENCRYPTION_SECRET is not defined");
}

if (!apiConfiguration.WHATSAPP_PHONE_NUMBER) {
  errors.push("WHATSAPP_PHONE_NUMBER is not defined");
}

if (!apiConfiguration.TELNYX_API_KEY) {
  errors.push("TELNYX_API_KEY is not defined");
}

if (!apiConfiguration.TELNYX_CONNECTION_ID) {
  errors.push("TELNYX_CONNECTION_ID is not defined");
}

if (!apiConfiguration.STRIPE_SECRET_KEY) {
  errors.push("STRIPE_SECRET_KEY is not defined");
}

if (!apiConfiguration.STRIPE_WEBHOOK_SECRET) {
  errors.push("STRIPE_WEBHOOK_SECRET is not defined");
}

if (errors.length > 0) {
  console.error(errors.join(", "));
  process.exit(1);
}

export { apiConfiguration, parsePersonalPilotUserIds };
