// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/index.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { getCallAnalytics, getDayActivity } from "./analytics";
import {
  createCallSession,
  getCallSession,
  listCallSessions,
  revokeCallSession,
  updateCallSession,
} from "./call-sessions";
import {
  cancelCallback,
  completeCallback,
  createCallback,
  listCallbacks,
  rescheduleCallback,
} from "./callbacks";
import {
  dialerLink,
  getCall,
  getRecording,
  hangUpCall,
  listCalls,
  listDispositions,
  logCallOutcome,
  shareCall,
} from "./calls";
import {
  addCampaignLeads,
  configureCampaigns,
  deleteCampaignLead,
  getCampaign,
  getCampaignAnalytics,
  listCampaignLeads,
  listCampaigns,
  updateCampaignStatus,
} from "./campaigns";
import {
  addContactNote,
  createContact,
  deleteContact,
  findContactsByOutcome,
  getContact,
  getContactActivity,
  importContactsCsv,
  listTags,
  manageContactLists,
  manageTags,
  readContactLists,
  searchContacts,
  updateContact,
  upsertContact,
} from "./contacts";
import { addToDnc, checkDnc, listDnc, removeFromDnc } from "./dnc";
import { importLeads, revealLead, searchLeads } from "./leads";
import {
  listMeetings,
  meetingAvailability,
  scheduleMeeting,
  updateMeeting,
} from "./meetings";
import {
  actOnPendingActions,
  getAiPipelineResults,
  listAiPipelines,
} from "./pipelines";
import {
  accountBilling,
  accountCredentials,
  creditBalance,
  sendMessage,
  webhookDeliveries,
  webhookSubscriptions,
} from "./platform";
import { mcpToolOf, type McpToolDefinition, type Operation } from "./types";
import {
  cancelVoiceAgentCall,
  configureVoiceAgents,
  createQualificationAgent,
  getVoiceAgent,
  getVoiceAgentCall,
  listCallerNumbers,
  listQualifications,
  listQualificationTemplates,
  listVoiceAgentCalls,
  listVoiceAgents,
  simulateQualification,
  startVoiceAgentCall,
  updateQualificationAgent,
} from "./voice-agents";
import {
  getCapabilities,
  listWorkspaces,
  switchWorkspace,
  whoAmI,
} from "./workspaces";

export * from "./types";
export * from "./chatgpt-app";
export * from "./claude-directory";

/**
 * Every programmable operation (DP-202), one entry per row of
 * docs/developer-platform/PARITY-MATRIX.md.
 *
 * The operations that own an MCP tool come first, in the order `ringee config
 * tools`, the ChatGPT app and the agent prompts have always listed them
 * (`TOOL_CATALOG` is derived from this order); the rest follow in matrix order.
 * Add an operation here before adding a route, a tool or a command for it.
 */
export const OPERATIONS: readonly Operation[] = [
  // ── With an MCP tool ──────────────────────────────────────────────
  listWorkspaces,
  switchWorkspace,
  searchContacts,
  getContactActivity,
  findContactsByOutcome,
  createContact,
  updateContact,
  deleteContact,
  listCalls,
  listDispositions,
  logCallOutcome,
  createCallback,
  scheduleMeeting,
  createCallSession,
  getCallSession,
  updateCallSession,
  revokeCallSession,
  searchLeads,
  revealLead,
  importLeads,
  listCampaigns,
  getCampaign,
  updateCampaignStatus,
  listCampaignLeads,
  addCampaignLeads,
  deleteCampaignLead,
  getCampaignAnalytics,
  getCallAnalytics,
  getDayActivity,
  listCallbacks,
  listDnc,
  addToDnc,
  removeFromDnc,
  listAiPipelines,
  getAiPipelineResults,
  createQualificationAgent,
  updateQualificationAgent,
  listQualifications,
  listVoiceAgents,
  startVoiceAgentCall,
  cancelVoiceAgentCall,
  getVoiceAgentCall,
  upsertContact,
  addContactNote,
  // ── Without one ───────────────────────────────────────────────────
  whoAmI,
  getCapabilities,
  getContact,
  listTags,
  manageTags,
  importContactsCsv,
  readContactLists,
  manageContactLists,
  getCall,
  getRecording,
  dialerLink,
  shareCall,
  hangUpCall,
  cancelCallback,
  rescheduleCallback,
  completeCallback,
  listMeetings,
  updateMeeting,
  meetingAvailability,
  listCallSessions,
  configureCampaigns,
  checkDnc,
  actOnPendingActions,
  getVoiceAgent,
  listCallerNumbers,
  listVoiceAgentCalls,
  listQualificationTemplates,
  simulateQualification,
  configureVoiceAgents,
  webhookSubscriptions,
  webhookDeliveries,
  creditBalance,
  accountBilling,
  accountCredentials,
  sendMessage,
];

const BY_ID = new Map(OPERATIONS.map((operation) => [operation.id, operation]));

/** The operation with this id, or undefined. */
export function getOperation(id: string): Operation | undefined {
  return BY_ID.get(id);
}

/** The MCP tools, in catalog order, with the operation that owns each. */
type CatalogToolEntry = {
  operation: Operation;
  tool: McpToolDefinition;
};

export const MCP_TOOLS: readonly CatalogToolEntry[] = OPERATIONS.map(
  (operation) => ({
    operation,
    tool: mcpToolOf(operation),
  }),
)
  .filter((entry): entry is CatalogToolEntry => entry.tool !== null)
  .concat(
    OPERATIONS.flatMap((operation) => {
      const binding = operation.interfaces.mcp;
      return binding.status === "available" && "tool" in binding
        ? (binding.additionalTools ?? []).map((tool) => ({ operation, tool }))
        : [];
    }),
  );

const BY_TOOL = new Map(MCP_TOOLS.map((entry) => [entry.tool.name, entry]));

/** The MCP tool with this name and its operation, or undefined. */
export function getMcpTool(
  name: string,
): { operation: Operation; tool: McpToolDefinition } | undefined {
  return BY_TOOL.get(name);
}

/** The order PARITY-MATRIX.md lists resources in. */
export const MATRIX_ORDER = [
  "WS",
  "CT",
  "LS",
  "CL",
  "CB",
  "MT",
  "SS",
  "LD",
  "CP",
  "AN",
  "DN",
  "AP",
  "VA",
  "EV",
  "AC",
  "MS",
] as const;

/** The operations in matrix order: WS-1, WS-2, … MS-1. */
export function operationsInMatrixOrder(): Operation[] {
  const rank = (operation: Operation) => {
    const [prefix, number] = operation.matrixId.split("-");
    return (
      MATRIX_ORDER.indexOf(prefix as (typeof MATRIX_ORDER)[number]) * 1000 +
      Number(number)
    );
  };
  return [...OPERATIONS].sort((a, b) => rank(a) - rank(b));
}
