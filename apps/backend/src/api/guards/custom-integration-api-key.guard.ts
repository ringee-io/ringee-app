import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import {
  fromIntegrationKey,
  type ExecutionContext as RequestExecutionContext,
} from "@ringee/platform";
import {
  CustomIntegrationAuthService,
  type ResolvedApiKey,
} from "@ringee/services";
import type { Request } from "express";

const API_KEY_HEADER = "x-ringee-api-key";
const BEARER_PREFIX = "bearer ";

export interface CustomIntegrationApiRequest extends Request {
  customIntegrationAuth: ResolvedApiKey;
  /**
   * The same principal as an execution context (DP-201): the integration
   * acting on its stored workspace. Handlers keep passing
   * `customIntegrationAuth.ctx` to existing services.
   */
  executionContext: RequestExecutionContext;
}

/**
 * Authenticates the server-to-server public API with the secret issued for a
 * Custom Integration. The resolved ownership context comes only from the
 * stored integration; no workspace identity supplied by the client is used.
 */
@Injectable()
export class CustomIntegrationApiKeyGuard implements CanActivate {
  constructor(private readonly auth: CustomIntegrationAuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<CustomIntegrationApiRequest>();
    const apiKey = this.readApiKey(request);

    const resolved = await this.auth.resolveApiKey(apiKey);
    request.customIntegrationAuth = resolved;
    request.executionContext = fromIntegrationKey({
      integrationId: resolved.integration.id,
      userId: resolved.ctx.userId,
      organizationId: resolved.ctx.organizationId ?? null,
    });
    return true;
  }

  private readApiKey(request: Request): string | undefined {
    const customHeader = this.singleHeader(request.headers[API_KEY_HEADER]);
    const authorization = this.singleHeader(request.headers.authorization);

    if (customHeader && authorization) {
      throw new UnauthorizedException(
        "Send the API key in either X-Ringee-Api-Key or Authorization, not both",
      );
    }
    if (customHeader) return customHeader;
    if (!authorization) return undefined;

    const value = authorization.trim();
    if (
      value.length <= BEARER_PREFIX.length ||
      value.slice(0, BEARER_PREFIX.length).toLowerCase() !== BEARER_PREFIX
    ) {
      return undefined;
    }

    return value.slice(BEARER_PREFIX.length).trim() || undefined;
  }

  private singleHeader(
    value: string | string[] | undefined,
  ): string | undefined {
    if (Array.isArray(value)) {
      throw new UnauthorizedException(
        "Multiple API key headers are not allowed",
      );
    }
    return value?.trim() || undefined;
  }
}
