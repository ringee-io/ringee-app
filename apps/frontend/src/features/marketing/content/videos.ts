/**
 * The product videos in `public/videos`, one entry per rendered video.
 *
 * Each video is four files side by side: `<src>.webm` (VP9 + Opus, 1080p),
 * `<src>.mp4` (H.264 + AAC, 1080p), `<src>-720p.mp4` for small screens and
 * `<src>-poster.jpg`. They are rendered from code, so new copy or a new price
 * means a new render under the same name. Bump `version` when that happens: it
 * is appended to every URL, and `next.config.ts` caches the poster, like every
 * image, as immutable for a year.
 *
 * A page shows only a video in its own language: English pages use the files
 * in `/videos` and `/videos/en`, the Spanish editions those in `/videos/es`.
 * The one exception is the n8n page: it offers both editions of its demo
 * behind a language switch, opening on the visitor's language.
 * Every claim a video makes must be true in the product today, the same rule
 * as the page copy around it.
 */
export type MarketingVideo = {
  /** Path from the site root, without the extension. */
  src: string;
  /** Render date of the files on disk (YYYY-MM-DD). */
  version: string;
  /** What the video shows, in its own language: the player's accessible name. */
  label: string;
};

export const MARKETING_VIDEOS = {
  // The home page's product tour. Its counts come from the public number
  // catalog (`number-pricing.generated.json`: 79 countries sell numbers, so
  // "75+"), and its agents are the ones `AGENT_MARKS` names, plus "any MCP
  // client". Re-render when either falls out of date.
  'ringee-commercial': {
    src: '/videos/ringee-commercial',
    version: '2026-10-08',
    label:
      'Ringee in 40 seconds: calls to 180+ countries from the browser, numbers in 75+ countries with a local caller ID, a manual dialer and a power dialer, an AI voice agent booking a meeting, ChatGPT, Claude, OpenClaw and Hermes connected through MCP, the CLI and the public API, and one $20/month plan for the whole team'
  },
  // Not on a page: the home page's tour until 2026-10-08, replaced there by
  // `ringee-commercial`. Integrations end on "and more" on purpose: new ones
  // are added without a re-render.
  'ringee-overview': {
    src: '/videos/ringee-overview',
    version: '2026-10-06',
    label:
      'Ringee in 30 seconds: calls to 180+ countries with a local caller ID, prospecting and a progressive dialer, recording and live transcription, outcomes synced to your CRM, AI voice agents, control from ChatGPT or Claude, every screen, and your own carrier or self-hosting'
  },
  'ringee-features': {
    src: '/videos/ringee-features',
    version: '2026-09-26',
    label:
      'Ringee in 15 seconds: browser calling to 180+ countries, campaigns, recording and transcription, AI voice agents, and control from your AI assistant'
  },
  'international-calls': {
    src: '/videos/en/ringee-international-calls',
    version: '2026-09-27',
    label:
      'International calls from the browser, paid per minute from prepaid credit'
  },
  'campaigns-progressive-dialer': {
    src: '/videos/en/ringee-campaigns-progressive-dialer',
    version: '2026-09-27',
    label:
      'Importing leads, launching a campaign and working the queue with the progressive dialer'
  },
  'built-for-agents': {
    src: '/videos/en/ringee-built-for-agents',
    version: '2026-09-27',
    label:
      'AI agents working with Ringee calls, recordings and transcripts through MCP, the ChatGPT app, the CLI and webhooks'
  },
  'bring-your-own-carrier': {
    src: '/videos/en/ringee-bring-your-own-carrier',
    version: '2026-09-27',
    label:
      'Connecting your carrier or PBX to Ringee as a SIP extension and calling through it'
  },
  'numbers-caller-id': {
    src: '/videos/en/ringee-numbers-caller-id',
    version: '2026-09-27',
    label:
      'Local numbers in every market, automatic caller ID rotation and a daily call cap per number'
  },
  // Not on a page: its AI receptionist books a demo on an inbound call, and a
  // receptionist cannot book meetings (AGENT-016). Needs a re-render first.
  'your-carrier-all-of-ringee': {
    src: '/videos/en/ringee-your-carrier-all-of-ringee',
    version: '2026-09-27',
    label:
      'Your carrier connected to Ringee, with the progressive dialer, AI voice agents and calling from web, mobile and Chrome'
  },

  // Not on a page yet: there is no Spanish edition of international calling.
  'llamadas-internacionales': {
    src: '/videos/es/ringee-llamadas-internacionales',
    version: '2026-09-26',
    label:
      'Llamadas internacionales desde el navegador, pagadas por minuto con saldo prepago'
  },
  'campanas-marcador-progresivo': {
    src: '/videos/es/ringee-campanas-marcador-progresivo',
    version: '2026-09-26',
    label:
      'Importar prospectos, lanzar una campaña y trabajar la cola con el marcador progresivo'
  },
  // Not on a page yet: there is no Spanish edition of AI call automation.
  'hecho-para-agentes': {
    src: '/videos/es/ringee-hecho-para-agentes',
    version: '2026-09-26',
    label:
      'Agentes de IA que usan las llamadas, grabaciones y transcripciones de Ringee mediante MCP, la app de ChatGPT, la CLI y webhooks'
  },
  'trae-tu-operador': {
    src: '/videos/es/ringee-trae-tu-operador',
    version: '2026-09-26',
    label:
      'Conectar tu operador o centralita a Ringee como extensión SIP y llamar a través de él'
  },
  'numeros-caller-id': {
    src: '/videos/es/ringee-numeros-caller-id',
    version: '2026-09-26',
    label:
      'Números locales en cada mercado, rotación automática del identificador de llamada y un límite diario de llamadas por número'
  },
  // Not on a page, for the same reason as `your-carrier-all-of-ringee`.
  'operador-todo-ringee': {
    src: '/videos/es/ringee-operador-todo-ringee',
    version: '2026-09-26',
    label:
      'Tu operador conectado a Ringee, con marcador progresivo, agentes de voz con IA y llamadas desde la web, el móvil y Chrome'
  },

  // The n8n page's demo, both editions (`N8nDemoVideo`). Screen recordings of
  // a real n8n editor running the published `n8n-nodes-ringee` node against
  // real Ringee data, with the captions burned in. The kit, the shot list and
  // the narration are in n8n-nodes-ringee/docs/n8n-marketing-demo; re-render
  // there when the node or a template it shows changes.
  'ringee-for-n8n': {
    src: '/videos/en/ringee-for-n8n',
    version: '2026-11-27',
    label:
      'Ringee for n8n in 60 seconds: an n8n workflow starting a real AI phone call, the Ringee node and its AI voice agents, templates for appointment reminders, lead qualification and follow-ups, call transcripts and AI analysis, an n8n AI Agent using Ringee as a tool, and a template imported from GitHub'
  },
  // The HubSpot page's demo: the website's cut of the recording made for the
  // HubSpot Marketplace listing, real Ringee and real HubSpot with a demo
  // contact. No audio track; the captions are burned in. Kit and cut script:
  // video-sources/hubspot-app-demo/web-cut, outside this repository.
  'ringee-for-hubspot': {
    src: '/videos/en/ringee-for-hubspot',
    version: '2026-12-23',
    label:
      'Calling a HubSpot contact from Ringee: searching for the contact, taking notes during the call, saving the outcome, and then finding the call, its notes and its recording on the contact’s timeline in HubSpot'
  },
  'ringee-para-n8n': {
    src: '/videos/es/ringee-para-n8n',
    version: '2026-11-27',
    label:
      'Ringee para n8n en 60 segundos: un flujo de n8n que inicia una llamada real con IA, el nodo de Ringee y sus agentes de voz, plantillas de recordatorios de citas, calificación de prospectos y seguimientos, transcripciones y análisis con IA de las llamadas, un agente de IA de n8n que usa Ringee como herramienta y una plantilla importada desde GitHub'
  }
} satisfies Record<string, MarketingVideo>;

export type MarketingVideoId = keyof typeof MARKETING_VIDEOS;
