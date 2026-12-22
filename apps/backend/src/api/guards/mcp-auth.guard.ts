import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import {
  McpAccessService,
  type McpCredential,
  type ResolvedMcpCaller,
} from "@ringee/services";
import type { Request, Response } from "express";
import { McpOAuthMetadata } from "../../mcp/mcp-oauth.metadata";

const API_KEY_HEADER = "x-ringee-api-key";
const BEARER_PREFIX = "bearer ";

export interface McpAuthRequest extends Request {
  mcpCaller: ResolvedMcpCaller;
}

/**
 * The credential an agent request carries: `X-Ringee-Api-Key: <key>` or
 * `Authorization: Bearer <credential>`, never both and never repeated.
 * Undefined when there is none. Shared by every agent-surface guard so the
 * rules cannot drift apart.
 */
export function readAgentCredential(
  request: Request,
): McpCredential | undefined {
  const apiKeyHeader = singleHeader(request.headers[API_KEY_HEADER]);
  const authorization = singleHeader(request.headers.authorization);

  if (apiKeyHeader && authorization) {
    throw new UnauthorizedException(
      "Send the API key in either X-Ringee-Api-Key or Authorization, not both",
    );
  }
  if (apiKeyHeader) return { value: apiKeyHeader, header: "x-ringee-api-key" };
  if (!authorization) return undefined;

  const value = authorization.trim();
  if (
    value.length <= BEARER_PREFIX.length ||
    value.slice(0, BEARER_PREFIX.length).toLowerCase() !== BEARER_PREFIX
  ) {
    return undefined;
  }
  const credential = value.slice(BEARER_PREFIX.length).trim();
  return credential
    ? { value: credential, header: "authorization" }
    : undefined;
}

function singleHeader(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) {
    throw new UnauthorizedException("Multiple API key headers are not allowed");
  }
  return value?.trim() || undefined;
}

/**
 * Authenticates the canonical MCP endpoint (`POST /api/mcp`, MCP-010) with
 * either mechanism: a personal API key or an OAuth 2.1 access token issued
 * for this resource. Which one is decided by the credential's shape alone,
 * and a refused credential is never retried as the other kind.
 *
 * Every 401 carries the challenge OAuth clients discover sign-in from
 * (`resource_metadata`, RFC 9728); API-key clients ignore it.
 */
@Injectable()
export class McpAuthGuard implements CanActivate {
  constructor(
    private readonly access: McpAccessService,
    protected readonly oauth: McpOAuthMetadata,
  ) {}

  /** The resource an OAuth token must have been issued for. */
  protected get resource(): string {
    return this.oauth.resource;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<McpAuthRequest>();
    const response = http.getResponse<Response>();

    let credential: McpCredential | undefined;
    try {
      credential = readAgentCredential(request);
    } catch (error) {
      this.challenge(response, "Malformed credentials.");
      throw error;
    }
    if (!credential) {
      this.challenge(response);
      throw new UnauthorizedException(
        "Missing API key. Send it as `Authorization: Bearer <key>`.",
      );
    }

    try {
      request.mcpCaller = await this.access.authenticate(credential, {
        mustInclude: this.resource,
      });
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        this.challenge(response, messageOf(error));
      }
      throw error;
    }
    return true;
  }

  private challenge(response: Response, refused?: string): void {
    response.setHeader(
      "WWW-Authenticate",
      this.oauth.challenge(this.resource, refused),
    );
  }
}

/** The same proof on the directory endpoint, for its own resource (MCP-011). */
@Injectable()
export class McpDirectoryAuthGuard extends McpAuthGuard {
  protected override get resource(): string {
    return this.oauth.directoryResource;
  }
}

function messageOf(error: UnauthorizedException): string {
  const body = error.getResponse();
  if (typeof body === "string") return body;
  const message = (body as { message?: unknown }).message;
  return typeof message === "string" ? message : "Unauthorized";
}
