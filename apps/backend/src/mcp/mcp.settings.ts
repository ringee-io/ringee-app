// @ts-ignore
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ExecutionContext, OwnershipContext } from "@ringee/platform";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import { McpFunc } from "./mcp.func";
import {
  CHATGPT_CARD_TEMPLATE_MIME_TYPE,
  chatgptCardHtml,
  chatgptCardTemplates,
  chatgptCardTool,
} from "./mcp.chatgpt-cards";
import { surfaceContent, type McpSurface } from "./mcp.directory";
import { McpToolsRepository } from "./mcp.tools.repository";
import { HttpException } from "@nestjs/common";
import {
  MCP_TOOLS,
  type OperationPolicy,
} from "../generated/agent-contracts/operations";

dayjs.extend(utc);

const SERVER_NAME = "Ringee";
const SERVER_VERSION = "2.0.0";

const baseInstructions = `
You are connected to Ringee — a VoIP platform for international calling, contact
management, outbound campaigns, callbacks, meetings and call analytics. Use the
available tools to read and act on the authenticated user's data.

Guidelines
- Resolve contacts with search_contacts before creating a callback or scheduling a
  meeting. Use IDs returned by Ringee tools.
- Supply phone numbers in E.164 format (e.g. +14155552671).
- Dates and times must be ISO-8601 with timezone offset (e.g.
   2026-05-23T14:30:00-04:00). All datetimes are interpreted as absolute.
- Start a call only when the user clearly asks for it in the current turn.
  Look up the configured AI voice agent before asking for confirmation.
- log_call_outcome requires the callId of an existing call. To record one of the
  workspace's own dispositions, take its id from list_dispositions and pass
  it as dispositionId. Ringee records the corresponding canonical outcome.
  You can also pass a canonical outcome directly.
- create_call_session returns a joinUrl. Share that URL exactly as given. The
  link carries a token shown once. Use get_call_session to check status
  afterwards.
- update_call_session can replace the contact queue only before the first
   call. Pass campaignId=null to detach a session from its campaign.
- delete_call_session revokes the magic link immediately and preserves history.
- Before updating or deleting a contact, resolve the target with search_contacts
  or get_contact and ask the user to identify or approve the target.
- search_leads returns a jobId. Pass it and the selected candidate IDs to
  reveal_lead or import_leads_as_contacts.
- Every read and write is scoped to the active workspace (personal or one
  organization). Use list_workspaces to see the options and switch_workspace
  to change it. Switch to the workspace the user requested before running
  the action.
- Pass CallOutcome values to find_contacts_by_outcome
  (e.g. sale, interested, meeting_booked) to find contacts who converted or
  engaged. Use match="last" to look only at each contact's most recent call.
- list_calls returns the direction, status, timing, duration, outcome/note, transcription
  and the recording URL when present. Filter by contactId (resolve it with
  search_contacts first), outcome, status, campaign or a date range.
- Campaign tools run in an organization workspace. Resolve campaignId with
  list_campaigns. Explain that delete_campaign_lead removes the lead's call
  attempts and campaign callbacks, and read the lead's name and phone back to
  the user before asking for confirmation.
- Where a campaignId filter accepts 'none', use it to report calls made
  outside campaigns.
- get_call_analytics returns the same numbers as the Ringee dashboard
  overview. Report rates (answerRate, conversionRate, meetingRate,
  positiveOutcomeRate, contactRate) as the percentages returned (0–100).
- get_day_activity reports one calendar day. Pass utcOffset (e.g. -04:00) so
  relative dates match the user's local day. The default is UTC.
- Use add_to_dnc as soon as someone asks not to be contacted. Before
  remove_from_dnc, explain that the number becomes callable again and get an
  explicit request for that number.
- AI pipeline results cover one context. Use a single campaign, the
  organization's calls outside campaigns or personal calls. Start from
  list_ai_pipelines.
- When a client shows a tool result as an interactive card (ChatGPT), do not
  restate the fields the card already shows. Reply with one short sentence: a
  confirmation or the next step.
- Keep responses concise and action-oriented.
`.trim();

const catalogInstructionsFor = (served?: ReadonlySet<string>) => {
  const toolsWith = (matches: (policy: OperationPolicy) => boolean) =>
    MCP_TOOLS.filter(({ operation }) => matches(operation.policy))
      .map(({ tool }) => tool.name)
      .filter((name) => !served || served.has(name))
      .join(", ");

  return [
    [
      toolsWith((policy) => policy.confirmation === "human"),
      "Explain what will happen and get explicit human confirmation first.",
    ],
    [
      toolsWith((policy) => policy.confirmation === "flag"),
      "Get explicit human confirmation before passing confirm=true.",
    ],
    [
      toolsWith((policy) => policy.confirmation === "double"),
      "Read the stored phone number back to the user, get an explicit yes, then pass confirm=true and the matching confirmPhoneNumber.",
    ],
    [
      toolsWith((policy) => policy.billing === "ringee_credits"),
      "These tools spend workspace Ringee credits. Explain the charge before asking for confirmation.",
    ],
    [
      toolsWith((policy) => policy.billing === "provider_credits"),
      "These tools spend the connected enrichment provider's credits. Explain the charge before asking for confirmation.",
    ],
    [
      toolsWith((policy) => policy.billing === "provider_allowance"),
      "These tools may draw on the connected enrichment provider's allowance.",
    ],
    [
      toolsWith((policy) => policy.authority === "admin"),
      "In an organization, only admins can run these tools.",
    ],
  ]
    .filter(([tools]) => tools)
    .map(
      ([tools, instruction]) => `- ${instruction} Tools covered are ${tools}.`,
    )
    .join("\n");
};

const catalogInstructions = catalogInstructionsFor();

function buildInstructions(
  ctx: OwnershipContext,
  surface?: McpSurface,
): string {
  const date = dayjs().utc().toISOString();
  return (
    (surface?.instructions ?? baseInstructions) +
    `\n\nCatalog policies\n${surface ? catalogInstructionsFor(surface.tools) : catalogInstructions}\n\nUTC Current Date: ${date}` +
    `\n\nSession:\n- userId: ${ctx.userId}` +
    (ctx.organizationId
      ? `\n- organizationId: ${ctx.organizationId}`
      : "\n- mode: freelancer (no organization)")
  );
}

/** Told about every tool call, for usage measurement. Must not throw. */
export interface McpToolObserver {
  onToolCall(toolName: string, success: boolean, durationMs: number): void;
}

const noopJsonSchemaValidator = {
  getValidator: () => (input: unknown) => ({
    valid: true,
    data: input,
    errorMessage: undefined,
  }),
} as never;

/** Domain refusals keep their JSON text contract and also fail at protocol level. */
function isRefusal(content: Array<{ type: string; text?: string }>): boolean {
  return content.some((block) => {
    if (block.type !== "text" || !block.text) return false;
    try {
      const value: unknown = JSON.parse(block.text);
      return (
        !!value &&
        typeof value === "object" &&
        "ok" in value &&
        value.ok === false
      );
    } catch {
      return false;
    }
  });
}

/**
 * The JSON object a tool's single text block carries, as `structuredContent`
 * (DP-204): clients that read structured results get exactly what the text
 * says, and the text itself stays byte-for-byte what it was. Null when the
 * text is not one JSON object.
 */
function structuredOf(
  content: Array<{ type: string; text?: string }>,
): Record<string, unknown> | null {
  if (content.length !== 1) return null;
  const [block] = content;
  if (block?.type !== "text" || !block.text) return null;
  try {
    const value: unknown = JSON.parse(block.text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function exceptionContent(error: HttpException) {
  const response = error.getResponse();
  const body =
    typeof response === "object" ? (response as Record<string, unknown>) : {};
  const message = body.message ?? response;
  const codes: Record<number, string> = {
    400: "validation_failed",
    401: "unauthorized",
    402: "insufficient_credits",
    403: "forbidden",
    404: "not_found",
    409: "conflict",
    422: "validation_failed",
    429: "rate_limited",
    503: "unavailable",
  };
  return [
    {
      type: "text" as const,
      text: JSON.stringify(
        {
          ok: false,
          error: Array.isArray(message) ? message.join("; ") : String(message),
          code:
            typeof body.code === "string"
              ? body.code
              : (codes[error.getStatus()] ?? "operation_failed"),
        },
        null,
        2,
      ),
    },
  ];
}

export class McpSettings {
  /**
   * `ctx` may be a function: a long-lived SSE session passes one so every tool
   * call runs in the session's current workspace, which can change after a
   * `switch_workspace`.
   *
   * `execution` gives each tool call its execution context (DP-201) as a third
   * argument, `handler(ctx, input, execution)`. Contact handlers pass it to
   * ContactService. Other handlers use the first argument for ownership.
   *
   * `surface` narrows the server to what one endpoint serves (MCP-011); without
   * it the server is the whole catalog.
   */
  static build(
    ctx: OwnershipContext | (() => OwnershipContext),
    func: McpFunc,
    tools: McpToolsRepository,
    observer?: McpToolObserver,
    execution?: () => ExecutionContext | undefined,
    surface?: McpSurface,
  ): McpServer {
    const currentCtx = typeof ctx === "function" ? ctx : () => ctx;
    const server = new McpServer(
      { name: SERVER_NAME, version: SERVER_VERSION },
      {
        instructions: buildInstructions(currentCtx(), surface),
        // Bypass the SDK's default Ajv-backed validator. The default loads
        // ajv-formats which crashes in our ESM/CJS interop. We don't use
        // elicitation, so an accept-all validator is safe here.
        jsonSchemaValidator: noopJsonSchemaValidator,
      },
    );

    // ChatGPT card templates (MCP-010). Other clients ignore `ui://` resources.
    for (const template of surface ? [] : chatgptCardTemplates()) {
      server.registerResource(
        template.component,
        template.uri,
        {
          title: template.component,
          mimeType: CHATGPT_CARD_TEMPLATE_MIME_TYPE,
          _meta: {
            "openai/widgetPrefersBorder": true,
            ...(template.description
              ? { "openai/widgetDescription": template.description }
              : {}),
          },
        },
        async () => ({
          contents: [
            {
              uri: template.uri,
              mimeType: CHATGPT_CARD_TEMPLATE_MIME_TYPE,
              text: chatgptCardHtml(template.component),
            },
          ],
        }),
      );
    }

    for (const entry of tools.getEntries()) {
      const { toolName, zod } = entry.data;
      if (surface && !surface.tools.has(toolName)) continue;
      const annotations = surface?.destructive.has(toolName)
        ? { ...entry.data.annotations, destructiveHint: true }
        : entry.data.annotations;
      const description =
        surface?.descriptions[toolName] ?? entry.data.description;
      const run = surface?.runs[toolName];
      const card = surface ? null : chatgptCardTool(toolName);
      const resultMeta = card?.templateUri
        ? { _meta: { "openai/outputTemplate": card.templateUri } }
        : {};

      const handler = async (input: Record<string, unknown>) => {
        const startedAt = Date.now();
        try {
          const produced = run
            ? await run(func, currentCtx(), input, execution?.())
            : await (func as unknown as Record<string, Function>)[
                entry.func as string
              ].call(func, currentCtx(), input, execution?.());
          const result = surface
            ? surfaceContent(surface, toolName, produced)
            : produced;
          const refused = isRefusal(result);
          observer?.onToolCall(toolName, !refused, Date.now() - startedAt);
          const structured = structuredOf(result);
          return {
            content: result,
            ...(structured ? { structuredContent: structured } : {}),
            ...(refused ? { isError: true } : {}),
            ...resultMeta,
          };
        } catch (err) {
          observer?.onToolCall(toolName, false, Date.now() - startedAt);
          if (err instanceof HttpException) {
            const content = exceptionContent(err);
            const structured = structuredOf(content);
            return {
              content,
              ...(structured ? { structuredContent: structured } : {}),
              isError: true,
            };
          }
          throw err;
        }
      };

      if (zod || card) {
        // `registerTool` is the only registration that takes `_meta`. Without
        // an input schema it publishes the same empty object schema as `tool`.
        server.registerTool(
          toolName,
          {
            description: description ?? `Ringee tool: ${toolName}`,
            ...(zod ? { inputSchema: zod } : {}),
            ...(annotations ? { annotations } : {}),
            ...(card ? { _meta: card.toolMeta } : {}),
          },
          handler as never,
        );
      } else if (annotations) {
        server.tool(
          toolName,
          description ?? `Ringee tool: ${toolName}`,
          annotations as never,
          handler as never,
        );
      } else {
        server.tool(
          toolName,
          description ?? `Ringee tool: ${toolName}`,
          handler as never,
        );
      }
    }

    return server;
  }
}
