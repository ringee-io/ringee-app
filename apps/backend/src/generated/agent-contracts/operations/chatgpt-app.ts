// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/chatgpt-app.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
/**
 * How ChatGPT renders Ringee tool results as cards (OpenAI Apps SDK).
 *
 * One list for every server that speaks to ChatGPT — the canonical MCP endpoint
 * (`apps/backend`, MCP-010) and the ChatGPT app's own server
 * (`apps/chatgpt-app`) — so a card looks and behaves the same through either.
 * A tool's card component is declared on its operation (`ui.component`); this
 * file only says which tools ChatGPT renders and which of them a card's buttons
 * may call directly. Other MCP clients ignore `openai/*` metadata.
 */

/** Tools whose results ChatGPT renders with their operation's card. */
export const CHATGPT_APP_CARD_TOOLS: readonly string[] = [
  "list_workspaces",
  "switch_workspace",
  "search_contacts",
  "get_contact",
  "find_contacts_by_outcome",
  "list_calls",
  "create_contact",
  "update_contact",
  "delete_contact",
  "list_dispositions",
  "log_call_outcome",
  "create_callback",
  "schedule_meeting",
  "create_call_session",
  "update_call_session",
  "get_call_session",
  "delete_call_session",
  "search_leads",
  "reveal_lead",
  "import_leads_as_contacts",
];

/**
 * Card tools a card's buttons may NOT call directly (`openai/widgetAccessible`
 * stays off): they spend credits or are a double-confirmed delete, so they go
 * through the model and their confirmation flow runs (MCP-002, MCP-003).
 *
 * `delete_call_session` stays callable from its card on purpose: the card's
 * Revoke button only arms a confirmation, and the session is revoked on a
 * second, explicit click (`CallSessionCard`), which is the person's own
 * confirmation. A button that revokes on its first click would have to be
 * listed here.
 */
export const CHATGPT_APP_MODEL_GATED_TOOLS: readonly string[] = [
  "delete_contact",
  "reveal_lead",
  "import_leads_as_contacts",
];

/** The resource URI of a card's HTML template. */
export function chatgptCardTemplateUri(component: string): string {
  return `ui://ringee/${component}`;
}

/** The MIME type of a card template (MCP Apps). */
export const CHATGPT_CARD_MIME_TYPE = "text/html;profile=mcp-app";
