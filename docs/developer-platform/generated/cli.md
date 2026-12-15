# `ringee` CLI reference

Generated from the CLI's command tree and the operation catalog
(`packages/agent/src/operations`) by `pnpm docs:generate`; do not edit by
hand. It describes the source, which may be ahead of the published
package. Every command also takes the global `--json` flag.

## analytics

Read call analytics — the dashboard overview numbers

### `ringee analytics calls`

Dashboard overview: volume, answer rate, outcomes, funnel

Operation: `analytics.calls` (AN-1, MCP `get_call_analytics`).

| Flag                            | Description                                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `-r, --range <range>`           | preset window (today, yesterday, 7d, 30d, this_month, last_month)                                                 |
| `--from <iso>`                  | custom window start (ISO-8601 with offset)                                                                        |
| `--to <iso>`                    | custom window end (ISO-8601 with offset)                                                                          |
| `--campaign <campaignId\|none>` | restrict to a campaign, or 'none' for calls outside any campaign                                                  |
| `--outcome <outcome>`           | restrict every metric to this outcome                                                                             |
| `--agent <id\|any\|none>`       | filter by AI voice agent                                                                                          |
| `--utc-offset <offset>`         | UTC offset for preset date ranges                                                                                 |
| `--scope <scope>`               | 'personal' or 'organization'                                                                                      |
| `--member <userId>`             | narrow to one member (org admins only)                                                                            |
| `--include <blocks...>`         | blocks to compute (kpis, funnel, by-outcome, over-time, best-time-of-day, agents); default kpis funnel by-outcome |

### `ringee analytics day <date>`

Everything that happened on one day (YYYY-MM-DD): calls, callbacks, meetings

Operation: `analytics.day` (AN-2, MCP `get_day_activity`).

| Flag                            | Description                                                                |
| ------------------------------- | -------------------------------------------------------------------------- |
| `--offset <utcOffset>`          | timezone offset for the day boundaries, e.g. -04:00 (default UTC)          |
| `--campaign <campaignId\|none>` | restrict the calls to a campaign, or 'none' for calls outside any campaign |
| `--outcome <outcomes...>`       | only calls with these outcomes                                             |
| `--no-callbacks`                | skip the callbacks section                                                 |
| `--no-meetings`                 | skip the meetings section                                                  |
| `-l, --limit <n>`               | max calls to return (default 50)                                           |

## call

Invoke an MCP tool by name and print its JSON result

### `ringee call <tool>`

Invoke an MCP tool by name and print its JSON result

| Flag             | Description                                           |
| ---------------- | ----------------------------------------------------- |
| `--input <json>` | tool arguments as a JSON object                       |
| `-y, --yes`      | confirm a sensitive, destructive or unclassified tool |

## callbacks

Manage scheduled callbacks

### `ringee callbacks list`

List scheduled callbacks, soonest first

Operation: `callbacks.list` (CB-1, MCP `list_callbacks`).

| Flag                | Description                                                                  |
| ------------------- | ---------------------------------------------------------------------------- |
| `--status <status>` | filter by status (scheduled, due, in_progress, completed, missed, cancelled) |
| `-p, --page <n>`    | page number                                                                  |
| `-l, --limit <n>`   | page size (max 50)                                                           |

### `ringee callbacks create <contactId> <scheduledAt>`

Schedule a callback (scheduledAt = ISO-8601 with offset, future)

Operation: `callbacks.create` (CB-2, MCP `create_callback`).

| Flag              | Description    |
| ----------------- | -------------- |
| `--call <callId>` | source call id |
| `--note <note>`   |                |

### `ringee callbacks cancel <callbackId>`

Cancel a callback and its reminders

Operation: `callbacks.cancel` (CB-3, MCP `cancel_callback`).

### `ringee callbacks reschedule <callbackId> <scheduledAt>`

Move a callback to a future time (ISO-8601 with offset)

Operation: `callbacks.reschedule` (CB-4, MCP `reschedule_callback`).

### `ringee callbacks complete <callbackId>`

Mark a callback as completed

Operation: `callbacks.complete` (CB-5, MCP `complete_callback`).

## calls

Browse call history

### `ringee calls get <callId>`

Show one call with its recording, transcript and outcomes

Operation: `calls.get` (CL-2, MCP `get_call`).

### `ringee calls list`

List calls with full detail — outcome, transcription and recording URL

Operation: `calls.list` (CL-1, MCP `list_calls`).

| Flag                            | Description                                                                                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--contact <contactId>`         | filter to one contact's calls                                                                                                                                                        |
| `--agent <id\|any\|none>`       | filter by AI voice agent                                                                                                                                                             |
| `--campaign <campaignId\|none>` | only this campaign's calls, or 'none' for calls outside any campaign                                                                                                                 |
| `--outcome <outcomes...>`       | filter by outcome (one or more of: meeting_booked, sale, interested, follow_up, callback_scheduled, not_interested, no_answer, no_conversation, voicemail, wrong_number, gatekeeper) |
| `--status <statuses...>`        | filter by status (e.g. completed)                                                                                                                                                    |
| `--from <iso>`                  | only calls created at or after this ISO datetime                                                                                                                                     |
| `--to <iso>`                    | only calls created at or before this ISO datetime                                                                                                                                    |
| `--full`                        | print the full transcription instead of a preview                                                                                                                                    |
| `-p, --page <n>`                | page number                                                                                                                                                                          |
| `-l, --limit <n>`               | page size (max 50)                                                                                                                                                                   |

## campaigns

Manage outbound campaigns — leads, status and analytics (organization workspaces)

### `ringee campaigns list`

List campaigns with status and lead count

Operation: `campaigns.list` (CP-1, MCP `list_campaigns`).

| Flag                  | Description                                         |
| --------------------- | --------------------------------------------------- |
| `-s, --search <text>` | filter by name/description                          |
| `--status <status>`   | filter by status (draft, active, paused, completed) |
| `-p, --page <n>`      | page number                                         |
| `-l, --limit <n>`     | page size (max 50)                                  |

### `ringee campaigns get <campaignId>`

Show one campaign's full configuration

Operation: `campaigns.get` (CP-2, MCP `get_campaign`).

### `ringee campaigns status <campaignId> <status>`

Change a campaign's status (draft, active, paused, completed). Org admins only

Operation: `campaigns.status` (CP-3, MCP `update_campaign_status`).

### `ringee campaigns leads <campaignId>`

List the leads queued in a campaign

Operation: `campaigns.leads.list` (CP-4, MCP `list_campaign_leads`).

| Flag                | Description                                                                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `--status <status>` | filter by lead status (pending, queued, locked, dialing, in_call, wrap_up, dispositioned, scheduled, completed, exhausted, dnc, called, dead) |
| `-p, --page <n>`    | page number                                                                                                                                   |
| `-l, --limit <n>`   | page size (max 50)                                                                                                                            |

### `ringee campaigns add-lead <campaignId>`

Add one lead to a campaign (reuses an existing contact with the same phone)

Operation: `campaigns.leads.add` (CP-5, MCP `add_campaign_leads`).

| Flag                  | Description                          |
| --------------------- | ------------------------------------ |
| `--phone <e164>`      | phone number in E.164 (+14155552671) |
| `--name <name>`       | lead name                            |
| `--email <email>`     |                                      |
| `--company <company>` |                                      |
| `--title <jobTitle>`  |                                      |
| `--state <state>`     |                                      |
| `--website <website>` |                                      |

### `ringee campaigns import-leads <campaignId> <file>`

Bulk-add leads from a JSON file: an array of {name, phone, email?, company?, jobTitle?, state?, website?}

Operation: `campaigns.leads.add` (CP-5, MCP `add_campaign_leads`).

### `ringee campaigns delete-lead <campaignId> <leadId>`

[destructive] Remove a lead from a campaign (contact is preserved)

Operation: `campaigns.leads.delete` (CP-6, MCP `delete_campaign_lead`).

Needs explicit confirmation (`--yes`).

| Flag        | Description                     |
| ----------- | ------------------------------- |
| `-y, --yes` | acknowledge this is destructive |

### `ringee campaigns analytics <campaignId>`

Campaign performance: attempts, connects, conversions, rates

Operation: `campaigns.analytics` (CP-7, MCP `get_campaign_analytics`).

| Flag           | Description                              |
| -------------- | ---------------------------------------- |
| `--from <iso>` | window start (ISO-8601 with offset)      |
| `--to <iso>`   | window end (ISO-8601 with offset)        |
| `--no-agents`  | skip the per-agent breakdown             |
| `--hourly`     | include the hourly call-volume histogram |

## config

Connection config and diagnostics

### `ringee config show`

Show the resolved Ringee connection (token masked)

### `ringee config check`

Connect to the MCP and list the tools it exposes

## contacts

Search, view and manage contacts

### `ringee contacts search <query...>`

Search contacts by name, phone, email or company

Operation: `contacts.search` (CT-1, MCP `search_contacts`).

| Flag              | Description        |
| ----------------- | ------------------ |
| `-p, --page <n>`  | page number        |
| `-l, --limit <n>` | page size (max 50) |

### `ringee contacts get <contactId>`

Fetch full details for a contact

Operation: `contacts.getActivity` (CT-12, MCP `get_contact`).

### `ringee contacts by-outcome <outcomes...>`

Find contacts by call outcome (e.g. sale interested) to learn the ICP

Operation: `contacts.byOutcome` (CT-7, MCP `find_contacts_by_outcome`).

| Flag                    | Description                                       |
| ----------------------- | ------------------------------------------------- |
| `-m, --match <mode>`    | 'any' (default) or 'last' (most recent call only) |
| `--include-unreachable` | include doNotCall/unsubscribed contacts           |
| `-p, --page <n>`        | page number                                       |
| `-l, --limit <n>`       | page size (max 50)                                |

### `ringee contacts create`

Create a contact (phone required, E.164)

Operation: `contacts.create` (CT-3, MCP `create_contact`).

| Flag                       | Description                          |
| -------------------------- | ------------------------------------ |
| `--phone <e164>`           | phone number in E.164 (+14155552671) |
| `--name <name>`            | display name                         |
| `--first <firstName>`      | first name                           |
| `--last <lastName>`        | last name                            |
| `--email <email>`          | email                                |
| `--title <jobTitle>`       | job title                            |
| `--company <organization>` | company name                         |
| `--note <note>`            | initial note                         |

### `ringee contacts upsert`

Create or update a contact by phone number

Operation: `contacts.upsert` (CT-4, MCP `upsert_contact`).

| Flag                       | Description                                                               |
| -------------------------- | ------------------------------------------------------------------------- |
| `--phone <e164>`           | phone number in E.164 (+14155552671)                                      |
| `--name <name>`            | display name                                                              |
| `--first <firstName>`      | first name                                                                |
| `--last <lastName>`        | last name                                                                 |
| `--email <email>`          | email                                                                     |
| `--title <jobTitle>`       | job title                                                                 |
| `--company <organization>` | company name                                                              |
| `--note <note>`            | initial note                                                              |
| `--state <region>`         | state or region                                                           |
| `--website <url>`          | company website                                                           |
| `--revenue <range>`        | company revenue or range                                                  |
| `--company-size <range>`   | company size or range                                                     |
| `--source <source>`        | contact source                                                            |
| `--tags <ids>`             | replace with comma-separated workspace tag IDs (empty string clears tags) |

### `ringee contacts note <contactId>`

Append a note to a contact

Operation: `contacts.addNote` (CT-8, MCP `add_contact_note`).

| Flag               | Description |
| ------------------ | ----------- |
| `--content <text>` | note text   |

### `ringee contacts update <contactId>`

Update fields on a contact

Operation: `contacts.update` (CT-5, MCP `update_contact`).

| Flag                       | Description       |
| -------------------------- | ----------------- |
| `--phone <e164>`           | new phone (E.164) |
| `--name <name>`            |                   |
| `--first <firstName>`      |                   |
| `--last <lastName>`        |                   |
| `--email <email>`          |                   |
| `--title <jobTitle>`       |                   |
| `--company <organization>` |                   |

### `ringee contacts delete <contactId>`

[destructive] Soft-delete a contact (double-confirmation required)

Operation: `contacts.delete` (CT-6, MCP `delete_contact`).

Needs explicit confirmation and a value read back (`--yes` and the flag it names).

| Flag                     | Description                                   |
| ------------------------ | --------------------------------------------- |
| `--confirm-phone <e164>` | must EXACTLY match the contact's stored phone |
| `-y, --yes`              | acknowledge this is destructive               |

## dispositions

Your workspace's dispositions

### `ringee dispositions list`

List the workspace's dispositions and the canonical outcome each maps to

Operation: `dispositions.list` (CL-5, MCP `list_dispositions`).

## dnc

Manage the do-not-call suppression list

### `ringee dnc list`

List suppressed numbers, newest first

Operation: `dnc.list` (DN-1, MCP `list_dnc`).

| Flag                      | Description                     |
| ------------------------- | ------------------------------- |
| `-s, --search <fragment>` | filter by phone-number fragment |
| `-p, --page <n>`          | page number                     |
| `-l, --limit <n>`         | page size (max 50)              |

### `ringee dnc check <phoneNumber>`

Check if this E.164 number is on the workspace's DNC list

Operation: `dnc.check` (DN-2, MCP `check_dnc`).

### `ringee dnc add <phoneNumbers...>`

Suppress one or more numbers (E.164). Blocks all future dials

Operation: `dnc.add` (DN-3, MCP `add_to_dnc`).

| Flag                | Description              |
| ------------------- | ------------------------ |
| `--reason <reason>` | why they were suppressed |

### `ringee dnc remove <phoneNumber>`

[destructive] Release a number so it can be dialed again

Operation: `dnc.remove` (DN-4, MCP `remove_from_dnc`).

Needs explicit confirmation (`--yes`).

| Flag        | Description                                      |
| ----------- | ------------------------------------------------ |
| `-y, --yes` | acknowledge this undoes a compliance suppression |

## flow

Show the outbound sales flow

### `ringee flow [id]`

Show the outbound sales flow

## leads

Prospect leads (Apollo/Prospeo) and convert them to contacts

### `ringee leads search`

Search for leads — returns a jobId. Candidates are NOT contacts yet.

Operation: `leads.search` (LD-1, MCP `search_leads`).

| Flag                | Description                              |
| ------------------- | ---------------------------------------- |
| `--provider <name>` | apollo \| prospeo                        |
| `--keywords <text>` |                                          |
| `--title <t>`       | job title (repeatable / comma-separated) |
| `--seniority <s>`   | seniority (repeatable)                   |
| `--department <d>`  | department (repeatable)                  |
| `--industry <i>`    | industry (repeatable)                    |
| `--country <c>`     | person country (repeatable)              |
| `--city <c>`        | person city (repeatable)                 |
| `--company <name>`  | company name (repeatable)                |
| `--domain <d>`      | company domain (repeatable)              |
| `--has-email`       | only leads with an email                 |
| `--has-phone`       | only leads with a phone                  |
| `--page <n>`        | page                                     |
| `--per-page <n>`    | results per page (max 25)                |

### `ringee leads reveal <jobId> <externalId>`

[sensitive] Unlock email/phone for one candidate (spends credits)

Operation: `leads.reveal` (LD-2, MCP `reveal_lead`).

A person confirms first: the command refuses to run without `--yes`, which an assistant passes only after the person agrees.

| Flag        | Description                                |
| ----------- | ------------------------------------------ |
| `--phone`   | also reveal a mobile phone (extra credits) |
| `-y, --yes` | confirm the credit spend                   |

### `ringee leads import <jobId> <externalIds...>`

Bulk-import selected candidates as contacts (phone dedup)

Operation: `leads.import` (LD-3, MCP `import_leads_as_contacts`).

A person confirms first: an assistant asks before running it, since the command itself does not ask.

## lists

Browse contact lists

### `ringee lists list`

List accessible contact lists

Operation: `lists.read` (LS-1, MCP `list_contact_lists`).

| Flag              | Description        |
| ----------------- | ------------------ |
| `--search <text>` |                    |
| `--page <n>`      | page number        |
| `--limit <n>`     | page size (max 50) |

### `ringee lists get <listId>`

Show one contact list

Operation: `lists.read` (LS-1, MCP `list_contact_lists`).

### `ringee lists contacts <listId>`

List contacts in a contact list

Operation: `lists.read` (LS-1, MCP `list_contact_lists`).

| Flag              | Description        |
| ----------------- | ------------------ |
| `--search <text>` |                    |
| `--page <n>`      | page number        |
| `--limit <n>`     | page size (max 50) |

## login

Authorize this terminal in your browser and save an API key

### `ringee login`

Authorize this terminal in your browser and save an API key

| Flag                  | Description                                                               |
| --------------------- | ------------------------------------------------------------------------- |
| `--with-token`        | read an API key from stdin instead of using the browser (CI, scripts)     |
| `--no-browser`        | print the login URL instead of opening it                                 |
| `--backend-url <url>` | Ringee API origin (default: $RINGEE_BACKEND_URL or https://api.ringee.io) |

## logout

Revoke this terminal's API key and delete the saved login

### `ringee logout`

Revoke this terminal's API key and delete the saved login

## meetings

Manage Ringee calendar meetings

### `ringee meetings list`

List meetings visible in the current workspace

Operation: `meetings.list` (MT-2, MCP `list_meetings`).

| Flag                      | Description                         |
| ------------------------- | ----------------------------------- |
| `--status <status>`       |                                     |
| `--calendar <calendarId>` |                                     |
| `--from <iso>`            | window start (ISO-8601 with offset) |
| `--to <iso>`              | window end (ISO-8601 with offset)   |
| `--search <text>`         |                                     |
| `--page <n>`              | page number                         |
| `--limit <n>`             | page size (max 50)                  |

### `ringee meetings get <meetingId>`

Show details of one meeting

Operation: `meetings.list` (MT-2, MCP `list_meetings`).

### `ringee meetings update <meetingId>`

Update a meeting

Operation: `meetings.update` (MT-3, MCP `update_meeting`).

| Flag                    | Description                      |
| ----------------------- | -------------------------------- |
| `--at <iso>`            | new start (ISO-8601 with offset) |
| `--title <title>`       |                                  |
| `--duration <minutes>`  | duration in minutes              |
| `--location <location>` |                                  |
| `--notes <notes>`       |                                  |

### `ringee meetings cancel <meetingId>`

Cancel a meeting and withdraw its calendar event

Operation: `meetings.update` (MT-3, MCP `update_meeting`).

| Flag        | Description          |
| ----------- | -------------------- |
| `-y, --yes` | confirm cancellation |

### `ringee meetings schedule <contactId> <scheduledAt>`

Book a meeting (scheduledAt = ISO-8601 with offset)

Operation: `meetings.schedule` (MT-1, MCP `schedule_meeting`).

| Flag                      | Description                                                           |
| ------------------------- | --------------------------------------------------------------------- |
| `--title <title>`         |                                                                       |
| `--duration <minutes>`    | default 30                                                            |
| `--location <location>`   | address or video URL                                                  |
| `--email <attendeeEmail>` | external attendee (sends invite if calendar connected)                |
| `--call <callId>`         | source call id (sets outcome to meeting_booked)                       |
| `--calendar <calendarId>` | Ringee calendar to book on (default: the workspace's global calendar) |
| `--notes <notes>`         |                                                                       |

## outcomes

Log call outcomes

### `ringee outcomes log <callId> [outcome]`

Record a call outcome — one of meeting_booked, sale, interested, follow_up, callback_scheduled, not_interested, no_answer, no_conversation, voicemail, wrong_number, gatekeeper — or one of the workspace's dispositions with --disposition (see `ringee dispositions list`)

Operation: `outcomes.log` (CL-4, MCP `log_call_outcome`).

| Flag                            | Description                                                |
| ------------------------------- | ---------------------------------------------------------- |
| `--disposition <dispositionId>` | a workspace disposition; its canonical outcome is recorded |
| `--note <note>`                 | free-text follow-up note                                   |

## pipelines

Read AI pipeline analyses (organization admins)

### `ringee pipelines list`

List the AI pipelines and their state in this workspace

Operation: `pipelines.list` (AP-1, MCP `list_ai_pipelines`).

### `ringee pipelines results <pipeline>`

Read one pipeline's analysis for one context (follow_up_recommendations, script_optimization, objection_intelligence)

Operation: `pipelines.results` (AP-2, MCP `get_ai_pipeline_results`).

| Flag                      | Description                                                          |
| ------------------------- | -------------------------------------------------------------------- |
| `--campaign <campaignId>` | analyse the context of this campaign (implies contextType=campaign)  |
| `--org`                   | the organization's calls OUTSIDE any campaign (default in an org)    |
| `--personal`              | your personal calls (freelancer workspaces)                          |
| `--status <status>`       | filter the actions: pending (default), completed, dismissed, snoozed |

## prompt

Print the shared agent system prompt

### `ringee prompt`

Print the shared agent system prompt

## sessions

Call sessions — magic-link dialing queues

### `ringee sessions list`

List visible call sessions

Operation: `sessions.list` (SS-5, MCP `list_call_sessions`).

| Flag                | Description        |
| ------------------- | ------------------ |
| `--status <status>` |                    |
| `--page <n>`        | page number        |
| `--limit <n>`       | page size (max 50) |

### `ringee sessions create`

[sensitive] Create a session and magic link

Operation: `sessions.create` (SS-1, MCP `create_call_session`).

A person confirms first: the command refuses to run without `--yes`, which an assistant passes only after the person agrees.

| Flag                      | Description                            |
| ------------------------- | -------------------------------------- |
| `--contact <contactId>`   | contact in the queue (repeatable)      |
| `--phone <e164>`          | raw phone in the queue (repeatable)    |
| `--title <title>`         | session title                          |
| `--campaign <campaignId>` | attribute to a campaign                |
| `--expires <minutes>`     | link validity in minutes (default 60)  |
| `--max-calls <n>`         | auto-complete after N calls            |
| `-y, --yes`               | confirm minting a shareable magic link |

### `ringee sessions get <callSessionId>`

Show session status and progress

Operation: `sessions.get` (SS-2, MCP `get_call_session`).

### `ringee sessions update <callSessionId>`

[sensitive] Update title, campaign or expiry

Operation: `sessions.update` (SS-3, MCP `update_call_session`).

A person confirms first: an assistant asks before running it, since the command itself does not ask.

| Flag                      | Description                         |
| ------------------------- | ----------------------------------- |
| `--title <title>`         |                                     |
| `--campaign <campaignId>` | set campaign (use 'null' to detach) |
| `--expires <minutes>`     | extend validity                     |

### `ringee sessions revoke <callSessionId>`

[destructive] Revoke the magic link (history preserved)

Operation: `sessions.revoke` (SS-4, MCP `delete_call_session`).

A person confirms first: the command refuses to run without `--yes`, which an assistant passes only after the person agrees.

| Flag        | Description                                    |
| ----------- | ---------------------------------------------- |
| `-y, --yes` | confirm the link will stop working immediately |

## tags

Browse workspace tags

### `ringee tags list`

List tags and their ids

Operation: `tags.list` (CT-9, MCP `list_tags`).

## tools

List the agent capability catalog

### `ringee tools`

List the agent capability catalog

## voice-agents

Run Ringee's AI voice agents

### `ringee voice-agents create-qualification`

Create a Lead Qualification agent without placing a call

Operation: `voiceAgents.createQualification` (VA-8, MCP `create_lead_qualification_agent`).

| Flag                    | Description                                           |
| ----------------------- | ----------------------------------------------------- |
| `--name <name>`         | agent name                                            |
| `--template <template>` | bant, basic, b2b, real_estate, agency, saas or custom |
| `--config <file>`       | qualification configuration JSON                      |

### `ringee voice-agents update-qualification <agentId>`

Replace an agent's qualification settings

Operation: `voiceAgents.updateQualification` (VA-9, MCP `update_lead_qualification_agent`).

| Flag              | Description                      |
| ----------------- | -------------------------------- |
| `--config <file>` | qualification configuration JSON |

### `ringee voice-agents qualifications`

List qualification results and contacts

Operation: `voiceAgents.qualifications` (VA-11, MCP `list_lead_qualifications`).

| Flag                    | Description |
| ----------------------- | ----------- |
| `--agent <id>`          |             |
| `--classification <id>` |             |
| `--status <status>`     |             |
| `--min-score <score>`   |             |
| `--max-score <score>`   |             |

### `ringee voice-agents list`

List the workspace's AI voice agents

Operation: `voiceAgents.list` (VA-1, MCP `list_ai_voice_agents`); `voiceAgents.callerNumbers` (VA-3).

| Flag            | Description                   |
| --------------- | ----------------------------- |
| `--type <type>` | filter by AI voice agent type |
| `--page <n>`    | page number                   |
| `--limit <n>`   | page size (max 100)           |

### `ringee voice-agents get <agentId>`

Show an AI voice agent's configuration summary and variables

Operation: `voiceAgents.get` (VA-2, MCP `get_ai_voice_agent`).

### `ringee voice-agents calls <agentId>`

List visible calls for an AI voice agent

Operation: `voiceAgents.calls` (VA-7, MCP `list_ai_voice_agent_calls`).

| Flag          | Description         |
| ------------- | ------------------- |
| `--page <n>`  | page number         |
| `--limit <n>` | page size (max 100) |

### `ringee voice-agents templates`

List lead qualification templates

Operation: `voiceAgents.qualificationTemplates` (VA-10, MCP `list_qualification_templates`).

### `ringee voice-agents call <agentId>`

[sensitive] Have an agent call someone (real, billed call)

Operation: `voiceAgents.call` (VA-4, MCP `start_ai_voice_agent_call`).

A person confirms first: the command refuses to run without `--yes`, which an assistant passes only after the person agrees.

| Flag                      | Description                                   |
| ------------------------- | --------------------------------------------- |
| `--to <phone>`            | destination in E.164, e.g. +13055550123       |
| `--from <numberId>`       | id of the Ringee number to call from          |
| `--var <name=value>`      | a dynamic variable for the agent (repeatable) |
| `--external-id <id>`      | your own id, echoed back on the result        |
| `--idempotency-key <key>` | reuse the same key when retrying this call    |
| `-y, --yes`               | confirm placing the real, billed call         |

### `ringee voice-agents cancel-call <callId>`

Cancel an agent call while it is still queued

Operation: `voiceAgents.cancelCall` (VA-6, MCP `cancel_ai_voice_agent_call`).

Needs explicit confirmation (`--yes`).

| Flag        | Description                        |
| ----------- | ---------------------------------- |
| `-y, --yes` | confirm cancelling the queued call |

### `ringee voice-agents call-result <callId>`

Read the outcome of an agent call once it has ended

Operation: `voiceAgents.callResult` (VA-5, MCP `get_ai_voice_agent_call`).

## whoami

Show the account, workspace and credential this terminal uses

### `ringee whoami`

Show the account, workspace and credential this terminal uses

Operation: `workspaces.whoami` (WS-3, MCP `who_am_i`).

## workspace

List or switch the workspace (Personal or an organization)

### `ringee workspace list`

List your workspaces; the active one is marked

Operation: `workspaces.list` (WS-1, MCP `list_workspaces`).

### `ringee workspace use <workspace>`

Switch to 'personal', an organization id or its exact name

Operation: `workspaces.switch` (WS-2, MCP `switch_workspace`).
