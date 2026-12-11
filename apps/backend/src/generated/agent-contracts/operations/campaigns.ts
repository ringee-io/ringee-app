// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/campaigns.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import {
  AddCampaignLeadsShape,
  DeleteCampaignLeadShape,
  GetCampaignAnalyticsShape,
  GetCampaignShape,
  ListCampaignLeadsShape,
  ListCampaignsShape,
  UpdateCampaignStatusShape,
} from "../schemas/index";
import { defineOperation } from "./types";

/** Campaigns (organization workspaces only). */

export const listCampaigns = defineOperation({
  id: "campaigns.list",
  matrixId: "CP-1",
  resource: "Campaigns",
  name: "List",
  title: "List campaigns",
  summary:
    "List the organization's campaigns with status and lead count. Members see only theirs.",
  service: "CampaignService.listForClient",
  policy: {
    workspace: "organization",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/campaigns" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_campaigns",
        title: "List campaigns",
        description:
          "List the organization's outbound campaigns with their status and " +
          "lead count. Campaigns only exist in an organization workspace. " +
          "Organization admins see every campaign; members see only the ones " +
          "they're assigned to. Use this to resolve a campaignId before any " +
          "other campaign tool.",
        input: ListCampaignsShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["campaigns list"],
      example: "ringee campaigns list --status active",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const getCampaign = defineOperation({
  id: "campaigns.get",
  matrixId: "CP-2",
  resource: "Campaigns",
  name: "Get",
  title: "Get campaign",
  summary:
    "One campaign's configuration: status, dialer mode, working hours, retry limits.",
  service: "CampaignService.getForClient",
  policy: {
    workspace: "organization",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/campaigns/:campaignId" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "get_campaign",
        title: "Get campaign",
        description:
          "Fetch one campaign's full configuration: status, dialer mode, " +
          "working hours/timezone, retry limits and lead count. Read-only.",
        input: GetCampaignShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["campaigns get"],
      example: "ringee campaigns get <campaignId>",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const updateCampaignStatus = defineOperation({
  id: "campaigns.status",
  matrixId: "CP-3",
  resource: "Campaigns",
  name: "Change status",
  title: "Change campaign status",
  summary:
    "Activate, pause or complete a campaign. Org admins only; transitions are validated.",
  service: "CampaignConfigService.transitionStatus",
  policy: {
    workspace: "organization",
    authority: "admin",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "natural",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Public exposure after authority moved into the services (DP-102)",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "update_campaign_status",
        title: "Update campaign status",
        description:
          "Move a campaign through its lifecycle. Allowed transitions: " +
          "draft→active, active→paused, active→completed, paused→active, " +
          "paused→completed. 'completed' is terminal. Activating requires at " +
          "least one lead, at least one disposition and a usable outbound " +
          "number — the tool reports which requirement is missing. " +
          "Organization admins only.",
        input: UpdateCampaignStatusShape,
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
      commands: ["campaigns status"],
      example: "ringee campaigns status <campaignId> active",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: true,
    action: "Service authority enforced (DP-102); Public (P4-B)",
  },
});

export const listCampaignLeads = defineOperation({
  id: "campaigns.leads.list",
  matrixId: "CP-4",
  resource: "Campaigns",
  name: "List leads",
  title: "List campaign leads",
  summary:
    "Leads queued in a campaign with dialing state — status, attempts, next call.",
  service: "CampaignService.getLeadsForClient",
  policy: {
    workspace: "organization",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/campaigns/:campaignId/leads" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_campaign_leads",
        title: "List campaign leads",
        description:
          "List the leads queued in a campaign with their dialing state: " +
          "status, attempts, last/next call time and the underlying contact. " +
          "Filter by status to answer questions like 'who is still pending?' " +
          "or 'which leads are exhausted?'. Read-only.",
        input: ListCampaignLeadsShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["campaigns leads"],
      example: "ringee campaigns leads <campaignId> --status pending",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const addCampaignLeads = defineOperation({
  id: "campaigns.leads.add",
  matrixId: "CP-5",
  resource: "Campaigns",
  name: "Add leads",
  title: "Add campaign leads",
  summary:
    "Add leads to a campaign (contacts reused by phone; duplicates skipped). Org admins only.",
  service: "CampaignService.addLeadsManually",
  policy: {
    workspace: "organization",
    authority: "admin",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "natural",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "POST", path: "/v1/campaigns/:campaignId/leads" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "add_campaign_leads",
        title: "Add campaign leads",
        description:
          "Add leads to a campaign. Each entry creates a Contact (or reuses " +
          "the existing one with the same phone number) and attaches it to " +
          "the campaign. Contacts already in the campaign are skipped, never " +
          "duplicated. Phone numbers must be E.164. Organization admins " +
          "only. Returns how many contacts were created, leads added and " +
          "duplicates skipped.",
        input: AddCampaignLeadsShape,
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
      commands: ["campaigns add-lead", "campaigns import-leads"],
      example:
        'ringee campaigns add-lead <campaignId> --phone +14155552671 --name "Jane Doe"',
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: true,
    action: "None",
  },
});

export const deleteCampaignLead = defineOperation({
  id: "campaigns.leads.delete",
  matrixId: "CP-6",
  resource: "Campaigns",
  name: "Delete a lead",
  title: "Delete campaign lead",
  summary:
    "Remove a lead from a campaign (its attempts/callbacks go too; the contact stays).",
  service: "CampaignService.deleteLead",
  policy: {
    workspace: "organization",
    authority: "admin",
    memberScoped: false,
    sensitivity: "destructive",
    confirmation: "flag",
    idempotency: "natural",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Public exposure after authority moved into the services (DP-102)",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "delete_campaign_lead",
        title: "Delete campaign lead",
        description:
          "Remove one lead from a campaign. DESTRUCTIVE: the lead's call " +
          "attempts and campaign callbacks go with it (the Contact and its " +
          "call history are preserved). A lead that is currently " +
          "locked/dialing/in a call cannot be removed. Requires " +
          "confirm=true; always read the contact's name and phone back to " +
          "the user first. Organization admins only.",
        input: DeleteCampaignLeadShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["campaigns delete-lead"],
      example: "ringee campaigns delete-lead <campaignId> <leadId> --yes",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: true,
    action: "Service authority enforced (DP-102); Public (P4-B)",
  },
});

export const getCampaignAnalytics = defineOperation({
  id: "campaigns.analytics",
  matrixId: "CP-7",
  resource: "Campaigns",
  name: "Analytics",
  title: "Campaign analytics",
  summary:
    "Attempts, connects, conversions, rates, leads by status, dispositions, agents.",
  service: "OutboundAnalyticsService.getCampaignReport",
  policy: {
    workspace: "organization",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/campaigns/:campaignId/analytics" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "get_campaign_analytics",
        title: "Campaign analytics",
        description:
          "Campaign performance from its dial attempts: total attempts, " +
          "connected calls, conversions, contact/conversion rate, average " +
          "handle time, leads by status and the disposition distribution. " +
          "Optionally the per-agent breakdown and the hourly call-volume " +
          "histogram. Rates are already percentages (0-100). Read-only.",
        input: GetCampaignAnalyticsShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["campaigns analytics"],
      example: "ringee campaigns analytics <campaignId> --agents",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: true,
    action: "None",
  },
});

export const configureCampaigns = defineOperation({
  id: "campaigns.configure",
  matrixId: "CP-8",
  resource: "Campaigns",
  name: "Create / configure / members / retry rules",
  title: "Configure campaigns",
  summary: "Create campaigns and set members, scripts and retry rules.",
  service: "CampaignConfigService.createCampaign",
  serviceNote: "CampaignService and CampaignConfigService own configuration",
  policy: {
    workspace: "organization",
    authority: "admin",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "excluded",
      reason:
        "Admin configuration with many coupled settings; revisit after waves A and B",
    },
    mcp: {
      status: "excluded",
      reason:
        "Admin configuration with many coupled settings; revisit after waves A and B",
    },
    cli: {
      status: "excluded",
      reason:
        "Admin configuration with many coupled settings; revisit after waves A and B",
    },
  },
  parity: {
    status: "Intentionally excluded",
    oneImplementation: true,
    sensitive: false,
    action: "Revisit after waves A-B",
  },
});
