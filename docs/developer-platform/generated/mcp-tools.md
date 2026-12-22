# MCP tools

Generated from `packages/agent/src/operations` by `pnpm docs:generate`; do not edit by hand.
The server registers exactly these definitions (DP-203); what clients receive
is recorded in `apps/backend/test/contracts/mcp-tools.baseline.json`.

| Tool                                                                  | Operation                                  | Kind        | Confirmation                                         | Spends                                    |
| --------------------------------------------------------------------- | ------------------------------------------ | ----------- | ---------------------------------------------------- | ----------------------------------------- |
| [`list_workspaces`](#list_workspaces)                                 | workspaces.list (WS-1)                     | read        | none                                                 | none                                      |
| [`switch_workspace`](#switch_workspace)                               | workspaces.switch (WS-2)                   | write       | none                                                 | none                                      |
| [`search_contacts`](#search_contacts)                                 | contacts.search (CT-1)                     | read        | none                                                 | none                                      |
| [`get_contact`](#get_contact)                                         | contacts.getActivity (CT-12)               | read        | none                                                 | none                                      |
| [`find_contacts_by_outcome`](#find_contacts_by_outcome)               | contacts.byOutcome (CT-7)                  | read        | none                                                 | none                                      |
| [`create_contact`](#create_contact)                                   | contacts.create (CT-3)                     | write       | none                                                 | none                                      |
| [`update_contact`](#update_contact)                                   | contacts.update (CT-5)                     | write       | none                                                 | none                                      |
| [`delete_contact`](#delete_contact)                                   | contacts.delete (CT-6)                     | destructive | `confirm: true` plus a value read back to the person | none                                      |
| [`list_calls`](#list_calls)                                           | calls.list (CL-1)                          | read        | none                                                 | none                                      |
| [`list_dispositions`](#list_dispositions)                             | dispositions.list (CL-5)                   | read        | none                                                 | none                                      |
| [`log_call_outcome`](#log_call_outcome)                               | outcomes.log (CL-4)                        | write       | none                                                 | none                                      |
| [`create_callback`](#create_callback)                                 | callbacks.create (CB-2)                    | write       | none                                                 | none                                      |
| [`schedule_meeting`](#schedule_meeting)                               | meetings.schedule (MT-1)                   | write       | none                                                 | none                                      |
| [`create_call_session`](#create_call_session)                         | sessions.create (SS-1)                     | sensitive   | a person confirms first                              | none                                      |
| [`get_call_session`](#get_call_session)                               | sessions.get (SS-2)                        | read        | none                                                 | none                                      |
| [`update_call_session`](#update_call_session)                         | sessions.update (SS-3)                     | sensitive   | a person confirms first                              | none                                      |
| [`delete_call_session`](#delete_call_session)                         | sessions.revoke (SS-4)                     | destructive | a person confirms first                              | none                                      |
| [`search_leads`](#search_leads)                                       | leads.search (LD-1)                        | read        | none                                                 | may use the customer's provider allowance |
| [`reveal_lead`](#reveal_lead)                                         | leads.reveal (LD-2)                        | sensitive   | a person confirms first                              | the customer's enrichment credits         |
| [`import_leads_as_contacts`](#import_leads_as_contacts)               | leads.import (LD-3)                        | write       | a person confirms first                              | none                                      |
| [`list_campaigns`](#list_campaigns)                                   | campaigns.list (CP-1)                      | read        | none                                                 | none                                      |
| [`get_campaign`](#get_campaign)                                       | campaigns.get (CP-2)                       | read        | none                                                 | none                                      |
| [`update_campaign_status`](#update_campaign_status)                   | campaigns.status (CP-3)                    | write       | none                                                 | none                                      |
| [`list_campaign_leads`](#list_campaign_leads)                         | campaigns.leads.list (CP-4)                | read        | none                                                 | none                                      |
| [`add_campaign_leads`](#add_campaign_leads)                           | campaigns.leads.add (CP-5)                 | write       | none                                                 | none                                      |
| [`delete_campaign_lead`](#delete_campaign_lead)                       | campaigns.leads.delete (CP-6)              | destructive | `confirm: true`                                      | none                                      |
| [`get_campaign_analytics`](#get_campaign_analytics)                   | campaigns.analytics (CP-7)                 | read        | none                                                 | none                                      |
| [`get_call_analytics`](#get_call_analytics)                           | analytics.calls (AN-1)                     | read        | none                                                 | none                                      |
| [`get_day_activity`](#get_day_activity)                               | analytics.day (AN-2)                       | read        | none                                                 | none                                      |
| [`list_callbacks`](#list_callbacks)                                   | callbacks.list (CB-1)                      | read        | none                                                 | none                                      |
| [`list_dnc`](#list_dnc)                                               | dnc.list (DN-1)                            | read        | none                                                 | none                                      |
| [`add_to_dnc`](#add_to_dnc)                                           | dnc.add (DN-3)                             | write       | none                                                 | none                                      |
| [`remove_from_dnc`](#remove_from_dnc)                                 | dnc.remove (DN-4)                          | destructive | `confirm: true`                                      | none                                      |
| [`list_ai_pipelines`](#list_ai_pipelines)                             | pipelines.list (AP-1)                      | read        | none                                                 | none                                      |
| [`get_ai_pipeline_results`](#get_ai_pipeline_results)                 | pipelines.results (AP-2)                   | read        | none                                                 | none                                      |
| [`create_lead_qualification_agent`](#create_lead_qualification_agent) | voiceAgents.createQualification (VA-8)     | write       | none                                                 | none                                      |
| [`update_lead_qualification_agent`](#update_lead_qualification_agent) | voiceAgents.updateQualification (VA-9)     | write       | none                                                 | none                                      |
| [`list_lead_qualifications`](#list_lead_qualifications)               | voiceAgents.qualifications (VA-11)         | read        | none                                                 | none                                      |
| [`list_ai_voice_agents`](#list_ai_voice_agents)                       | voiceAgents.list (VA-1)                    | read        | none                                                 | none                                      |
| [`start_ai_voice_agent_call`](#start_ai_voice_agent_call)             | voiceAgents.call (VA-4)                    | sensitive   | a person confirms first                              | Ringee credits                            |
| [`cancel_ai_voice_agent_call`](#cancel_ai_voice_agent_call)           | voiceAgents.cancelCall (VA-6)              | destructive | `confirm: true`                                      | none                                      |
| [`get_ai_voice_agent_call`](#get_ai_voice_agent_call)                 | voiceAgents.callResult (VA-5)              | read        | none                                                 | none                                      |
| [`upsert_contact`](#upsert_contact)                                   | contacts.upsert (CT-4)                     | write       | none                                                 | none                                      |
| [`add_contact_note`](#add_contact_note)                               | contacts.addNote (CT-8)                    | write       | none                                                 | none                                      |
| [`who_am_i`](#who_am_i)                                               | workspaces.whoami (WS-3)                   | read        | none                                                 | none                                      |
| [`list_tags`](#list_tags)                                             | tags.list (CT-9)                           | read        | none                                                 | none                                      |
| [`list_contact_lists`](#list_contact_lists)                           | lists.read (LS-1)                          | read        | none                                                 | none                                      |
| [`get_call`](#get_call)                                               | calls.get (CL-2)                           | read        | none                                                 | none                                      |
| [`cancel_callback`](#cancel_callback)                                 | callbacks.cancel (CB-3)                    | write       | none                                                 | none                                      |
| [`reschedule_callback`](#reschedule_callback)                         | callbacks.reschedule (CB-4)                | write       | none                                                 | none                                      |
| [`complete_callback`](#complete_callback)                             | callbacks.complete (CB-5)                  | write       | none                                                 | none                                      |
| [`list_meetings`](#list_meetings)                                     | meetings.list (MT-2)                       | read        | none                                                 | none                                      |
| [`update_meeting`](#update_meeting)                                   | meetings.update (MT-3)                     | write       | none                                                 | none                                      |
| [`list_call_sessions`](#list_call_sessions)                           | sessions.list (SS-5)                       | read        | none                                                 | none                                      |
| [`check_dnc`](#check_dnc)                                             | dnc.check (DN-2)                           | read        | none                                                 | none                                      |
| [`get_ai_voice_agent`](#get_ai_voice_agent)                           | voiceAgents.get (VA-2)                     | read        | none                                                 | none                                      |
| [`list_ai_voice_agent_calls`](#list_ai_voice_agent_calls)             | voiceAgents.calls (VA-7)                   | read        | none                                                 | none                                      |
| [`list_qualification_templates`](#list_qualification_templates)       | voiceAgents.qualificationTemplates (VA-10) | read        | none                                                 | none                                      |
| [`search_calls`](#search_calls)                                       | calls.list (CL-1)                          | read        | none                                                 | none                                      |
| [`query_call_analytics`](#query_call_analytics)                       | analytics.calls (AN-1)                     | read        | none                                                 | none                                      |
| [`search_ai_voice_agents`](#search_ai_voice_agents)                   | voiceAgents.list (VA-1)                    | read        | none                                                 | none                                      |
| [`get_contact_list`](#get_contact_list)                               | lists.read (LS-1)                          | read        | none                                                 | none                                      |
| [`list_contact_list_entries`](#list_contact_list_entries)             | lists.read (LS-1)                          | read        | none                                                 | none                                      |
| [`get_meeting`](#get_meeting)                                         | meetings.list (MT-2)                       | read        | none                                                 | none                                      |
| [`cancel_meeting`](#cancel_meeting)                                   | meetings.update (MT-3)                     | destructive | `confirm: true`                                      | none                                      |

## list_workspaces

**List workspaces** — operation `workspaces.list`, matrix row WS-1.

List the workspaces this user can operate in — their Personal account plus every organization they belong to — and which one is currently active. Use switch_workspace to change it. Contacts, calls, sessions and leads are all scoped to the active workspace.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

No parameters.

## switch_workspace

**Switch workspace** — operation `workspaces.switch`, matrix row WS-2.

Switch the active workspace. Pass workspaceId 'personal' for the user's own account, or an organization id from list_workspaces (an exact organization name also works). The change applies to every subsequent action — there is no need to re-authenticate. Returns the updated workspace list with the new active one flagged.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld false.

| Parameter     | Type   | Required | Constraints                  | Description                                                                                                                                                                                             |
| ------------- | ------ | -------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspaceId` | string | yes      | min length 1; max length 100 | Which workspace to operate in. Pass the literal 'personal' for your own account, or an organization id from list_workspaces (an exact organization name also works). Applies to all subsequent actions. |

## search_contacts

**Search contacts** — operation `contacts.search`, matrix row CT-1.

Search the user's (or organization's) Ringee contact directory by name, phone, email, company, job title, state, website, revenue, or company size. Pass query "\*" to list ALL contacts (paginated). Returns a paginated list of matching contacts with their id, name, phone, email and lastCallAt. Use this to resolve a contactId before editing a contact, creating a callback, or scheduling a meeting.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type    | Required | Constraints                  | Description                                                                                                                                          |
| --------- | ------- | -------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `query`   | string  | yes      | min length 1; max length 200 | Free-text search across contact name, phone number, email, and company. Use to find existing contacts before placing a call or scheduling a meeting. |
| `page`    | integer | no       | min 1; max 9007199254740991  | 1-based page number. Defaults to 1.                                                                                                                  |
| `limit`   | integer | no       | min 1; max 50                | Page size. Defaults to 10, max 50.                                                                                                                   |

## get_contact

**Get contact** — operation `contacts.getActivity`, matrix row CT-12.

Fetch the full record for a single contact, including recent calls, notes, meetings and tags. Call this when the user asks for details or when you need history before placing a follow-up call.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter   | Type          | Required | Constraints | Description                                                                   |
| ----------- | ------------- | -------- | ----------- | ----------------------------------------------------------------------------- |
| `contactId` | string (uuid) | yes      |             | UUID of the contact. Use search_contacts first if you only have a phone/name. |

## find_contacts_by_outcome

**Find contacts by outcome** — operation `contacts.byOutcome`, matrix row CT-7.

Find the contacts whose calls reached a given set of outcomes — e.g. who converted (sale), showed interest, or booked a meeting. Use this to learn the real ICP from who already bought or engaged. match='any' (default) matches a contact with ANY call in those outcomes; match='last' considers only the most recent call. Contacts flagged doNotCall/unsubscribed are excluded unless includeUnreachable=true. Read-only, spends no credits. Returns ICP-relevant fields (company, jobTitle, seniority, department, country, score, lifecycleStage) plus lastOutcome and lastCallAt.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter            | Type                                                                                                                                                                            | Required | Constraints                 | Description                                                                                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `outcomes`           | array of "meeting_booked", "sale", "interested", "follow_up", "callback_scheduled", "not_interested", "no_answer", "no_conversation", "voicemail", "wrong_number", "gatekeeper" | yes      | min items 1; max items 11   | Call outcomes that mark conversion or engagement, e.g. ["sale","interested","meeting_booked"]. A contact matches when one of its calls reached any of these outcomes. Use this to learn the real ICP from who already bought or engaged. |
| `match`              | "any", "last"                                                                                                                                                                   | no       |                             | "any" (default): the contact had ANY call with one of these outcomes. "last": only the contact's most recent call is considered.                                                                                                         |
| `includeUnreachable` | boolean                                                                                                                                                                         | no       |                             | By default contacts flagged doNotCall or unsubscribed are excluded. Set true to include them.                                                                                                                                            |
| `page`               | integer                                                                                                                                                                         | no       | min 1; max 9007199254740991 | 1-based page number. Defaults to 1.                                                                                                                                                                                                      |
| `limit`              | integer                                                                                                                                                                         | no       | min 1; max 50               | Page size. Defaults to 10, max 50.                                                                                                                                                                                                       |

## create_contact

**Create contact** — operation `contacts.create`, matrix row CT-3.

Create a new contact in the user's (or organization's) Ringee directory. phoneNumber must be unique within the scope — the tool fails fast if a contact with the same number already exists. Returns the new contact id and a compact representation.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: none. Spends: none.
- Hints: readOnly false, destructive false, idempotent false, openWorld false.

| Parameter      | Type                   | Required | Constraints                                                                                                                       | Description                                                                                                |
| -------------- | ---------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `phoneNumber`  | string                 | yes      | min length 3; max length 20; pattern `^\\+[1-9]\\d{1,14}$`                                                                        | Destination phone number in E.164 format (e.g. +14155552671). Must be unique within the user/organization. |
| `name`         | string                 | no       | min length 1; max length 100                                                                                                      | Display name. If omitted, firstName/lastName are used.                                                     |
| `firstName`    | string                 | no       | max length 50                                                                                                                     | Given name.                                                                                                |
| `lastName`     | string                 | no       | max length 50                                                                                                                     | Family name.                                                                                               |
| `email`        | string (email)         | no       | max length 100; pattern `^(?!\\.)(?!.*\\.\\.)([A-Za-z0-9_'+\\-\\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$` | Primary email.                                                                                             |
| `jobTitle`     | string                 | no       | max length 100                                                                                                                    | Role at the company.                                                                                       |
| `state`        | string                 | no       | max length 100                                                                                                                    | State or region.                                                                                           |
| `website`      | string                 | no       | max length 255                                                                                                                    | Company website.                                                                                           |
| `revenue`      | string                 | no       | max length 100                                                                                                                    | Company revenue or range.                                                                                  |
| `companySize`  | string                 | no       | max length 100                                                                                                                    | Company size or range.                                                                                     |
| `organization` | string                 | no       | max length 100                                                                                                                    | Company name (stored as contact.company).                                                                  |
| `source`       | string                 | no       | max length 50                                                                                                                     | Where this contact came from (e.g. 'mcp', 'event', 'referral'). Defaults to 'mcp' when omitted.            |
| `note`         | string                 | no       | max length 2000                                                                                                                   | Optional initial note attached to the contact.                                                             |
| `tagIds`       | array of string (uuid) | no       | max items 20                                                                                                                      | Optional tag UUIDs to attach on creation.                                                                  |

## update_contact

**Update contact** — operation `contacts.update`, matrix row CT-5.

Patch fields on an existing contact. Only provided fields are changed. Verifies the contact belongs to the current user/organization before writing. Pass tagIds to REPLACE the contact's tag set (omit to leave tags untouched).

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld false.

| Parameter      | Type                   | Required | Constraints                                                                                                                       | Description                                                                    |
| -------------- | ---------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `contactId`    | string (uuid)          | yes      |                                                                                                                                   | UUID of the contact to update. Must belong to the current user/organization.   |
| `phoneNumber`  | string                 | no       | min length 3; max length 20; pattern `^\\+[1-9]\\d{1,14}$`                                                                        | New phone number, E.164. Must remain unique within the user/organization.      |
| `name`         | string                 | no       | min length 1; max length 100                                                                                                      |                                                                                |
| `firstName`    | string                 | no       | max length 50                                                                                                                     |                                                                                |
| `lastName`     | string                 | no       | max length 50                                                                                                                     |                                                                                |
| `email`        | string (email)         | no       | max length 100; pattern `^(?!\\.)(?!.*\\.\\.)([A-Za-z0-9_'+\\-\\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$` |                                                                                |
| `jobTitle`     | string                 | no       | max length 100                                                                                                                    |                                                                                |
| `state`        | string                 | no       | max length 100                                                                                                                    |                                                                                |
| `website`      | string                 | no       | max length 255                                                                                                                    |                                                                                |
| `revenue`      | string                 | no       | max length 100                                                                                                                    |                                                                                |
| `companySize`  | string                 | no       | max length 100                                                                                                                    |                                                                                |
| `organization` | string                 | no       | max length 100                                                                                                                    | Company name (stored as contact.company).                                      |
| `source`       | string                 | no       | max length 50                                                                                                                     |                                                                                |
| `tagIds`       | array of string (uuid) | no       | max items 20                                                                                                                      | Replace the contact's tags with this exact set (omit to leave tags unchanged). |

## delete_contact

**Delete contact** — operation `contacts.delete`, matrix row CT-6.

Soft-delete a contact (sets deletedAt). DESTRUCTIVE — requires strict double-confirmation: (1) confirm must be the literal boolean true, and (2) confirmPhoneNumber must exactly match the contact's stored phoneNumber in E.164. Always fetch the contact with get_contact first and read the phoneNumber back to the human user for explicit approval before calling this tool. Never auto-confirm without a clear human ask.

- Workspace: personal or organization; least authority: member.
- Confirmation: `confirm: true` plus a value read back to the person. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive true, idempotent true, openWorld false.

| Parameter            | Type          | Required | Constraints                                                | Description                                                                                                                                                                   |
| -------------------- | ------------- | -------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contactId`          | string (uuid) | yes      |                                                            | UUID of the contact to delete (soft delete — sets deletedAt).                                                                                                                 |
| `confirm`            | true          | yes      |                                                            | Must be the literal boolean true. Forces the model to make deletion explicit; do not pass true unless the human user has unambiguously asked to delete this specific contact. |
| `confirmPhoneNumber` | string        | yes      | min length 3; max length 20; pattern `^\\+[1-9]\\d{1,14}$` | Must EXACTLY match the contact's stored phoneNumber (E.164). Fetch it with get_contact first — this guard prevents deleting the wrong contact.                                |

## list_calls

**List calls** — operation `calls.list`, matrix row CL-1.

List the user's (or organization's) calls with their FULL detail: who was called, direction, status, when it happened, how long it lasted, the logged outcome and note, plus the call transcription and the recording URL when available. Filter by contactId (resolve it with search_contacts first), outcome, status, campaign (campaignId='none' isolates calls made outside any campaign), or a created-at date range. Newest first. Read-only and spends no credits. Cost and low-level telephony fields are intentionally not returned.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter    | Type                                                                                                                                                                            | Required | Constraints                                                                                                                                                                                                                                                                                                                                        | Description                                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contactId`  | string (uuid)                                                                                                                                                                   | no       |                                                                                                                                                                                                                                                                                                                                                    | Filter to a single contact's calls. Resolve the contactId with search_contacts first when the user names a person.                                                        |
| `outcome`    | array of "meeting_booked", "sale", "interested", "follow_up", "callback_scheduled", "not_interested", "no_answer", "no_conversation", "voicemail", "wrong_number", "gatekeeper" | no       | min items 1                                                                                                                                                                                                                                                                                                                                        | Only return calls whose logged outcome is one of these (e.g. ["sale","interested"]).                                                                                      |
| `status`     | array of "pending", "ringing", "answered", "recording", "completed", "failed"                                                                                                   | no       | min items 1                                                                                                                                                                                                                                                                                                                                        | Only return calls in these states (e.g. ["completed"]). Most past calls are "completed".                                                                                  |
| `dateFrom`   | string (date-time)                                                                                                                                                              | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | ISO-8601 datetime (with timezone). Only calls created at or after this.                                                                                                   |
| `dateTo`     | string (date-time)                                                                                                                                                              | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | ISO-8601 datetime (with timezone). Only calls created at or before this.                                                                                                  |
| `campaignId` | string                                                                                                                                                                          | no       |                                                                                                                                                                                                                                                                                                                                                    | Only calls dialed in this campaign (UUID), or the literal 'none' for calls made OUTSIDE any campaign (manual dialer, extension, call sessions, SDK). Omit for every call. |
| `page`       | integer                                                                                                                                                                         | no       | min 1; max 9007199254740991                                                                                                                                                                                                                                                                                                                        | 1-based page number. Defaults to 1.                                                                                                                                       |
| `limit`      | integer                                                                                                                                                                         | no       | min 1; max 50                                                                                                                                                                                                                                                                                                                                      | Page size. Defaults to 10, max 50.                                                                                                                                        |

## list_dispositions

**List dispositions** — operation `dispositions.list`, matrix row CL-5.

List the workspace's dispositions — the outcomes its people pick after a call, such as 'Demo booked' or 'Wrong person' — each with the canonical outcome it maps to. Pass an id to log_call_outcome as dispositionId. isDefault marks the ones the dialer offers by default. Read-only.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

No parameters.

## log_call_outcome

**Log call outcome** — operation `outcomes.log`, matrix row CL-4.

Record the outcome of a past call (e.g. meeting_booked, interested, voicemail). Use after the user describes how a call went. Pass a dispositionId from list_dispositions to record one of the workspace's own dispositions — the outcome is then the one it maps to — or a canonical outcome. The call must belong to the current user/organization.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld false.
- Webhook events: `call.outcome.updated`.

| Parameter       | Type                                                                                                                                                                   | Required | Constraints     | Description                                                                                                                                                                         |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `callId`        | string (uuid)                                                                                                                                                          | yes      |                 | UUID of the call whose outcome should be recorded.                                                                                                                                  |
| `outcome`       | "meeting_booked", "sale", "interested", "follow_up", "callback_scheduled", "not_interested", "no_answer", "no_conversation", "voicemail", "wrong_number", "gatekeeper" | no       |                 | Canonical outcome for the call. Pick the most specific value. Required unless dispositionId is given.                                                                               |
| `dispositionId` | string (uuid)                                                                                                                                                          | no       |                 | A workspace disposition from list_dispositions (e.g. 'Demo booked'). When given, the call's outcome is the disposition's canonical outcome and any outcome sent with it is ignored. |
| `outcomeNote`   | string                                                                                                                                                                 | no       | max length 2000 | Free-text follow-up note. Visible in the call detail view.                                                                                                                          |

## create_callback

**Schedule callback** — operation `callbacks.create`, matrix row CB-2.

Schedule a reminder to call a contact back at a specific future time. Creates a callback task and a reminder. Returns the callback id and scheduled time.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: none. Spends: none.
- Hints: readOnly false, destructive false, idempotent false, openWorld false.
- Webhook events: `callback.created`.

| Parameter     | Type               | Required | Constraints                                                                                                                                                                                                                                                                                                                                        | Description                                                                             |
| ------------- | ------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `contactId`   | string (uuid)      | yes      |                                                                                                                                                                                                                                                                                                                                                    | UUID of the contact who should be called back.                                          |
| `scheduledAt` | string (date-time) | yes      | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | ISO-8601 datetime (with timezone) when the callback should fire. Must be in the future. |
| `callId`      | string (uuid)      | no       |                                                                                                                                                                                                                                                                                                                                                    | Optional UUID of the source call this callback originated from.                         |
| `note`        | string             | no       | max length 500                                                                                                                                                                                                                                                                                                                                     | Optional reminder note for the user — e.g. talking points.                              |

## schedule_meeting

**Schedule meeting** — operation `meetings.schedule`, matrix row MT-1.

Book a meeting with a contact on a Ringee calendar. Omit calendarId to use the workspace's global calendar. When that calendar has a Google/Microsoft account connected, the event is synced and a Meet/Teams link is generated. Provide attendeeEmail to send a calendar invite.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: none. Spends: none.
- Hints: readOnly false, destructive false, idempotent false, openWorld true.
- Webhook events: `meeting.created`.

| Parameter          | Type                  | Required | Constraints                                                                                                                                                                                                                                                                                                                                        | Description                                                                                                                                            |
| ------------------ | --------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `contactId`        | string (uuid)         | yes      |                                                                                                                                                                                                                                                                                                                                                    | UUID of the contact the meeting is with.                                                                                                               |
| `scheduledAt`      | string (date-time)    | yes      | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | ISO-8601 datetime (with timezone) when the meeting starts.                                                                                             |
| `title`            | string                | no       | max length 200                                                                                                                                                                                                                                                                                                                                     | Meeting title shown in calendars and reminders.                                                                                                        |
| `duration`         | integer               | no       | min 5; max 480                                                                                                                                                                                                                                                                                                                                     | Meeting duration in minutes. Defaults to 30.                                                                                                           |
| `location`         | string                | no       | max length 500                                                                                                                                                                                                                                                                                                                                     | Physical address or video-call URL.                                                                                                                    |
| `notes`            | string                | no       | max length 2000                                                                                                                                                                                                                                                                                                                                    | Optional agenda / preparation notes.                                                                                                                   |
| `attendeeEmail`    | string (email)        | no       | pattern `^(?!\\.)(?!.*\\.\\.)([A-Za-z0-9_'+\\-\\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$`                                                                                                                                                                                                                                  | External attendee email. When provided and a calendar is connected, the invite is delivered through the user's Google/Microsoft calendar.              |
| `calendarProvider` | "google", "microsoft" | no       |                                                                                                                                                                                                                                                                                                                                                    | Force a specific calendar integration. Defaults to whichever is connected.                                                                             |
| `calendarId`       | string (uuid)         | no       |                                                                                                                                                                                                                                                                                                                                                    | UUID of the Ringee calendar to book on. Omit to use the workspace's global calendar. The calendar decides the available hours, time zone and capacity. |
| `callId`           | string (uuid)         | no       |                                                                                                                                                                                                                                                                                                                                                    | Optional UUID of the call this meeting was booked from. Sets the call outcome to meeting_booked.                                                       |

## create_call_session

**Create call session** — operation `sessions.create`, matrix row SS-1.

Create a Ringee call session: a queue of contacts/phone numbers to call. Returns a magic-link URL the user (or a collaborator) can open without logging in to dial each contact one by one and record outcomes. Phone numbers must be E.164. Provide contactId when possible to enrich the UI with name/company. Pass campaignId to attribute the session to a campaign. The session belongs to the active workspace.

- Workspace: personal or organization; least authority: member.
- Confirmation: a person confirms first. Repeat: none. Spends: none.
- Hints: readOnly false, destructive false, idempotent false, openWorld false.

| Parameter          | Type            | Required | Constraints                | Description                                                                            |
| ------------------ | --------------- | -------- | -------------------------- | -------------------------------------------------------------------------------------- |
| `title`            | string          | no       | max length 200             | Human-readable title for the session (visible to the magic-link recipient).            |
| `campaignId`       | string (uuid)   | no       |                            | Optional campaign UUID to attribute the session against.                               |
| `contacts`         | array of object | yes      | min items 1; max items 500 | Ordered queue of contacts/numbers to dial.                                             |
| `expiresInMinutes` | integer         | no       | min 1; max 43200           | How long the magic link stays valid. Default 60 minutes.                               |
| `maxCalls`         | integer         | no       | min 1; max 500             | Optional cap on the number of calls placed before the session auto-completes.          |
| `metadata`         | object          | no       |                            | Free-form JSON metadata persisted with the session (not exposed to the magic-link UI). |

## get_call_session

**Get call session** — operation `sessions.get`, matrix row SS-2.

Fetch a call session's safe metadata (status, counts, expiration) — does NOT expose the raw magic-link token. Use this to check progress or whether a session is still valid.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter       | Type          | Required | Constraints | Description                        |
| --------------- | ------------- | -------- | ----------- | ---------------------------------- |
| `callSessionId` | string (uuid) | yes      |             | UUID of the call session to fetch. |

## update_call_session

**Update call session** — operation `sessions.update`, matrix row SS-3.

Update an existing call session. You can change the title, swap the campaign, extend the expiration, update metadata, or replace the contact queue (only if no calls have started yet). Pass campaignId=null to detach the campaign.

- Workspace: personal or organization; least authority: member.
- Confirmation: a person confirms first. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld false.

| Parameter          | Type                  | Required | Constraints                | Description                                                               |
| ------------------ | --------------------- | -------- | -------------------------- | ------------------------------------------------------------------------- |
| `callSessionId`    | string (uuid)         | yes      |                            | UUID of the call session to update.                                       |
| `title`            | string                | no       | max length 200             |                                                                           |
| `campaignId`       | string (uuid) or null | no       |                            | Pass null to detach the session from its current campaign.                |
| `expiresInMinutes` | integer               | no       | min 1; max 43200           |                                                                           |
| `metadata`         | object                | no       |                            |                                                                           |
| `contacts`         | array of object       | no       | min items 1; max items 500 | Replace the queue. Only allowed before the session has started any calls. |

## delete_call_session

**Revoke call session** — operation `sessions.revoke`, matrix row SS-4.

Revoke a call session. Past calls are preserved (no destructive delete) but the session is marked revoked and all active magic-link tokens stop working immediately.

- Workspace: personal or organization; least authority: member.
- Confirmation: a person confirms first. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive true, idempotent true, openWorld false.

| Parameter       | Type          | Required | Constraints | Description                         |
| --------------- | ------------- | -------- | ----------- | ----------------------------------- |
| `callSessionId` | string (uuid) | yes      |             | UUID of the call session to revoke. |

## search_leads

**Search leads** — operation `leads.search`, matrix row LD-1.

Prospect new leads via the user's connected enrichment provider (Apollo or Prospeo). Results are NOT contacts yet — they are candidates. To turn them into Ringee contacts, either call reveal_lead (to also unlock email/phone) or import_leads_as_contacts. Returns a jobId you must pass to those follow-up tools. Provider auto-selected if omitted (Apollo preferred when both are connected).

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: safe. Spends: may use the customer's provider allowance.
- Hints: readOnly true, destructive false, idempotent true, openWorld true.

| Parameter             | Type                | Required | Constraints                 | Description                                                                                                                      |
| --------------------- | ------------------- | -------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `provider`            | "apollo", "prospeo" | no       |                             | Optional enrichment provider to use. Defaults to whichever the user has connected — Apollo is preferred when both are available. |
| `keywords`            | string              | no       | max length 500              | Free-text / boolean keyword search (e.g. 'VP marketing SaaS').                                                                   |
| `jobTitles`           | array of string     | no       | max items 20                | Match any of these job titles (e.g. ['VP Sales', 'Head of Sales']).                                                              |
| `jobTitlesExclude`    | array of string     | no       | max items 20                | Exclude leads matching any of these titles.                                                                                      |
| `seniorities`         | array of string     | no       | max items 20                | Seniority bands (e.g. ['c_suite','vp','director','manager']). Provider-specific.                                                 |
| `departments`         | array of string     | no       | max items 20                | Departments (e.g. ['sales','marketing','engineering']).                                                                          |
| `personCountries`     | array of string     | no       | max items 20                | ISO country codes or names for the person's location.                                                                            |
| `personCities`        | array of string     | no       | max items 20                |                                                                                                                                  |
| `industries`          | array of string     | no       | max items 20                |                                                                                                                                  |
| `companyDomains`      | array of string     | no       | max items 20                | Company domains (e.g. ['stripe.com']).                                                                                           |
| `companyNames`        | array of string     | no       | max items 20                |                                                                                                                                  |
| `employeeCountRanges` | array of string     | no       | max items 10                | Employee-count buckets (e.g. ['1-10','11-50','51-200']).                                                                         |
| `technologies`        | array of string     | no       | max items 20                |                                                                                                                                  |
| `hasEmail`            | boolean             | no       |                             |                                                                                                                                  |
| `hasPhone`            | boolean             | no       |                             |                                                                                                                                  |
| `emailVerified`       | boolean             | no       |                             |                                                                                                                                  |
| `page`                | integer             | no       | min 1; max 9007199254740991 | 1-based page. Defaults to 1.                                                                                                     |
| `perPage`             | integer             | no       | min 1; max 25               | Results per page. Defaults to 25, capped at 25.                                                                                  |

## reveal_lead

**Reveal lead** — operation `leads.reveal`, matrix row LD-2.

Reveal email (and optionally mobile phone) for a single candidate from a previous search_leads job. Also upserts a Contact in Ringee with the revealed data so the lead is immediately callable. Spends no Ringee credits, but consumes the enrichment provider's credits — only call when the user has explicitly chosen this lead.

- Workspace: personal or organization; least authority: member.
- Confirmation: a person confirms first. Repeat: none. Spends: the customer's enrichment credits.
- Hints: readOnly false, destructive false, idempotent false, openWorld true.

| Parameter     | Type          | Required | Constraints                  | Description                                                                                    |
| ------------- | ------------- | -------- | ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `jobId`       | string (uuid) | yes      |                              | UUID of the lead search job returned by search_leads.                                          |
| `externalId`  | string        | yes      | min length 1; max length 200 | Candidate.externalId from the search result you want to reveal.                                |
| `revealPhone` | boolean       | no       |                              | Set true to also reveal a mobile phone number. Costs extra credits with the upstream provider. |

## import_leads_as_contacts

**Import leads as contacts** — operation `leads.import`, matrix row LD-3.

Bulk-import selected candidates from a search_leads job as Ringee contacts. Skips candidates already present (phone-number dedup). Does NOT reveal hidden emails/phones — use reveal_lead first if you need contact info unlocked. Returns counts and the new contact ids.

- Workspace: personal or organization; least authority: member.
- Confirmation: a person confirms first. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld false.

| Parameter     | Type                   | Required | Constraints               | Description                                                          |
| ------------- | ---------------------- | -------- | ------------------------- | -------------------------------------------------------------------- |
| `jobId`       | string (uuid)          | yes      |                           | UUID of the lead search job containing the candidates to import.     |
| `externalIds` | array of string        | yes      | min items 1; max items 50 | Candidate externalIds from that job's results to import as contacts. |
| `tagIds`      | array of string (uuid) | no       | max items 10              | Optional tag UUIDs to assign to every imported contact.              |

## list_campaigns

**List campaigns** — operation `campaigns.list`, matrix row CP-1.

List the organization's outbound campaigns with their status and lead count. Campaigns only exist in an organization workspace. Organization admins see every campaign; members see only the ones they're assigned to. Use this to resolve a campaignId before any other campaign tool.

- Workspace: organization only; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type                                     | Required | Constraints                  | Description                                          |
| --------- | ---------------------------------------- | -------- | ---------------------------- | ---------------------------------------------------- |
| `search`  | string                                   | no       | min length 1; max length 200 | Free-text filter over campaign name and description. |
| `status`  | "draft", "active", "paused", "completed" | no       |                              | Only campaigns in this lifecycle state.              |
| `page`    | integer                                  | no       | min 1; max 9007199254740991  | 1-based page number. Defaults to 1.                  |
| `limit`   | integer                                  | no       | min 1; max 50                | Page size. Defaults to 10, max 50.                   |

## get_campaign

**Get campaign** — operation `campaigns.get`, matrix row CP-2.

Fetch one campaign's full configuration: status, dialer mode, working hours/timezone, retry limits and lead count. Read-only.

- Workspace: organization only; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter    | Type          | Required | Constraints | Description                                                 |
| ------------ | ------------- | -------- | ----------- | ----------------------------------------------------------- |
| `campaignId` | string (uuid) | yes      |             | UUID of the campaign. Resolve it with list_campaigns first. |

## update_campaign_status

**Update campaign status** — operation `campaigns.status`, matrix row CP-3.

Move a campaign through its lifecycle. Allowed transitions: draft→active, active→paused, active→completed, paused→active, paused→completed. 'completed' is terminal. Activating requires at least one lead, at least one disposition and a usable outbound number — the tool reports which requirement is missing. Organization admins only.

- Workspace: organization only; least authority: admin.
- Confirmation: none. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld false.

| Parameter    | Type                                     | Required | Constraints | Description                                                                                                                                                                                                     |
| ------------ | ---------------------------------------- | -------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaignId` | string (uuid)                            | yes      |             |                                                                                                                                                                                                                 |
| `status`     | "draft", "active", "paused", "completed" | yes      |             | New lifecycle state. Only these transitions are allowed: draft→active, active→paused\|completed, paused→active\|completed. Activating requires at least one lead, one disposition and a usable outbound number. |

## list_campaign_leads

**List campaign leads** — operation `campaigns.leads.list`, matrix row CP-4.

List the leads queued in a campaign with their dialing state: status, attempts, last/next call time and the underlying contact. Filter by status to answer questions like 'who is still pending?' or 'which leads are exhausted?'. Read-only.

- Workspace: organization only; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter    | Type                                                                                                                                            | Required | Constraints                 | Description                                                                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `campaignId` | string (uuid)                                                                                                                                   | yes      |                             |                                                                                                                                           |
| `status`     | "pending", "queued", "locked", "dialing", "in_call", "wrap_up", "dispositioned", "scheduled", "completed", "exhausted", "dnc", "called", "dead" | no       |                             | Filter by lead status. "called" (any attempt, still alive) and "dead" are aggregate aliases; the rest are real CampaignLeadStatus values. |
| `page`       | integer                                                                                                                                         | no       | min 1; max 9007199254740991 | 1-based page number. Defaults to 1.                                                                                                       |
| `limit`      | integer                                                                                                                                         | no       | min 1; max 50               | Page size. Defaults to 10, max 50.                                                                                                        |

## add_campaign_leads

**Add campaign leads** — operation `campaigns.leads.add`, matrix row CP-5.

Add leads to a campaign. Each entry creates a Contact (or reuses the existing one with the same phone number) and attaches it to the campaign. Contacts already in the campaign are skipped, never duplicated. Phone numbers must be E.164. Organization admins only. Returns how many contacts were created, leads added and duplicates skipped.

- Workspace: organization only; least authority: admin.
- Confirmation: none. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld false.

| Parameter    | Type            | Required | Constraints                | Description                                                                                                                                                               |
| ------------ | --------------- | -------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaignId` | string (uuid)   | yes      |                            |                                                                                                                                                                           |
| `leads`      | array of object | yes      | min items 1; max items 200 | Leads to add. A Contact is created (or reused by phone number) for each one, then attached to the campaign. Duplicates within the campaign are skipped, never duplicated. |

## delete_campaign_lead

**Delete campaign lead** — operation `campaigns.leads.delete`, matrix row CP-6.

Remove one lead from a campaign. DESTRUCTIVE: the lead's call attempts and campaign callbacks go with it (the Contact and its call history are preserved). A lead that is currently locked/dialing/in a call cannot be removed. Requires confirm=true; always read the contact's name and phone back to the user first. Organization admins only.

- Workspace: organization only; least authority: admin.
- Confirmation: `confirm: true`. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive true, idempotent true, openWorld false.

| Parameter    | Type          | Required | Constraints | Description                                                                                                                                   |
| ------------ | ------------- | -------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaignId` | string (uuid) | yes      |             |                                                                                                                                               |
| `leadId`     | string (uuid) | yes      |             | UUID of the CampaignLead row (NOT the contact id). Get it from list_campaign_leads.                                                           |
| `confirm`    | boolean       | yes      |             | Must be the literal boolean true. Removing a lead also deletes its call attempts and callbacks for this campaign. The Contact itself is kept. |

## get_campaign_analytics

**Campaign analytics** — operation `campaigns.analytics`, matrix row CP-7.

Campaign performance from its dial attempts: total attempts, connected calls, conversions, contact/conversion rate, average handle time, leads by status and the disposition distribution. Optionally the per-agent breakdown and the hourly call-volume histogram. Rates are already percentages (0-100). Read-only.

- Workspace: organization only; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter       | Type               | Required | Constraints                                                                                                                                                                                                                                                                                                                                        | Description                                                |
| --------------- | ------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `campaignId`    | string (uuid)      | yes      |                                                                                                                                                                                                                                                                                                                                                    |                                                            |
| `startDate`     | string (date-time) | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | Start of the window (ISO-8601). Pair it with endDate.      |
| `endDate`       | string (date-time) | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | End of the window (ISO-8601). Pair it with startDate.      |
| `includeAgents` | boolean            | no       |                                                                                                                                                                                                                                                                                                                                                    | Include the per-agent performance breakdown. Default true. |
| `includeHourly` | boolean            | no       |                                                                                                                                                                                                                                                                                                                                                    | Include the hourly call-volume histogram. Default false.   |

## get_call_analytics

**Call analytics** — operation `analytics.calls`, matrix row AN-1.

The numbers behind the Ringee dashboard overview: call volume, answer rate, outcome counts, conversion/meeting rates, average duration, the outcome funnel and the per-outcome breakdown. Optional blocks add the day-by-day trend, the best time of day and the per-agent table. campaignId='none' restricts everything to calls made OUTSIDE any campaign (manual dialer, extension, call sessions, SDK); a campaign UUID restricts to that campaign; omit it for all calls. Rates are already percentages (0-100). Read-only.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter      | Type                                                                                                                                                                   | Required | Constraints                                                                                                                                                                                                                                                                                                                                        | Description                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `range`        | "today", "yesterday", "7d", "30d", "this_month", "last_month"                                                                                                          | no       |                                                                                                                                                                                                                                                                                                                                                    | Preset window. Ignored when from/to are given. Defaults to the backend's own default (last 30 days).                              |
| `from`         | string (date-time)                                                                                                                                                     | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | Custom window start (ISO-8601). Must be paired with `to`.                                                                         |
| `to`           | string (date-time)                                                                                                                                                     | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | Custom window end (ISO-8601). Must be paired with `from`.                                                                         |
| `campaignId`   | string                                                                                                                                                                 | no       |                                                                                                                                                                                                                                                                                                                                                    | Restrict to one campaign (UUID), or pass the literal 'none' for calls made OUTSIDE any campaign. Omit to cover every call.        |
| `outcome`      | "meeting_booked", "sale", "interested", "follow_up", "callback_scheduled", "not_interested", "no_answer", "no_conversation", "voicemail", "wrong_number", "gatekeeper" | no       |                                                                                                                                                                                                                                                                                                                                                    | Restrict every metric to calls with this outcome.                                                                                 |
| `scope`        | "personal", "organization"                                                                                                                                             | no       |                                                                                                                                                                                                                                                                                                                                                    | 'personal' counts only your own calls; 'organization' covers the whole workspace. Defaults to organization when an org is active. |
| `memberUserId` | string (uuid)                                                                                                                                                          | no       |                                                                                                                                                                                                                                                                                                                                                    | Narrow org-wide numbers to one member (organization admins only).                                                                 |
| `include`      | array of "kpis", "funnel", "by-outcome", "over-time", "best-time-of-day", "agents"                                                                                     | no       | min items 1                                                                                                                                                                                                                                                                                                                                        | Which blocks to compute. Defaults to ["kpis","funnel","by-outcome"].                                                              |

## get_day_activity

**Day activity** — operation `analytics.day`, matrix row AN-2.

Everything that happened on ONE calendar day: the calls placed/received (with outcome, duration and contact), plus the callbacks and meetings scheduled for that day. Pass utcOffset (e.g. -04:00) so the day means the user's day and not UTC's. Filter with campaignId (a UUID, or 'none' for calls outside any campaign) and outcome. Read-only.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter          | Type                                                                                                                                                                            | Required | Constraints                      | Description                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `date`             | string                                                                                                                                                                          | yes      | pattern `^\\d{4}-\\d{2}-\\d{2}$` | The calendar day to report on, YYYY-MM-DD (e.g. 2026-06-02).                                                                               |
| `utcOffset`        | string                                                                                                                                                                          | no       | pattern `^[+-]\\d{2}:\\d{2}$`    | Timezone offset the day boundaries are computed in. Defaults to +00:00 (UTC). Pass the user's offset so 'yesterday' means their yesterday. |
| `campaignId`       | string                                                                                                                                                                          | no       |                                  | Restrict the calls to one campaign (UUID), or 'none' for calls outside any campaign. Omit for everything.                                  |
| `outcome`          | array of "meeting_booked", "sale", "interested", "follow_up", "callback_scheduled", "not_interested", "no_answer", "no_conversation", "voicemail", "wrong_number", "gatekeeper" | no       | min items 1                      | Only calls whose logged outcome is one of these.                                                                                           |
| `includeCallbacks` | boolean                                                                                                                                                                         | no       |                                  | Include callbacks scheduled for that day. Default true.                                                                                    |
| `includeMeetings`  | boolean                                                                                                                                                                         | no       |                                  | Include meetings scheduled for that day. Default true.                                                                                     |
| `limit`            | integer                                                                                                                                                                         | no       | min 1; max 100                   | Max calls to return. Defaults to 50.                                                                                                       |

## list_callbacks

**List callbacks** — operation `callbacks.list`, matrix row CB-1.

List scheduled callbacks (call-back reminders) for the active workspace, soonest first, with the contact and the campaign they came from. Filter by status — 'scheduled' and 'due' are the ones still owed. Read-only.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type                                                                  | Required | Constraints                 | Description                                         |
| --------- | --------------------------------------------------------------------- | -------- | --------------------------- | --------------------------------------------------- |
| `status`  | "scheduled", "due", "in_progress", "completed", "missed", "cancelled" | no       |                             | Only callbacks in this state. Omit for all of them. |
| `page`    | integer                                                               | no       | min 1; max 9007199254740991 | 1-based page number. Defaults to 1.                 |
| `limit`   | integer                                                               | no       | min 1; max 50               | Page size. Defaults to 10, max 50.                  |

## list_dnc

**List DNC entries** — operation `dnc.list`, matrix row DN-1.

List the numbers on the active workspace's do-not-call list, newest first, with the reason and how they got there (manual, disposition or import). Pass search to check a specific number. Read-only.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type    | Required | Constraints                 | Description                         |
| --------- | ------- | -------- | --------------------------- | ----------------------------------- |
| `search`  | string  | no       | min length 1; max length 50 | Filter by phone-number fragment.    |
| `page`    | integer | no       | min 1; max 9007199254740991 | 1-based page number. Defaults to 1. |
| `limit`   | integer | no       | min 1; max 50               | Page size. Defaults to 10, max 50.  |

## add_to_dnc

**Add to DNC** — operation `dnc.add`, matrix row DN-3.

Suppress one or more phone numbers: every future dial to them from this workspace is blocked. Numbers must be E.164. Numbers already suppressed are reported as duplicates, not re-added. Use this whenever someone asks not to be contacted again.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld false.
- Webhook events: `dnc.created`.

| Parameter      | Type            | Required | Constraints                | Description                                                                                         |
| -------------- | --------------- | -------- | -------------------------- | --------------------------------------------------------------------------------------------------- |
| `phoneNumbers` | array of string | yes      | min items 1; max items 500 | Phone numbers to suppress, E.164. Every future dial to these numbers is blocked for this workspace. |
| `reason`       | string          | no       | max length 500             | Why they were suppressed (e.g. 'requested removal').                                                |

## remove_from_dnc

**Remove from DNC** — operation `dnc.remove`, matrix row DN-4.

Release a number from the do-not-call list so it can be dialed again. DESTRUCTIVE for compliance: only do this when the user explicitly asked for that specific number. Requires confirm=true. Confirm the number with list_dnc first and read it back to the user.

- Workspace: personal or organization; least authority: member.
- Confirmation: `confirm: true`. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive true, idempotent true, openWorld false.

| Parameter     | Type    | Required | Constraints                                                | Description                                                                                                                        |
| ------------- | ------- | -------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `phoneNumber` | string  | yes      | min length 3; max length 20; pattern `^\\+[1-9]\\d{1,14}$` | The suppressed number to release, E.164. Use list_dnc to confirm it first.                                                         |
| `confirm`     | boolean | yes      |                                                            | Must be the literal boolean true. Releasing a number makes it callable again — only do this when the user explicitly asked for it. |

## list_ai_pipelines

**List AI pipelines** — operation `pipelines.list`, matrix row AP-1.

List the AI analysis pipelines available to this workspace (e.g. follow-up recommendations, objection intelligence) with, for each one, how many contexts have it enabled, how many actions are pending and how many new calls are eligible since the last run. Start here, then read one pipeline with get_ai_pipeline_results. Organization admins only.

- Workspace: personal or organization; least authority: admin.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

No parameters.

## get_ai_pipeline_results

**AI pipeline results** — operation `pipelines.results`, matrix row AP-2.

Read one AI pipeline's analysis for one context. A context is either a single campaign, the organization's calls outside campaigns, or (for freelancers) personal calls — each is analysed separately. Returns the context's activation state, when it last ran, its confidence, and the resulting recommended actions. For objection_intelligence it also returns the ranked objections with their recommended responses and the run-over-run trend. Read-only. Organization admins only.

- Workspace: personal or organization; least authority: admin.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter     | Type                                                                         | Required | Constraints | Description                                                                                                                                                                                    |
| ------------- | ---------------------------------------------------------------------------- | -------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pipeline`    | "follow_up_recommendations", "script_optimization", "objection_intelligence" | yes      |             | Which pipeline's analysis to read. See list_ai_pipelines.                                                                                                                                      |
| `contextType` | "campaign", "organization_outside_campaign", "personal"                      | yes      |             | Which slice of data the pipeline analysed: one 'campaign', the organization's calls outside campaigns, or a freelancer's 'personal' calls. Each context is analysed and enabled independently. |
| `campaignId`  | string (uuid)                                                                | no       |             | Required when contextType is 'campaign'.                                                                                                                                                       |
| `status`      | "pending", "completed", "dismissed", "snoozed"                               | no       |             | Filter the resulting actions by state. Defaults to pending.                                                                                                                                    |

## create_lead_qualification_agent

**Create a lead qualification agent** — operation `voiceAgents.createQualification`, matrix row VA-8.

Create a Lead Qualification voice agent using an editable template. Organization administrators only. Does not place a call or activate automation.

- Workspace: personal or organization; least authority: admin.
- Confirmation: none. Repeat: none. Spends: none.
- Hints: readOnly false, destructive false, idempotent false, openWorld true.

| Parameter             | Type                                                              | Required | Constraints                 | Description |
| --------------------- | ----------------------------------------------------------------- | -------- | --------------------------- | ----------- |
| `name`                | string                                                            | yes      | min length 1; max length 60 |             |
| `templateId`          | "bant", "basic", "b2b", "real_estate", "agency", "saas", "custom" | no       |                             |             |
| `companyName`         | string                                                            | no       | max length 120              |             |
| `companyDescription`  | string                                                            | no       | max length 4000             |             |
| `voiceId`             | string                                                            | no       | max length 200              |             |
| `qualificationConfig` | object                                                            | no       |                             |             |

## update_lead_qualification_agent

**Update a lead qualification agent** — operation `voiceAgents.updateQualification`, matrix row VA-9.

Replace a qualification agent's validated questions, scoring and actions. Organization administrators only. Existing calls retain their version.

- Workspace: personal or organization; least authority: admin.
- Confirmation: none. Repeat: none. Spends: none.
- Hints: readOnly false, destructive false, idempotent false, openWorld true.

| Parameter             | Type          | Required | Constraints | Description |
| --------------------- | ------------- | -------- | ----------- | ----------- |
| `agentId`             | string (uuid) | yes      |             |             |
| `qualificationConfig` | object        | yes      |             |             |

## list_lead_qualifications

**List lead qualifications** — operation `voiceAgents.qualifications`, matrix row VA-11.

List structured qualification results and contacts with score, status or classification filters. Unanswered calls have no Cold classification.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter        | Type                                                     | Required | Constraints                 | Description |
| ---------------- | -------------------------------------------------------- | -------- | --------------------------- | ----------- |
| `agentId`        | string (uuid)                                            | no       |                             |             |
| `classification` | string                                                   | no       | max length 80               |             |
| `status`         | "completed", "incomplete", "disqualified", "in_progress" | no       |                             |             |
| `minScore`       | integer                                                  | no       | min 0; max 100              |             |
| `maxScore`       | integer                                                  | no       | min 0; max 100              |             |
| `page`           | integer                                                  | no       | min 1; max 9007199254740991 |             |
| `limit`          | integer                                                  | no       | min 1; max 100              |             |

## list_ai_voice_agents

**List AI voice agents** — operation `voiceAgents.list`, matrix row VA-1.

List the workspace's AI voice agents — the pre-built agents that call a person and hold a conversation. Returns each agent's id, name, type, status, how many calls it has placed and the number it calls from, plus the variables its type accepts and the numbers this workspace can call from. Resolve an agentId here before calling start_ai_voice_agent_call.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type    | Required | Constraints    | Description                                |
| --------- | ------- | -------- | -------------- | ------------------------------------------ |
| `limit`   | integer | no       | min 1; max 100 | How many agents to return. Defaults to 20. |

## start_ai_voice_agent_call

**Start an AI voice agent call** — operation `voiceAgents.call`, matrix row VA-4.

Have an AI voice agent call a phone number and hold the conversation it was built for — booking a meeting, or delivering a reminder and finding out where the person stands. Returns immediately with a call id; the conversation happens asynchronously. Read the transcript, summary, outcome and any extracted data afterwards with get_ai_voice_agent_call. This places a real billed phone call, so confirm with the human first.

- Workspace: personal or organization; least authority: member.
- Confirmation: a person confirms first. Repeat: key. Spends: Ringee credits.
- Hints: readOnly false, destructive false, idempotent false, openWorld true.

| Parameter        | Type          | Required | Constraints                                                     | Description                                                                                                                                                                                                                |
| ---------------- | ------------- | -------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idempotencyKey` | string        | no       | min length 1; max length 255; pattern `^[A-Za-z0-9._:@/+=~-]+$` | Reuse this key when retrying the same call. Scoped to your user and active workspace; a new call needs a new key.                                                                                                          |
| `agentId`        | string (uuid) | yes      |                                                                 | UUID of the AI voice agent that should place the call.                                                                                                                                                                     |
| `to`             | string        | yes      | pattern `^\\+[1-9]\\d{1,14}$`                                   | Destination phone number in E.164 format, e.g. +13055550123.                                                                                                                                                               |
| `fromNumberId`   | string (uuid) | no       |                                                                 | UUID of the Ringee number to call from — list_ai_voice_agents returns the ones this workspace may use. Defaults to the number assigned to the agent; required when the agent has none and the workspace has more than one. |
| `variables`      | object        | no       |                                                                 | Values for the agent type's own variables — list_ai_voice_agents reports which ones it accepts. Unknown names are rejected.                                                                                                |
| `metadata`       | object        | no       |                                                                 | Free-form values echoed back on the call result, e.g. a CRM record id.                                                                                                                                                     |

## cancel_ai_voice_agent_call

**Cancel a queued AI voice agent call** — operation `voiceAgents.cancelCall`, matrix row VA-6.

Cancel an AI voice agent call while it is queued and has not been dialed. Read the call with get_ai_voice_agent_call first and confirm with the human. A call already dialing, cancelled or expired cannot be cancelled here.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: `confirm: true`. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive true, idempotent true, openWorld false.

| Parameter | Type          | Required | Constraints | Description                                                       |
| --------- | ------------- | -------- | ----------- | ----------------------------------------------------------------- |
| `callId`  | string (uuid) | yes      |             | UUID of the queued AI voice agent call to cancel.                 |
| `confirm` | true          | yes      |             | Confirm cancelling this queued call after the human requested it. |

## get_ai_voice_agent_call

**Get an AI voice agent call** — operation `voiceAgents.callResult`, matrix row VA-5.

Read the result of an AI voice agent call: its telephony status, the outcome the conversation reached, a summary, and any custom data the agent was configured to extract. Poll this after start_ai_voice_agent_call — analysis lands shortly after the call ends.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type          | Required | Constraints | Description                                 |
| --------- | ------------- | -------- | ----------- | ------------------------------------------- |
| `callId`  | string (uuid) | yes      |             | UUID returned by start_ai_voice_agent_call. |

## upsert_contact

**Create or update contact** — operation `contacts.upsert`, matrix row CT-4.

Find or create a contact by E.164 phone number in the current workspace. On an existing contact, omitted fields and blank text keep their stored values. An initial note is saved only on creation. Returns the contact and whether it was created.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld false.

| Parameter      | Type                     | Required | Constraints                                                | Description                                                                                     |
| -------------- | ------------------------ | -------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `phoneNumber`  | string                   | yes      | min length 3; max length 20; pattern `^\\+[1-9]\\d{1,14}$` | E.164 phone number, the key used to find or create this workspace's contact.                    |
| `name`         | string                   | no       | max length 100                                             | Display name.                                                                                   |
| `firstName`    | string                   | no       | max length 50                                              | Given name.                                                                                     |
| `lastName`     | string                   | no       | max length 50                                              | Family name.                                                                                    |
| `email`        | string (email) or string | no       |                                                            | Primary email. Blank text leaves the email unchanged.                                           |
| `jobTitle`     | string                   | no       | max length 100                                             | Role at the company.                                                                            |
| `state`        | string                   | no       | max length 100                                             | State or region.                                                                                |
| `website`      | string                   | no       | max length 255                                             | Company website.                                                                                |
| `revenue`      | string                   | no       | max length 100                                             | Company revenue or range.                                                                       |
| `companySize`  | string                   | no       | max length 100                                             | Company size or range.                                                                          |
| `organization` | string                   | no       | max length 100                                             | Company name (stored as contact.company).                                                       |
| `source`       | string                   | no       | max length 50                                              | Where this contact came from (e.g. 'mcp', 'event', 'referral'). Defaults to 'mcp' when omitted. |
| `note`         | string                   | no       | max length 2000                                            | Initial note saved only when the contact is created.                                            |
| `tagIds`       | array of string (uuid)   | no       | max items 20                                               | Replace the contact's tags with these workspace tag UUIDs. Omit to keep existing tags.          |

## add_contact_note

**Add contact note** — operation `contacts.addNote`, matrix row CT-8.

Append a note to an existing contact in the current workspace. Resolve the contact with search_contacts or get_contact first. Returns the note's id, contactId, content and createdAt. Each successful call adds a note.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: none. Spends: none.
- Hints: readOnly false, destructive false, idempotent false, openWorld false.
- Webhook events: `note.created`.

| Parameter   | Type          | Required | Constraints                    | Description                                                                   |
| ----------- | ------------- | -------- | ------------------------------ | ----------------------------------------------------------------------------- |
| `contactId` | string (uuid) | yes      |                                | UUID of the contact. Use search_contacts first if you only have a phone/name. |
| `content`   | string        | yes      | max length 2000; pattern `\\S` | Note text to append to the contact.                                           |

## who_am_i

**Who am I** — operation `workspaces.whoami`, matrix row WS-3.

Return the identity and workspace currently associated with the caller's credential.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

No parameters.

## list_tags

**List tags** — operation `tags.list`, matrix row CT-9.

List the workspace tags and their ids for filtering and contact updates.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

No parameters.

## list_contact_lists

**List contact lists** — operation `lists.read`, matrix row LS-1.

List contact lists visible to the current workspace principal.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type    | Required | Constraints         | Description                        |
| --------- | ------- | -------- | ------------------- | ---------------------------------- |
| `search`  | string  | no       | max length 100      |                                    |
| `page`    | integer | no       | min 1; max 21474837 |                                    |
| `limit`   | integer | no       | min 1; max 50       | Page size. Defaults to 10, max 50. |

## get_call

**Get call** — operation `calls.get`, matrix row CL-2.

Read one call by id, including its outcome, recording and transcript when available.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type          | Required | Constraints | Description |
| --------- | ------------- | -------- | ----------- | ----------- |
| `callId`  | string (uuid) | yes      |             |             |

## cancel_callback

**Cancel callback** — operation `callbacks.cancel`, matrix row CB-3.

Cancel a callback and withdraw its pending reminders.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld false.

| Parameter    | Type          | Required | Constraints | Description |
| ------------ | ------------- | -------- | ----------- | ----------- |
| `callbackId` | string (uuid) | yes      |             |             |

## reschedule_callback

**Reschedule callback** — operation `callbacks.reschedule`, matrix row CB-4.

Move a callback to a different future time using its id.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld false.

| Parameter     | Type               | Required | Constraints                                                                                                                                                                                                                                                                                                                                        | Description                       |
| ------------- | ------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `callbackId`  | string (uuid)      | yes      |                                                                                                                                                                                                                                                                                                                                                    |                                   |
| `scheduledAt` | string (date-time) | yes      | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | New future time for the callback. |

## complete_callback

**Complete callback** — operation `callbacks.complete`, matrix row CB-5.

Mark a callback as completed and clear its pending reminders.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld false.

| Parameter    | Type          | Required | Constraints | Description |
| ------------ | ------------- | -------- | ----------- | ----------- |
| `callbackId` | string (uuid) | yes      |             |             |

## list_meetings

**List meetings** — operation `meetings.list`, matrix row MT-2.

List meetings visible to the current workspace principal with optional date filters.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter    | Type                                                 | Required | Constraints                                                                                                                                                                                                                                                                                                                                        | Description                        |
| ------------ | ---------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `status`     | "scheduled", "completed", "cancelled", "rescheduled" | no       |                                                                                                                                                                                                                                                                                                                                                    |                                    |
| `calendarId` | string (uuid)                                        | no       |                                                                                                                                                                                                                                                                                                                                                    |                                    |
| `from`       | string (date-time)                                   | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` |                                    |
| `to`         | string (date-time)                                   | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` |                                    |
| `search`     | string                                               | no       | max length 100                                                                                                                                                                                                                                                                                                                                     |                                    |
| `page`       | integer                                              | no       | min 1; max 21474837                                                                                                                                                                                                                                                                                                                                |                                    |
| `limit`      | integer                                              | no       | min 1; max 50                                                                                                                                                                                                                                                                                                                                      | Page size. Defaults to 10, max 50. |

## update_meeting

**Update meeting** — operation `meetings.update`, matrix row MT-3.

Update a meeting's time, duration, title, location or notes.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive false, idempotent true, openWorld true.

| Parameter     | Type               | Required | Constraints                                                                                                                                                                                                                                                                                                                                        | Description                                                |
| ------------- | ------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `meetingId`   | string (uuid)      | yes      |                                                                                                                                                                                                                                                                                                                                                    |                                                            |
| `scheduledAt` | string (date-time) | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | ISO-8601 datetime (with timezone) when the meeting starts. |
| `duration`    | integer            | no       | min 5; max 480                                                                                                                                                                                                                                                                                                                                     | Meeting duration in minutes. Defaults to 30.               |
| `title`       | string             | no       | max length 200                                                                                                                                                                                                                                                                                                                                     | Meeting title shown in calendars and reminders.            |
| `location`    | string             | no       | max length 500                                                                                                                                                                                                                                                                                                                                     | Physical address or video-call URL.                        |
| `notes`       | string             | no       | max length 2000                                                                                                                                                                                                                                                                                                                                    | Optional agenda / preparation notes.                       |

## list_call_sessions

**List call sessions** — operation `sessions.list`, matrix row SS-5.

List visible call sessions with their statuses and expiry times.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type                                                                    | Required | Constraints         | Description                        |
| --------- | ----------------------------------------------------------------------- | -------- | ------------------- | ---------------------------------- |
| `status`  | "draft", "ready", "active", "paused", "completed", "expired", "revoked" | no       |                     |                                    |
| `page`    | integer                                                                 | no       | min 1; max 21474837 |                                    |
| `limit`   | integer                                                                 | no       | min 1; max 50       | Page size. Defaults to 10, max 50. |

## check_dnc

**Check DNC** — operation `dnc.check`, matrix row DN-2.

Check if a single E.164 phone number is suppressed in this workspace.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter     | Type   | Required | Constraints                                                | Description |
| ------------- | ------ | -------- | ---------------------------------------------------------- | ----------- |
| `phoneNumber` | string | yes      | min length 3; max length 20; pattern `^\\+[1-9]\\d{1,14}$` |             |

## get_ai_voice_agent

**Get an AI voice agent** — operation `voiceAgents.get`, matrix row VA-2.

Get a workspace AI voice agent's configuration summary and variable definitions.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type          | Required | Constraints | Description |
| --------- | ------------- | -------- | ----------- | ----------- |
| `agentId` | string (uuid) | yes      |             |             |

## list_ai_voice_agent_calls

**List AI voice agent calls** — operation `voiceAgents.calls`, matrix row VA-7.

List the visible calls made by a specific AI voice agent in this workspace.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type          | Required | Constraints         | Description |
| --------- | ------------- | -------- | ------------------- | ----------- |
| `agentId` | string (uuid) | yes      |                     |             |
| `page`    | integer       | no       | min 1; max 21474837 |             |
| `limit`   | integer       | no       | min 1; max 100      |             |

## list_qualification_templates

**List qualification templates** — operation `voiceAgents.qualificationTemplates`, matrix row VA-10.

List the templates available for creating a lead qualification agent.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

No parameters.

## search_calls

**Search calls** — operation `calls.list`, matrix row CL-1.

List calls like list_calls, with one more filter: agentId keeps the calls of one AI voice agent, of any AI voice agent, or only people's calls. Use it when the question depends on who made the calls. Read-only and spends no credits.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter    | Type                                                                                                                                                                            | Required | Constraints                                                                                                                                                                                                                                                                                                                                        | Description                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `contactId`  | string (uuid)                                                                                                                                                                   | no       |                                                                                                                                                                                                                                                                                                                                                    | Filter to a single contact's calls. Resolve the contactId with search_contacts first when the user names a person. |
| `outcome`    | array of "meeting_booked", "sale", "interested", "follow_up", "callback_scheduled", "not_interested", "no_answer", "no_conversation", "voicemail", "wrong_number", "gatekeeper" | no       | min items 1; max items 11                                                                                                                                                                                                                                                                                                                          |                                                                                                                    |
| `status`     | array of "pending", "ringing", "answered", "recording", "completed", "failed"                                                                                                   | no       | min items 1; max items 6                                                                                                                                                                                                                                                                                                                           |                                                                                                                    |
| `dateFrom`   | string (date-time)                                                                                                                                                              | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | ISO-8601 datetime (with timezone). Only calls created at or after this.                                            |
| `dateTo`     | string (date-time)                                                                                                                                                              | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | ISO-8601 datetime (with timezone). Only calls created at or before this.                                           |
| `campaignId` | string (uuid) or "none"                                                                                                                                                         | no       |                                                                                                                                                                                                                                                                                                                                                    |                                                                                                                    |
| `page`       | integer                                                                                                                                                                         | no       | min 1; max 21474837                                                                                                                                                                                                                                                                                                                                |                                                                                                                    |
| `limit`      | integer                                                                                                                                                                         | no       | min 1; max 50                                                                                                                                                                                                                                                                                                                                      | Page size. Defaults to 10, max 50.                                                                                 |
| `agentId`    | string (uuid) or "any", "none"                                                                                                                                                  | no       |                                                                                                                                                                                                                                                                                                                                                    | AI voice agent id, any AI voice agent, or none for people's calls.                                                 |

## query_call_analytics

**Query call analytics** — operation `analytics.calls`, matrix row AN-1.

The numbers of get_call_analytics with two more inputs: agentId restricts them to one AI voice agent, any AI voice agent or people's calls, and utcOffset makes date presets follow the user's day instead of UTC's. Use it when either one matters. Read-only.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter      | Type                                                                                                                                                                   | Required | Constraints                                                                                                                                                                                                                                                                                                                                        | Description                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `range`        | "today", "yesterday", "7d", "30d", "this_month", "last_month"                                                                                                          | no       |                                                                                                                                                                                                                                                                                                                                                    | Preset window. Ignored when from/to are given. Defaults to the backend's own default (last 30 days).                              |
| `from`         | string (date-time)                                                                                                                                                     | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | Custom window start (ISO-8601). Must be paired with `to`.                                                                         |
| `to`           | string (date-time)                                                                                                                                                     | no       | pattern `^(?:(?:\\d\\d[2468][048]\|\\d\\d[13579][26]\|\\d\\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\\d\|30)\|(?:02)-(?:0[1-9]\|1\\d\|2[0-8])))T(?:(?:[01]\\d\|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z\|([+-](?:[01]\\d\|2[0-3]):[0-5]\\d)))$` | Custom window end (ISO-8601). Must be paired with `from`.                                                                         |
| `campaignId`   | string (uuid) or "none"                                                                                                                                                | no       |                                                                                                                                                                                                                                                                                                                                                    |                                                                                                                                   |
| `outcome`      | "meeting_booked", "sale", "interested", "follow_up", "callback_scheduled", "not_interested", "no_answer", "no_conversation", "voicemail", "wrong_number", "gatekeeper" | no       |                                                                                                                                                                                                                                                                                                                                                    | Restrict every metric to calls with this outcome.                                                                                 |
| `scope`        | "personal", "organization"                                                                                                                                             | no       |                                                                                                                                                                                                                                                                                                                                                    | 'personal' counts only your own calls; 'organization' covers the whole workspace. Defaults to organization when an org is active. |
| `memberUserId` | string (uuid)                                                                                                                                                          | no       |                                                                                                                                                                                                                                                                                                                                                    | Narrow org-wide numbers to one member (organization admins only).                                                                 |
| `include`      | array of "kpis", "funnel", "by-outcome", "over-time", "best-time-of-day", "agents"                                                                                     | no       | min items 1                                                                                                                                                                                                                                                                                                                                        | Which blocks to compute. Defaults to ["kpis","funnel","by-outcome"].                                                              |
| `utcOffset`    | string                                                                                                                                                                 | no       | pattern `^[+-](?:(?:0\\d\|1[0-3]):[0-5]\\d\|14:00)$`                                                                                                                                                                                                                                                                                               | UTC offset for presets, such as -04:00.                                                                                           |
| `agentId`      | string (uuid) or "any", "none"                                                                                                                                         | no       |                                                                                                                                                                                                                                                                                                                                                    | AI voice agent id, any AI voice agent, or none for people's calls.                                                                |

## search_ai_voice_agents

**Search AI voice agents** — operation `voiceAgents.list`, matrix row VA-1.

List AI voice agents one page at a time, optionally of a single type. Use it instead of list_ai_voice_agents when the workspace has many agents or only one type matters. Read-only.

- Workspace: personal or organization; least authority: member.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type                                                                                   | Required | Constraints         | Description |
| --------- | -------------------------------------------------------------------------------------- | -------- | ------------------- | ----------- |
| `page`    | integer                                                                                | no       | min 1; max 21474837 |             |
| `limit`   | integer                                                                                | no       | min 1; max 100      |             |
| `type`    | "lead_qualification", "appointment_booking", "reminders_notifications", "receptionist" | no       |                     |             |

## get_contact_list

**Get contact list** — operation `lists.read`, matrix row LS-1.

Read the metadata of one contact list using its id.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type          | Required | Constraints | Description |
| --------- | ------------- | -------- | ----------- | ----------- |
| `listId`  | string (uuid) | yes      |             |             |

## list_contact_list_entries

**List contact list entries** — operation `lists.read`, matrix row LS-1.

List the contacts and their dispositions in an accessible contact list.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter | Type          | Required | Constraints         | Description                        |
| --------- | ------------- | -------- | ------------------- | ---------------------------------- |
| `listId`  | string (uuid) | yes      |                     |                                    |
| `search`  | string        | no       | max length 100      |                                    |
| `page`    | integer       | no       | min 1; max 21474837 |                                    |
| `limit`   | integer       | no       | min 1; max 50       | Page size. Defaults to 10, max 50. |

## get_meeting

**Get meeting** — operation `meetings.list`, matrix row MT-2.

Get the details of a Ringee meeting that is visible to the caller.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: none. Repeat: safe. Spends: none.
- Hints: readOnly true, destructive false, idempotent true, openWorld false.

| Parameter   | Type          | Required | Constraints | Description |
| ----------- | ------------- | -------- | ----------- | ----------- |
| `meetingId` | string (uuid) | yes      |             |             |

## cancel_meeting

**Cancel meeting** — operation `meetings.update`, matrix row MT-3.

Cancel a meeting and withdraw its external calendar event when present.

- Workspace: personal or organization; least authority: member; a member reads only their own rows.
- Confirmation: `confirm: true`. Repeat: natural. Spends: none.
- Hints: readOnly false, destructive true, idempotent true, openWorld true.

| Parameter   | Type          | Required | Constraints | Description |
| ----------- | ------------- | -------- | ----------- | ----------- |
| `meetingId` | string (uuid) | yes      |             |             |
| `confirm`   | true          | yes      |             |             |
