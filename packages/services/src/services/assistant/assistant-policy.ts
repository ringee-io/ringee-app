import type { ExecutionContext } from "@ringee/platform";
import type { AssistantTool, AssistantToolInput } from "./assistant.types";

/**
 * Who may use which operation, and which ones wait for a person (MCP-012).
 *
 * The catalog's policy decides; the owning service checks again when it runs.
 * Nothing here trusts the model: it is offered only what the role allows, and
 * asking for anything else is refused the same way.
 */

/** Making a campaign active places real calls, whatever the catalog asks for. */
const CAMPAIGN_STATUS_TOOL = "update_campaign_status";

export function mayUse(
  tool: AssistantTool,
  execution: Pick<ExecutionContext, "organizationId" | "authority">,
  workspace: { voiceAgents: boolean },
): boolean {
  if (tool.policy.workspace === "organization" && !execution.organizationId)
    return false;
  if (
    tool.policy.authority === "admin" &&
    execution.authority !== "admin" &&
    execution.authority !== "owner"
  )
    return false;
  return workspace.voiceAgents || !tool.voiceAgents;
}

/**
 * Whether it waits for the person's approval: what the catalog confirms in any
 * way, what spends credit, what deletes or calls off, and anything whose input
 * carries a `confirm` flag — a `true` written by the model is not an approval.
 */
export function needsApproval(
  tool: AssistantTool,
  input: AssistantToolInput,
): boolean {
  return (
    tool.policy.confirmation !== "none" ||
    tool.policy.billing !== "none" ||
    tool.destructive ||
    tool.takesConfirmFlag ||
    (tool.name === CAMPAIGN_STATUS_TOOL && input.status === "active")
  );
}

/** The input without the flag only a person's approval may set. */
export function withoutConfirm(input: AssistantToolInput): AssistantToolInput {
  const { confirm: _confirm, ...rest } = input;
  return rest;
}
