import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { inferTransport, type RingeeTransport } from "../config.js";

export interface RingeeMcpClientOptions {
  /** Full MCP endpoint URL (see config.buildApiKeyMcpUrl / buildMcpUrl). */
  url: string;
  /** Defaults to what the URL looks like: `/sse` → SSE, else Streamable HTTP. */
  transport?: RingeeTransport;
  /** Optional bearer token sent on every request. */
  apiKey?: string;
  clientName?: string;
  clientVersion?: string;
  /** Extra headers merged into both the SSE stream and POST messages. */
  headers?: Record<string, string>;
  /**
   * The fetch every request goes through (both transports, the SSE stream
   * included); the headers above are still added. Lets a caller observe HTTP
   * statuses the SDK does not surface on its errors.
   */
  fetch?: typeof fetch;
  /** Treat legacy Ringee `ok: false` payloads as refusals. */
  detectLegacyRefusals?: boolean;
}

export interface McpToolResult {
  /**
   * The tool's structured result when the server sends one, else the parsed
   * JSON text, else the raw string.
   */
  data: unknown;
  /** Raw text content blocks the tool returned. */
  rawText: string;
  isError: boolean;
  /** The server returned `ok: false` without a protocol error flag. */
  legacyRefusal?: true;
}

export class RingeeMcpError extends Error {
  constructor(
    message: string,
    readonly tool?: string,
    readonly raw?: unknown,
    readonly legacyRefusal?: true,
  ) {
    super(message);
    this.name = "RingeeMcpError";
  }
}

/**
 * Thin transport wrapper around the official MCP SDK client. It connects to the
 * Ringee backend's SSE MCP endpoint and forwards tool calls. It holds NO
 * domain logic — it only moves requests/results across the wire.
 */
export class RingeeMcpClient {
  private client: Client | null = null;
  private connecting: Promise<void> | null = null;
  /** Abandons the connection being established, if any (see `close`). */
  private abortConnect: ((reason: Error) => void) | null = null;

  constructor(private readonly opts: RingeeMcpClientOptions) {
    if (!opts.url) {
      throw new RingeeMcpError("RingeeMcpClient requires a url.");
    }
  }

  get url(): string {
    return this.opts.url;
  }

  private buildHeaders(): Record<string, string> | undefined {
    const headers: Record<string, string> = { ...(this.opts.headers ?? {}) };
    if (this.opts.apiKey) {
      headers.Authorization = `Bearer ${this.opts.apiKey}`;
    }
    return Object.keys(headers).length ? headers : undefined;
  }

  async connect(): Promise<void> {
    if (this.client) return;
    if (this.connecting) return this.connecting;

    this.connecting = (async () => {
      const headers = this.buildHeaders();
      const transportKind =
        this.opts.transport ?? inferTransport(this.opts.url);
      const customFetch = this.opts.fetch;
      const baseFetch = customFetch ?? fetch;
      const transport =
        transportKind === "streamable-http"
          ? new StreamableHTTPClientTransport(new URL(this.opts.url), {
              requestInit: headers ? { headers } : undefined,
              ...(customFetch ? { fetch: customFetch } : {}),
            })
          : new SSEClientTransport(new URL(this.opts.url), {
              // Auth header on the SSE GET stream.
              eventSourceInit: headers
                ? {
                    fetch: (
                      input: string | URL | Request,
                      init?: RequestInit,
                    ) =>
                      baseFetch(input, {
                        ...init,
                        headers: { ...init?.headers, ...headers },
                      }),
                  }
                : undefined,
              // Auth header on the POST /messages calls.
              requestInit: headers ? { headers } : undefined,
              ...(customFetch ? { fetch: customFetch } : {}),
            });

      const client = new Client({
        name: this.opts.clientName ?? "ringee-agent",
        version: this.opts.clientVersion ?? "0.1.0",
      });

      // `close()` while connecting must not wait for the server: it rejects
      // this race and closes the transport, which drops the request in flight.
      const abandoned = new Promise<never>((_, reject) => {
        this.abortConnect = reject;
      });
      try {
        await Promise.race([client.connect(transport), abandoned]);
      } catch (error) {
        await transport.close().catch(() => undefined);
        throw error;
      } finally {
        this.abortConnect = null;
      }
      this.client = client;
    })();

    try {
      await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  async listTools(): Promise<Array<{ name: string; description?: string }>> {
    await this.connect();
    const res = await this.client!.listTools();
    return res.tools.map((t) => ({ name: t.name, description: t.description }));
  }

  /** Find a server-advertised tool and its hints, including on later pages. */
  async findTool(name: string): Promise<Tool | undefined> {
    await this.connect();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await this.client!.listTools({ cursor });
      const tool = page.tools.find((tool) => tool.name === name);
      if (tool) return tool;
      cursor = page.nextCursor;
      if (cursor !== undefined) {
        if (cursors.has(cursor))
          throw new RingeeMcpError(
            "The server repeated an MCP tool list cursor.",
          );
        cursors.add(cursor);
      }
    } while (cursor !== undefined);
    return undefined;
  }

  /**
   * Call an MCP tool by its backend name and parse the result. The Ringee MCP
   * tools return a single text block of JSON; we parse it when possible.
   */
  async callTool(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<McpToolResult> {
    await this.connect();

    const res = (await this.client!.callTool({
      name,
      arguments: args,
    })) as {
      content?: Array<{ type: string; text?: string }>;
      structuredContent?: unknown;
      isError?: boolean;
    };

    const rawText = (res.content ?? [])
      .filter((c) => c.type === "text" && typeof c.text === "string")
      .map((c) => c.text as string)
      .join("\n");

    // Servers that send structured results (Ringee since DP-204) carry the
    // same JSON the text block does; older ones only send the text.
    let data: unknown = rawText;
    if (res.structuredContent && typeof res.structuredContent === "object") {
      data = res.structuredContent;
    } else {
      try {
        data = JSON.parse(rawText);
      } catch {
        /* not JSON — keep the raw string */
      }
    }

    const legacyRefusal =
      !res.isError &&
      this.opts.detectLegacyRefusals &&
      data !== null &&
      typeof data === "object" &&
      "ok" in data &&
      data.ok === false;
    return {
      data,
      rawText,
      isError: Boolean(res.isError || legacyRefusal),
      ...(legacyRefusal ? { legacyRefusal: true } : {}),
    };
  }

  async close(): Promise<void> {
    const pending = this.connecting;
    if (pending) {
      // Still connecting: give up on it now rather than when the server
      // answers, and return only once that attempt has let go of its
      // transport, so a `connect()` right after this starts afresh.
      this.abortConnect?.(
        new RingeeMcpError(
          "The connection was closed before it was established.",
        ),
      );
      await pending.catch(() => undefined);
      if (this.connecting === pending) this.connecting = null;
    }
    if (this.client) {
      await this.client.close().catch(() => undefined);
      this.client = null;
    }
  }
}
