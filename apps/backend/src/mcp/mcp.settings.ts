// @ts-ignore
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ExecutionContext, OwnershipContext } from "@ringee/platform";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import { McpFunc } from "./mcp.func";
import { McpToolsRepository } from "./mcp.tools.repository";
import { HttpException } from "@nestjs/common";

dayjs.extend(utc);

const SERVER_NAME = "Ringee";
const SERVER_VERSION = "2.0.0";

const baseInstructions = `
You are connected to Ringee — a VoIP platform for international calling, contact
management, outbound campaigns, callbacks, meetings and call analytics. Use the
available tools to read and act on the authenticated user's data.

Guidelines:
1. Resolve contacts with search_contacts before calling start_call,
   create_callback or schedule_meeting (you need a contactId).
2. Phone numbers must be in E.164 format (e.g. +14155552671).
3. Dates and times must be ISO-8601 with timezone offset (e.g.
   2026-05-23T14:30:00-04:00). All datetimes are interpreted as absolute.
4. start_call sends a push to the user's active devices — it does not place
   the call server-side. If no device is active, ask the user to open Ringee.
5. log_call_outcome requires the callId of an existing call. Use the values
   returned by other tools, never invent ids. To record one of the
   workspace's own dispositions ("Demo booked"), take its id from
   list_dispositions and pass it as dispositionId — the outcome is then the
   canonical one it maps to. A bare outcome still works.
6. create_call_session returns a joinUrl — share that URL exactly as given. The
   raw token is embedded once and cannot be re-fetched; use get_call_session
   to check status afterwards.
7. update_call_session can replace the contact queue only before the first
   call. Pass campaignId=null to detach a session from its campaign.
8. delete_call_session is a revoke: history is preserved, but the magic link
   stops working immediately.
9. create_contact / update_contact require a phoneNumber in E.164. Before
   updating or deleting, always resolve the target with search_contacts or
   get_contact — never act on a contactId the user did not approve.
10. delete_contact is DESTRUCTIVE and double-guarded: pass confirm=true AND
    confirmPhoneNumber equal to the contact's stored phoneNumber. Always
    read the phoneNumber back to the human user and obtain an explicit
    "yes, delete" before calling. Never auto-confirm.
11. search_leads / reveal_lead / import_leads_as_contacts use the user's
    connected enrichment provider (Apollo or Prospeo). search_leads returns
    a jobId; pass it to reveal_lead or import_leads_as_contacts. These actions
    never consume Ringee credits, although search/reveal may consume the
    connected enrichment provider's own allowance.
12. Every read and write is scoped to the ACTIVE workspace (personal or one
    organization). Use list_workspaces to see the options and switch_workspace
    to change it — no re-login needed. If the user asks for their personal vs
    an organization's data, switch first, then run the action.
13. find_contacts_by_outcome is read-only (no credits): pass CallOutcome values
    (e.g. sale, interested, meeting_booked) to find who already converted or
    engaged and learn the real ICP from them. Use match="last" to look only at
    each contact's most recent call.
14. list_calls is read-only (no credits): it returns the FULL detail of each
    call — direction, status, timing, duration, outcome/note, the transcription
    and the recording URL when present. Filter by contactId (resolve it with
    search_contacts first), outcome, status, campaign or a date range. Cost and
    low-level telephony fields are not returned.
15. Campaign tools (list_campaigns, get_campaign, list_campaign_leads,
    add_campaign_leads, delete_campaign_lead, update_campaign_status,
    get_campaign_analytics) only work in an ORGANIZATION workspace — switch
    with switch_workspace first. Reads are open to members; every write and
    delete is organization-admin only. Always resolve the campaignId with
    list_campaigns; never invent one.
16. delete_campaign_lead is DESTRUCTIVE (it drops the lead's call attempts and
    campaign callbacks; the Contact and its call history survive). Pass
    confirm=true only after reading the lead's contact name and phone back to
    the user and getting an explicit yes.
17. Anywhere a campaignId filter is accepted (list_calls, get_call_analytics,
    get_day_activity) the literal 'none' means "calls made OUTSIDE any
    campaign" — the manual dialer, extension, call sessions and SDK. Use it
    when the user asks about non-campaign calling.
18. get_call_analytics returns the same numbers as the Ringee dashboard
    overview. Rates (answerRate, conversionRate, meetingRate,
    positiveOutcomeRate, contactRate) are ALREADY percentages 0-100 — never
    multiply them by 100 again.
19. get_day_activity reports one calendar day. Pass utcOffset (e.g. -04:00) so
    "today"/"yesterday" mean the user's day, not UTC's. Without it the day is
    computed in UTC.
20. add_to_dnc suppresses numbers: every future dial to them is blocked. Use it
    as soon as someone asks not to be contacted. remove_from_dnc undoes that
    and is treated as destructive — require confirm=true and an explicit
    request for that specific number.
21. AI pipeline tools (list_ai_pipelines, get_ai_pipeline_results) are
    read-only and organization-admin only. Results are scoped to ONE context:
    a single campaign, the organization's calls outside campaigns, or (for
    freelancers) personal calls. Start from list_ai_pipelines.
22. Keep responses concise and action-oriented.

UTC Current Date: __CURRENT_DATE__
`.trim();

function buildInstructions(ctx: OwnershipContext): string {
  const date = dayjs().utc().toISOString();
  return (
    baseInstructions.replace("__CURRENT_DATE__", date) +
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
   */
  static build(
    ctx: OwnershipContext | (() => OwnershipContext),
    func: McpFunc,
    tools: McpToolsRepository,
    observer?: McpToolObserver,
    execution?: () => ExecutionContext | undefined,
  ): McpServer {
    const currentCtx = typeof ctx === "function" ? ctx : () => ctx;
    const server = new McpServer(
      { name: SERVER_NAME, version: SERVER_VERSION },
      {
        instructions: buildInstructions(currentCtx()),
        // Bypass the SDK's default Ajv-backed validator. The default loads
        // ajv-formats which crashes in our ESM/CJS interop. We don't use
        // elicitation, so an accept-all validator is safe here.
        jsonSchemaValidator: noopJsonSchemaValidator,
      },
    );

    for (const entry of tools.getEntries()) {
      const { toolName, description, zod, annotations } = entry.data;

      const handler = async (input: Record<string, unknown>) => {
        const startedAt = Date.now();
        try {
          const result = await (func as unknown as Record<string, Function>)[
            entry.func as string
          ].call(func, currentCtx(), input, execution?.());
          const refused = isRefusal(result);
          observer?.onToolCall(toolName, !refused, Date.now() - startedAt);
          const structured = structuredOf(result);
          return {
            content: result,
            ...(structured ? { structuredContent: structured } : {}),
            ...(refused ? { isError: true } : {}),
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

      if (zod) {
        server.registerTool(
          toolName,
          {
            description: description ?? `Ringee tool: ${toolName}`,
            inputSchema: zod,
            ...(annotations ? { annotations } : {}),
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
