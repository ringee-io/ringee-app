// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/leads.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import {
  ImportLeadsShape,
  RevealLeadShape,
  SearchLeadsShape,
} from "../schemas/index";
import { defineOperation } from "./types";

/** Lead prospecting through the customer's enrichment provider (Apollo / Prospeo). */

export const searchLeads = defineOperation({
  id: "leads.search",
  matrixId: "LD-1",
  resource: "Leads",
  name: "Search",
  title: "Search leads",
  summary: "Prospect candidates via Apollo/Prospeo. Returns a jobId.",
  service: "LeadSearchService.searchLeads",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "provider_allowance",
  },
  ui: { component: "LeadSearchResults" },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Depends on BILL-017 (enrichment billing) and on spending the customer's provider allowance from automations",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "search_leads",
        title: "Search leads",
        description:
          "Prospect new leads via the user's connected enrichment provider " +
          "(Apollo or Prospeo). Results are NOT contacts yet — they are " +
          "candidates. To turn them into Ringee contacts, either call " +
          "reveal_lead (to also unlock email/phone) or " +
          "import_leads_as_contacts. Returns a jobId you must pass to those " +
          "follow-up tools. Provider auto-selected if omitted (Apollo " +
          "preferred when both are connected).",
        input: SearchLeadsShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["leads search"],
      example: 'ringee leads search --title "VP Sales" --country US',
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: true,
    action: "Public waits for BILL-017 decision",
  },
});

export const revealLead = defineOperation({
  id: "leads.reveal",
  matrixId: "LD-2",
  resource: "Leads",
  name: "Reveal (spends provider credits)",
  title: "Reveal lead",
  summary: "Unlock email/phone for one candidate. Spends credits.",
  service: "LeadSearchService.revealCandidate",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "sensitive",
    confirmation: "human",
    idempotency: "none",
    billing: "provider_credits",
  },
  ui: { component: "LeadSearchResults" },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Depends on BILL-017 (enrichment billing) and on spending the customer's provider allowance from automations",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "reveal_lead",
        title: "Reveal lead",
        description:
          "Reveal email (and optionally mobile phone) for a single candidate " +
          "from a previous search_leads job. Also upserts a Contact in " +
          "Ringee with the revealed data so the lead is immediately " +
          "callable. Spends no Ringee credits, but consumes the enrichment " +
          "provider's credits — only call when the user has explicitly " +
          "chosen this lead.",
        input: RevealLeadShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["leads reveal"],
      example: "ringee leads reveal <jobId> <externalId> --phone --yes",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: true,
    action: "Same",
  },
});

export const importLeads = defineOperation({
  id: "leads.import",
  matrixId: "LD-3",
  resource: "Leads",
  name: "Import as contacts",
  title: "Import leads",
  summary: "Bulk-import candidates as contacts (phone dedup).",
  service: "LeadSearchService.importFromJob",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "human",
    idempotency: "natural",
    billing: "none",
  },
  ui: { component: "LeadSearchResults" },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Depends on BILL-017 (enrichment billing) and on spending the customer's provider allowance from automations",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "import_leads_as_contacts",
        title: "Import leads as contacts",
        description:
          "Bulk-import selected candidates from a search_leads job as Ringee " +
          "contacts. Skips candidates already present (phone-number dedup). " +
          "Does NOT reveal hidden emails/phones — use reveal_lead first if " +
          "you need contact info unlocked. Returns counts and the new " +
          "contact ids.",
        input: ImportLeadsShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["leads import"],
      example: "ringee leads import <jobId> <externalId...>",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: false,
    action:
      "Snapshot filtering moved into the service (DP-205); Public waits for D-10",
  },
});
