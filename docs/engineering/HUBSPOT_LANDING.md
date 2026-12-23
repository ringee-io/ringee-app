# HubSpot integration landing page

`/integrations/hubspot` targets "hubspot dialer" and "hubspot power dialer". It
is a dedicated route, like n8n's: its directory entry stays in `INTEGRATIONS`
(directory, sitemap, machine view), and the generic `[slug]` route skips it.

| What                          | Where                                                     |
| ----------------------------- | --------------------------------------------------------- |
| Copy, FAQ, sync lists, claims | `apps/frontend/src/features/marketing/content/hubspot.ts` |
| Layout and scenes             | `components/hubspot-page.tsx`                             |
| Metadata, WebPage and Video   | `app/(marketing)/integrations/hubspot/page.tsx`           |
| Marketplace and docs URLs     | `HUBSPOT_MARKETPLACE_URL`, `DOCS_HUBSPOT_URL` (`site.ts`) |

Colours are Ringee's. HubSpot's orange appears only in its own logo
(`public/companies/hubspot.svg`), which is never recoloured or redrawn.

## What the page may claim

Check a new claim against the adapter
([INTEGRATIONS.md](INTEGRATIONS.md), "HubSpot") before writing it.

- **Say "listed on the HubSpot Marketplace".** The listing was approved in
  December 2026. HubSpot certification is a separate programme: do not claim it.
- **AI voice agent calls are not logged by the adapter.** The meetings an agent
  books are. The n8n template `05-hubspot-lead-calling` logs every agent call.
- **Companies are imported, not linked to their contacts.** Nothing calls
  `CrmCompanySyncService.linkContactToCompany`.
- **Do not promise that every contact comes across.** Contacts need a phone
  number, and one sync pass reads at most 5,000 contacts and 5,000 companies
  (`MAX_PAGES` × `PAGE_SIZE` in `crm-bulk-sync.service.ts`).
- **A campaign is filled by its id**, in a contact property named
  `ringee_campaign`, `campaign` or their `_id` forms. Campaigns need an
  organization (`CMP-001`).
- **HubSpot's own power dialer** is described from its Knowledge Base:
  Sales Hub Enterprise and a HubSpot-provided number. Read it again and update
  `HUBSPOT.nativeDialer` when the page is edited.

## Demo video

`ringee-for-hubspot` (34 seconds, no audio, captions burned in) is cut from the
recording made for the Marketplace listing, in real Ringee and real HubSpot with
a demo contact. It leaves out the permissions screen, which showed HubSpot's
"not reviewed" notice before the approval, and the old pricing page. The cut
script and captions are kept with the recording, outside this repository, in
`video-sources/hubspot-app-demo/web-cut`. Bump `version` in `content/videos.ts`
with every new render.
