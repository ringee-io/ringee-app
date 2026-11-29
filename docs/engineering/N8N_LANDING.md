# n8n integration landing page

The dedicated `/integrations/n8n` route renders marketing content from
`apps/frontend/src/features/marketing/content/n8n.ts`. Its directory entry stays
in `INTEGRATIONS`, which also feeds the sitemap. The generic integration route
excludes n8n from its generated paths so the dedicated page owns the URL.

## Layout and brand

The page (`components/n8n-page.tsx`) uses the structure of Ringee's other
detail pages: `DetailLayout` (breadcrumbs and the "On this page" rail built from
each section's `<h2>`), cards from `primitives.tsx`, one dark `zinc-950` band,
the FAQ, and a `CtaSection` that replaces the footer's closing call to action.
Sections, in order: hero, 60-second demo, how it works, use cases, the n8n AI
Agent tool, inside the node, templates, get started, pricing, FAQ.

Colours are Ringee's: emerald, zinc and the theme tokens, in both themes. n8n's
brand colour (`#EA4B71`) appears only in n8n's own logo. The logo is the
official one, copied from n8n's design system (`@n8n/design-system`,
`N8nLogo/logo-icon.svg` and `logo-text.svg` in n8n-io/n8n) into
`components/n8n-logo.tsx` as inline SVG: the mark keeps the brand colour and the
wordmark takes the text colour. It identifies the integration under nominative
fair use, like the partner marks in `company-logos.tsx`. Do not recolour or
redraw it. The Ringee wordmark beside it is drawn from `ringee-logo.ts`.

The scenes in markup (the example workflow, the calendar event, the Slack
message, the AI Agent chat) use sample data and say so where a value could read
as real. The chat uses template 10's own node names (`Phone assistant`,
`Find contact`, `Start call`, `Get call result`); the result panel uses Get
Call Result's field names. Keep both in step with the template and the node.
The action and trigger counts are computed from `N8N_CAPABILITIES` and
`N8N_EVENTS`, so update those lists rather than the numbers.

## Demo video

The demo section shows the 60-second Ringee × n8n demo in English and Spanish
behind a language switch (`components/n8n-demo-video.tsx`). It opens on the
visitor's language and swaps the whole video, sources and poster, on a switch.
This is the one page that offers a video in a language other than its own
(see `content/videos.ts`). Both editions are entries in `MARKETING_VIDEOS`
(`ringee-for-n8n`, `ringee-para-n8n`) with the usual four files in
`public/videos/en` and `public/videos/es`. They are screen recordings of a real
n8n editor running the published node, with captions burned in, so the video
autoplays muted and still reads.

The source renders, script, shot list and narration live in the node
repository, `n8n-nodes-ringee/docs/n8n-marketing-demo`. Re-render there when the
node or a template the video shows changes, then rebuild the web files from
the render: x264 CRF 22 with `+faststart` for the 1080p MP4, VP9 CRF 38 for the
WebM, x264 CRF 24 for the 720p MP4, the source audio copied (Opus for the
WebM), and the poster from 2.4 s, the opening caption. Bump `version` in
`content/videos.ts` with every new render.

## Source and capability checks

The initial page was checked on 2026-11-27 against:

- The live Ringee home, integrations, AI Voice Agents, pricing and open-source pages.
- The actual npm `n8n-nodes-ringee@0.1.2` tarball, especially resource operation
  definitions, `usableAsTool`, credentials and trigger events.
- The public `ringee-io/n8n-nodes-ringee` repository at
  `8df3f2e61c917d528ea5f17019574d34f00101da`, including the workflow files,
  catalog, AI-tool guide and events/results documentation.

Agent creation/editing, calendar configuration/booking operations, number
purchases and carrier setup are not native-node operations. Configured Ringee
agents handle conversations and booking; the receptionist runs in Ringee.
`Call Completed` can precede analysis. There is no separate transcript-ready
event. The HTTP-node reminder is an API alternative, not native Cloud support.

## Updating availability, workflows and media

`N8N.availability` owns the public availability: the hero's two status chips
(`selfHosted`, `cloud`), the explanation under the setup steps (`detail`) and
the Cloud FAQ (`cloudAnswer`). The initial review status comes from the product
owner's submission information: automatic pre-checks passed, demonstration
submitted, manual review pending. Update all four fields together after
confirming official approval and Cloud availability. Passing pre-checks alone
does not mean verified status.

The demo is embedded on the page itself (see above). The example workflow under
"How it works" is labelled as an example and its output as a sample.

All 12 downloads in `public/integrations/n8n/workflows/` are copies of actual
upstream JSON files at `N8N.templateRevision`, with the upstream MIT license in
the parent directory. To update them, inspect the upstream changes, refresh
the copies and revision together, and check the content descriptions against
the graph. Compare parsed JSON when formatting changes. Do not add credentials
or real destination phone numbers. Templates are repository examples, not
official n8n library publications or a claim of testing with live CRM accounts.

Subscription prices come from the existing marketing `PRICING` owner. Usage
prices remain on the canonical pricing/country pages. Preserve the requirement
for Organization for AI voice agents and separate telephony, number and AI costs.

See [ANALYTICS.md](ANALYTICS.md#n8n-acquisition) for the funnel, bounded click
events and limits on cross-device attribution.
