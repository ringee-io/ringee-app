import { Injectable } from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import {
  canonicalResource,
  protectedResourceMetadataUrl,
} from "@ringee/platform";
import { McpAccessService } from "@ringee/services";

/** Identity scopes only: access to Ringee comes from the person's consent. */
const DEFAULT_SCOPES = ["openid", "profile", "email"];
/**
 * Refresh tokens are the authorization server's business; MCP servers do not
 * advertise `offline_access` (MCP 2026-07-28). Clerk grants it regardless.
 */
const NEVER_ADVERTISED = new Set(["offline_access"]);

function list(value: string | undefined): string[] {
  return (value ?? "").split(/[\s,]+/).filter(Boolean);
}

/**
 * What the MCP endpoints publish about OAuth (RFC 9728 protected-resource
 * metadata) and how they challenge a request without a usable credential
 * (RFC 6750, MCP authorization) — MCP-010. Clerk is the authorization server;
 * every value here can be derived from the existing configuration.
 */
@Injectable()
export class McpOAuthMetadata {
  constructor(private readonly access: McpAccessService) {}

  private get base(): string {
    return (apiConfiguration.BACKEND_URL || "").replace(/\/+$/, "");
  }

  /** The canonical MCP endpoint: the resource its access tokens must name. */
  get resource(): string {
    return canonicalResource(`${this.base}/api/mcp`) ?? `${this.base}/api/mcp`;
  }

  /**
   * The endpoint Claude's Connectors Directory lists (MCP-011): a resource of
   * its own, so a token issued for one endpoint is refused on the other.
   */
  get directoryResource(): string {
    return `${this.resource}/directory`;
  }

  get authorizationServers(): string[] {
    const configured = list(apiConfiguration.MCP_OAUTH_AUTHORIZATION_SERVERS);
    if (configured.length) {
      return configured.map((server) => server.replace(/\/+$/, ""));
    }
    const issuer = this.access.oauthIssuer;
    return issuer ? [issuer] : [];
  }

  get scopes(): string[] {
    const configured = list(apiConfiguration.MCP_OAUTH_SCOPES);
    return (configured.length ? configured : DEFAULT_SCOPES).filter(
      (scope) => !NEVER_ADVERTISED.has(scope),
    );
  }

  /** Whether clients are offered OAuth sign-in at all. */
  get oauthOffered(): boolean {
    return this.authorizationServers.length > 0;
  }

  metadataUrl(resource: string): string {
    return protectedResourceMetadataUrl(resource);
  }

  /** The protected-resource metadata document for `resource` (RFC 9728 §2). */
  document(resource: string) {
    return {
      resource,
      authorization_servers: this.authorizationServers,
      scopes_supported: this.scopes,
      bearer_methods_supported: ["header"],
      resource_name: "Ringee",
    };
  }

  /**
   * The `WWW-Authenticate` value of a 401 on `resource`. `refused` is set when
   * a credential was presented and refused: `error="invalid_token"` tells an
   * OAuth client to refresh or re-authorize, not to start over.
   *
   * A null `resource` challenges without pointing anywhere to sign in.
   */
  challenge(resource: string | null, refused?: string): string {
    const params = ['realm="Ringee"'];
    if (this.oauthOffered && resource) {
      params.push(
        `resource_metadata="${this.metadataUrl(resource)}"`,
        `scope="${this.scopes.join(" ")}"`,
      );
    }
    if (refused !== undefined) {
      params.push('error="invalid_token"');
      const description = refused.replace(/["\\\r\n]/g, "").slice(0, 200);
      if (description) params.push(`error_description="${description}"`);
    }
    return `Bearer ${params.join(", ")}`;
  }
}
