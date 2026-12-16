import {
  CHATGPT_APP_CARD_TOOLS,
  CHATGPT_APP_MODEL_GATED_TOOLS,
  CHATGPT_CARD_MIME_TYPE,
  chatgptCardTemplateUri,
  getMcpTool,
} from "../generated/agent-contracts/operations";
import { WIDGET_CSS, WIDGET_JS } from "../generated/chatgpt-widgets";

/**
 * ChatGPT cards on the canonical MCP endpoint (MCP-010): each card tool's
 * Apps SDK metadata and the HTML template its result renders with, built from
 * the card bundle `apps/chatgpt-app` compiles (`pnpm widgets:sync`).
 * Everything here is `openai/*` metadata and `ui://` resources, which other
 * MCP clients ignore; no tool result changes.
 */

/** A card tool's descriptor metadata (Apps SDK `_meta`). */
export interface ChatgptCardTool {
  toolMeta: Record<string, unknown>;
  /** The template its result renders with, when its operation has a card. */
  templateUri: string | null;
}

export interface ChatgptCardTemplate {
  component: string;
  uri: string;
  description: string | undefined;
}

const CARD_TOOLS = new Set(CHATGPT_APP_CARD_TOOLS);
const MODEL_GATED = new Set(CHATGPT_APP_MODEL_GATED_TOOLS);

export function chatgptCardTool(toolName: string): ChatgptCardTool | null {
  if (!CARD_TOOLS.has(toolName)) return null;
  const entry = getMcpTool(toolName);
  if (!entry) return null;
  const title = entry.operation.title || toolName;
  const component = entry.operation.ui?.component;
  const templateUri = component ? chatgptCardTemplateUri(component) : null;
  return {
    templateUri,
    toolMeta: {
      "openai/toolInvocation/invoking": `${title}…`,
      "openai/toolInvocation/invoked": `${title} done`,
      ...(templateUri ? { "openai/outputTemplate": templateUri } : {}),
      // A click on a card is the person's intent, so it may call the tool
      // directly — except credit-spending and destructive ones, whose
      // confirmation runs through the model.
      ...(MODEL_GATED.has(toolName) ? {} : { "openai/widgetAccessible": true }),
    },
  };
}

/** One template per card component the card tools use. */
export function chatgptCardTemplates(): ChatgptCardTemplate[] {
  const byComponent = new Map<string, ChatgptCardTemplate>();
  for (const toolName of CHATGPT_APP_CARD_TOOLS) {
    const entry = getMcpTool(toolName);
    const component = entry?.operation.ui?.component;
    if (!entry || !component || byComponent.has(component)) continue;
    byComponent.set(component, {
      component,
      uri: chatgptCardTemplateUri(component),
      description: entry.operation.summary,
    });
  }
  return [...byComponent.values()];
}

export const CHATGPT_CARD_TEMPLATE_MIME_TYPE = CHATGPT_CARD_MIME_TYPE;

const html = new Map<string, string>();

/**
 * The self-contained HTML ChatGPT renders in its iframe: the bundle inlined,
 * the component chosen by `data-component`. Component names come from the
 * catalog, never from a request.
 */
export function chatgptCardHtml(component: string): string {
  const cached = html.get(component);
  if (cached) return cached;
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(component)) {
    throw new Error(`Not a card component name: ${component}`);
  }
  // `</` would end the inline element early; escape it inside the bundle.
  const js = WIDGET_JS.replace(/<\/(script)/gi, "<\\/$1");
  const css = WIDGET_CSS.replace(/<\/(style)/gi, "<\\/$1");
  const page = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>${css}</style>
  </head>
  <body>
    <div id="ringee-root" data-component="${component}"></div>
    <script type="module">${js}</script>
  </body>
</html>`;
  html.set(component, page);
  return page;
}
