# Lead Qualification API, SDK, CLI, MCP and webhooks

Qualification is additive. Existing call-start routes, idempotency headers,
technical outcomes, SDK calls and webhook signatures retain their meanings.
Organization administrator authority is rechecked when configuring agents and
executing automation. All IDs resolve in the authenticated workspace.

## REST

Authenticate the public API with the existing Custom Integration key. Confirm
`GET /api/v1/capabilities` reports `leadQualification: true` first.

| Operation                           | Route                                                  |
| ----------------------------------- | ------------------------------------------------------ |
| Editable templates                  | `GET /api/v1/ai-voice-agents/qualification/templates`  |
| Create a qualification agent        | `POST /api/v1/ai-voice-agents`                         |
| Read agent/configuration            | `GET /api/v1/ai-voice-agents/:agentId`                 |
| Replace qualification settings      | `PATCH /api/v1/ai-voice-agents/:agentId/qualification` |
| Start a real call                   | `POST /api/v1/ai-voice-agents/:agentId/calls`          |
| Read a call/result                  | `GET /api/v1/ai-voice-agents/calls/:callId`            |
| List qualification results/contacts | `GET /api/v1/ai-voice-agents/qualification/results`    |

Creation example:

```json
{
  "name": "Sales qualification",
  "type": "lead_qualification",
  "qualificationTemplateId": "bant",
  "companyName": "Example Company",
  "companyDescription": "Customer support software for small businesses."
}
```

Templates: `bant`, `basic`, `b2b`, `real_estate`, `agency`, `saas`, `custom`.
Creation does not place calls. Choose the voice, business details, caller number,
calendar and actions using Ringee's existing settings and qualification builder.
The optional `qualificationConfig` replaces a template with a full validated
configuration. The PATCH body is `{ "qualificationConfig": { ... } }`; fetch a
template or the agent's current configuration before editing it. Configuration
versions and the authorizing user are server-owned.

Call-start uses the existing body `{ to, from_number_id?, variables?, metadata? }`
and `Idempotency-Key`. Use a new key only for a new intended call. The prospect's
first/last name and email are optional variables for this type; existing contact
information is reused. Technical no-answer/busy/voicemail status is separate from
qualification.

Result lists return `{ data, total, page, limit }`. Filters include `agentId`,
`campaignId`, `classification`, `status`, `minScore`, `maxScore`, `from`, `to`,
`page`, `limit` (maximum 100), `sort` (`date`/`score`) and `direction` (`asc`/`desc`).
Each row includes the contact, related call, meeting, date and structured result.
`status` filters qualification status, not telephony status.

A call result adds `qualification` and `qualification_configuration_version`.
Question answers reference stable `questionId` values. Each answer carries its
value, confidence, evidence, source and any semantic rule evaluations. The score
is a backend calculation from the stored configuration; it is null when there
is insufficient information. Unknown is never a false/negative answer.

The authenticated dashboard also exposes simulation, analytics, contact history
and manual override under `/api/ai-voice-agents/qualification/*`. An override
requires a configured `classificationId` and nonempty `reason`, records an audit
entry and does not automatically execute another set of actions.

## SDK and MCP

The standalone `@ringee-io/agent` client adds:

```ts
await client.createLeadQualificationAgent({
  name: "Sales qualification",
  templateId: "bant",
});
await client.updateLeadQualificationAgent({ agentId, qualificationConfig });
await client.listLeadQualifications({ minScore: 80, status: "completed" });
await client.startAiVoiceAgentCall({ agentId, to: "+14155550123" });
const result = await client.getAiVoiceAgentCall({ callId });
```

The matching MCP tools are `create_lead_qualification_agent`,
`update_lead_qualification_agent` and `list_lead_qualifications`. Existing
`list_ai_voice_agents`, `start_ai_voice_agent_call` and
`get_ai_voice_agent_call` support the new type. A real call remains a sensitive,
credit-spending operation requiring human confirmation.

## CLI

```sh
ringee voice-agents create-qualification --name "Sales qualification" --template bant
ringee voice-agents update-qualification AGENT_ID --config qualification.json
ringee voice-agents qualifications --agent AGENT_ID --min-score 80 --status completed
ringee voice-agents call AGENT_ID --to +14155550123 --yes
ringee voice-agents call-result CALL_ID
```

`--config` accepts the full qualification configuration JSON. The visual builder
remains the nontechnical authoring surface. `--json` preserves the structured
response for scripts.

## Webhooks and n8n

New signed, subscription-filtered events:

- `lead.qualification.completed`: structured analysis, score and classification
  have committed. The result can still be Incomplete.
- `lead.qualification.updated`: an audited classification change, including a
  late DNC request, has committed.
- `lead.qualified`: the completed result meets a configured qualified class.
- `lead.disqualified`: a mandatory rule, disqualifier or DNC request disqualified
  the prospect.

Payloads include `data.qualification`, `data.configurationVersion` and authorized
contact/agent/call references. The existing envelope and `Ringee-Signature` HMAC
verification apply. Retries reuse delivery dedupe keys. They do not rerun scoring
or create another meeting, callback or campaign enrollment.

The separate n8n node adds Create Qualification Agent, Update Qualification and
Get Qualification Results, plus these four trigger events. Existing Start Call
keeps its idempotency behavior and Get Call Result carries the structured result.
The new operations refuse servers without the `leadQualification` capability.
