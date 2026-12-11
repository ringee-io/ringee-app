// GENERATED FILE — do not edit.
// Source: packages/agent/src/schemas/workspaces.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { z } from "zod";

/**
 * Workspace tool inputs (personal ⇆ organization scope).
 *
 * Each `…Shape` is the input the MCP server registers for one tool (DP-203):
 * the backend compiles a generated copy of this file, so the JSON Schema MCP
 * clients receive comes from here. The CLI and the ChatGPT app validate with
 * the `…Schema` object built from the same shape. Changing a shape changes the
 * published MCP contract: add, never rename or tighten
 * (docs/developer-platform/COMPATIBILITY.md).
 */

export const ListWorkspacesShape = {};

export const SwitchWorkspaceShape = {
  workspaceId: z
    .string()
    .min(1)
    .max(100)
    .describe(
      "Which workspace to operate in. Pass the literal 'personal' for your own " +
        "account, or an organization id from list_workspaces (an exact " +
        "organization name also works). Applies to all subsequent actions.",
    ),
};

export const ListWorkspacesSchema = z.object(ListWorkspacesShape);
export const SwitchWorkspaceSchema = z.object(SwitchWorkspaceShape);

export type ListWorkspacesInput = z.infer<typeof ListWorkspacesSchema>;
export type SwitchWorkspaceInput = z.infer<typeof SwitchWorkspaceSchema>;
