import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import {
  PersonalApiKeyService,
  type ResolvedPersonalApiKey,
} from "@ringee/services";
import type { Request } from "express";
import { readAgentCredential } from "./mcp-auth.guard";

export interface PersonalApiKeyRequest extends Request {
  personalApiKeyAuth: ResolvedPersonalApiKey;
}

/**
 * Authenticates the surfaces that take a personal API key only — the MCP SSE
 * transport and the CLI helpers — sent as `Authorization: Bearer ringee_sk_…`
 * (or `X-Ringee-Api-Key`). The ownership context comes from the stored key and
 * the user's active workspace — never from anything else the client sends.
 * The Streamable HTTP endpoint also takes OAuth: see `McpAuthGuard`.
 */
@Injectable()
export class PersonalApiKeyGuard implements CanActivate {
  constructor(private readonly apiKeys: PersonalApiKeyService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<PersonalApiKeyRequest>();
    const rawKey = readAgentCredential(request)?.value;
    if (!rawKey) {
      context
        .switchToHttp()
        .getResponse()
        .setHeader("WWW-Authenticate", 'Bearer realm="Ringee"');
      throw new UnauthorizedException(
        "Missing API key. Send it as `Authorization: Bearer <key>`.",
      );
    }

    request.personalApiKeyAuth = await this.apiKeys.authenticate(rawKey);
    return true;
  }
}
