import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { CrmOAuthService } from "./crm-oauth.service";

const payload = {
  userId: "test-user",
  organizationId: "test-org",
  scope: "organization",
  provider: "pipedrive",
  nonce: "bound-nonce",
};

function harness(admin: boolean) {
  let remaining = true;
  let connected = false;
  const service = new CrmOAuthService(
    {
      get: () => ({
        exchangeCode: async () => ({ accessToken: "test-token" }),
        getWorkspaceInfo: async () => ({ accountId: "test-pipedrive" }),
      }),
    } as never,
    { decrypt: () => payload } as never,
    {
      compareAndSwap: async () => {
        const previous = remaining;
        remaining = false;
        return previous;
      },
    } as never,
    {
      upsertFromOAuth: async () => {
        connected = true;
        return { id: "test-connection" };
      },
    } as never,
    { isWorkspaceAdmin: async () => admin } as never,
    { findById: async () => ({ blockedAt: null }) } as never,
  );
  return { service, connected: () => connected };
}

describe("CRM OAuth state and authority", () => {
  it("binds PKCE and the selected board to the same single-use state", async () => {
    let saved: Record<string, unknown> | undefined;
    let authorization: Record<string, unknown> | undefined;
    let exchange: Record<string, unknown> | undefined;
    const service = new CrmOAuthService(
      {
        get: () => ({
          requiresPkce: true,
          getAuthorizationUrl: (data: Record<string, unknown>) => {
            authorization = data;
            return "https://provider.test/authorize";
          },
          exchangeCode: async (data: Record<string, unknown>) => {
            exchange = data;
            return { accessToken: "test-access" };
          },
          getWorkspaceInfo: async () => ({ accountId: "test-account" }),
        }),
      } as never,
      {
        encrypt: (data: Record<string, unknown>) => {
          saved = data;
          return "encrypted-state";
        },
        decrypt: () => saved,
      } as never,
      { set: async () => undefined, compareAndSwap: async () => true } as never,
      { upsertFromOAuth: async () => ({ id: "conn" }) } as never,
      { isWorkspaceAdmin: async () => true } as never,
      { findById: async () => ({ blockedAt: null }) } as never,
    );
    const start = await service.createAuthorizationUrl(
      { userId: "user-1", organizationId: "org-1" },
      { provider: "monday", providerMetadata: { contactBoardId: "10" } },
    );
    assert.equal(authorization?.codeVerifier, undefined);
    assert.equal(
      authorization?.codeChallenge,
      createHash("sha256")
        .update(String(saved?.codeVerifier))
        .digest("base64url"),
    );
    await service.handleCallback(
      "monday",
      "code",
      "encrypted-state",
      start.browserBinding,
      {
        contactBoardId: "20",
        issuer: "https://provider.test",
      },
    );
    assert.equal(exchange?.codeVerifier, saved?.codeVerifier);
    assert.deepEqual(exchange?.providerMetadata, {
      contactBoardId: "10",
      issuer: "https://provider.test",
    });
  });

  it("lets only the original browser consume state, exactly once under a concurrent replay", async () => {
    const { service } = harness(true);
    await assert.rejects(
      service.consumeState("state", "different-browser"),
      /not started in this browser/,
    );
    const outcomes = await Promise.allSettled([
      service.consumeState("state", payload.nonce),
      service.consumeState("state", payload.nonce),
    ]);
    assert.equal(
      outcomes.filter((outcome) => outcome.status === "fulfilled").length,
      1,
    );
  });

  it("refuses to persist a connection after the user loses the workspace administrator role", async () => {
    const { service, connected } = harness(false);
    await assert.rejects(
      service.handleCallback("pipedrive", "code", "state", payload.nonce),
      /requires workspace admin access/,
    );
    assert.equal(connected(), false);
  });
});
