// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/platform.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { defineOperation } from "./types";

/** Webhooks, account, credentials and messaging: mostly decisions and exclusions. */

export const webhookSubscriptions = defineOperation({
  id: "webhooks.subscriptions",
  matrixId: "EV-1",
  resource: "Events",
  name: "Webhook subscriptions API",
  title: "Webhook subscriptions",
  summary: "Register and remove webhook subscriptions.",
  service: null,
  serviceNote: "Needs a table and a migration",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-11",
      reason: "Needs a subscriptions table and a hand-applied migration",
    },
    mcp: {
      status: "excluded",
      reason:
        "Webhook management belongs to the integration that receives them",
    },
    cli: {
      status: "excluded",
      reason:
        "Webhook management belongs to the integration that receives them",
    },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Owner decision; proposal exists in the n8n repository",
  },
});

export const webhookDeliveries = defineOperation({
  id: "webhooks.deliveries",
  matrixId: "EV-2",
  resource: "Events",
  name: "Delivery log read",
  title: "Webhook deliveries",
  summary: "Read the delivery log of an integration.",
  service: "CustomIntegrationService.listOutboundDeliveries",
  serviceNote: "Dashboard only",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
    mcp: {
      status: "excluded",
      reason:
        "Webhook management belongs to the integration that receives them",
    },
    cli: {
      status: "excluded",
      reason:
        "Webhook management belongs to the integration that receives them",
    },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Owner decision",
  },
});

export const creditBalance = defineOperation({
  id: "account.balance",
  matrixId: "AC-1",
  resource: "Account",
  name: "Credit balance (read)",
  title: "Credit balance",
  summary: "The workspace's credit balance.",
  service: "CreditService.getBalance",
  serviceNote: "Dashboard only",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason: "Which account figures an integration may read",
    },
    mcp: {
      status: "deferred",
      decision: "D-10",
      reason: "Which account figures an integration may read",
    },
    cli: {
      status: "deferred",
      decision: "D-10",
      reason: "Which account figures an integration may read",
    },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Owner decision",
  },
});

export const accountBilling = defineOperation({
  id: "account.billing",
  matrixId: "AC-2",
  resource: "Account",
  name: "Numbers, caller-ID verification, top-ups, auto-reload, plans",
  title: "Numbers and billing",
  summary: "Numbers, caller-ID verification, top-ups, auto-reload and plans.",
  service: null,
  serviceNote: "Telephony and Stripe services",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "sensitive",
    confirmation: "human",
    idempotency: "none",
    billing: "ringee_credits",
  },
  interfaces: {
    public: {
      status: "excluded",
      reason:
        "Money and regulatory flows (Stripe, number requirements, BILL rules)",
    },
    mcp: {
      status: "excluded",
      reason:
        "Money and regulatory flows (Stripe, number requirements, BILL rules)",
    },
    cli: {
      status: "excluded",
      reason:
        "Money and regulatory flows (Stripe, number requirements, BILL rules)",
    },
  },
  parity: {
    status: "Intentionally excluded",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const accountCredentials = defineOperation({
  id: "account.credentials",
  matrixId: "AC-3",
  resource: "Account",
  name: "Integration keys, personal keys, connectors",
  title: "Credentials",
  summary: "Integration keys, personal keys and connectors.",
  service: null,
  serviceNote: "CustomIntegrationService / PersonalApiKeyService",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "sensitive",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "excluded",
      reason: "Credential management stays in the authenticated dashboard",
    },
    mcp: {
      status: "excluded",
      reason: "Credential management stays in the authenticated dashboard",
    },
    cli: {
      status: "excluded",
      reason: "Credential management stays in the authenticated dashboard",
    },
  },
  parity: {
    status: "Intentionally excluded",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const sendMessage = defineOperation({
  id: "messaging.send",
  matrixId: "MS-1",
  resource: "Messaging",
  name: "Send SMS / WhatsApp",
  title: "Send a message",
  summary: "Send an SMS or WhatsApp message.",
  service: null,
  serviceNote: "Inbox and messaging services",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "sensitive",
    confirmation: "human",
    idempotency: "none",
    billing: "ringee_credits",
  },
  interfaces: {
    public: {
      status: "excluded",
      reason:
        "Messaging cost and consent rules are not modelled for programmable use",
    },
    mcp: {
      status: "excluded",
      reason:
        "Messaging cost and consent rules are not modelled for programmable use",
    },
    cli: {
      status: "excluded",
      reason:
        "Messaging cost and consent rules are not modelled for programmable use",
    },
  },
  parity: {
    status: "Intentionally excluded",
    oneImplementation: true,
    sensitive: false,
    action: "Revisit with an explicit decision",
  },
});
