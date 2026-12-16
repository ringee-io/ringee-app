import type { Provider } from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import { OAuthAccessTokenVerifier } from "../oauth-access-token";
import {
  ClerkOAuthAccessTokenVerifier,
  clerkIssuerFromPublishableKey,
} from "./clerk-oauth-access-token.verifier";

/**
 * The MCP endpoint's token verifier: the Clerk instance this deployment signs
 * users in with is its authorization server (MCP-010). Built without network
 * access, so every app that loads the auth module can construct it.
 */
export const oauthAccessTokenVerifierProvider: Provider = {
  provide: OAuthAccessTokenVerifier,
  useFactory: () =>
    new ClerkOAuthAccessTokenVerifier({
      issuer:
        apiConfiguration.MCP_OAUTH_ISSUER?.trim() ||
        clerkIssuerFromPublishableKey(apiConfiguration.CLERK_PUBLISHABLE_KEY),
      secretKey: apiConfiguration.CLERK_SECRET_KEY ?? null,
    }),
};
