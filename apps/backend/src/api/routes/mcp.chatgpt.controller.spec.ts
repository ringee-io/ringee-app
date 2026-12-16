/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { McpChatgptController } from "./mcp.chatgpt.controller";

const CANONICAL = "https://api.example.test/api/mcp";
const CHATGPT_APP = "https://chatgpt.example.test/mcp";

function harness(
  authenticate: (token: string, audience: unknown) => Promise<unknown>,
  appResource: string | null = CHATGPT_APP,
) {
  const calls: unknown[][] = [];
  const authCalls: unknown[][] = [];
  const controller = new McpChatgptController(
    {
      openSseSession: async (...args: unknown[]) => calls.push(args),
      handlePostMessage: async (...args: unknown[]) => calls.push(args),
    } as never,
    {
      authenticateOAuthToken: async (token: string, audience: unknown) => {
        authCalls.push([token, audience]);
        return authenticate(token, audience);
      },
    } as never,
    {
      resource: CANONICAL,
      chatgptAppResources: appResource ? [appResource] : [],
      chatgptAppResource: appResource,
      challenge: (resource: string | null, refused?: string) =>
        `Bearer resource_metadata="${resource}-meta"${refused ? ', error="invalid_token"' : ""}`,
      document: (resource: string) => ({ resource }),
    } as never,
  );
  const headers: Record<string, string> = {};
  const response = {
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
  } as unknown as Response;
  return { controller, calls, authCalls, headers, response };
}

const request = (headers: Record<string, string>) =>
  ({ headers }) as unknown as Request;

const caller = {
  method: "oauth",
  user: { id: "user-1" },
  ctx: { userId: "user-1", organizationId: "org-1" },
  role: "org:member",
  oauth: {
    clientId: "client_chatgpt",
    tokenId: "jti-1",
    scopes: [],
    organizations: null,
  },
};

describe("McpChatgptController (MCP-010)", () => {
  it("opens a session for the token's account, taking only the app's own tokens", async () => {
    const { controller, calls, authCalls, response } = harness(
      async () => caller,
    );
    await controller.sse(
      request({ authorization: "Bearer eyJ.token.sig" }),
      response,
    );
    assert.deepEqual(authCalls, [
      ["eyJ.token.sig", { oneOf: [CHATGPT_APP], orUnbound: true }],
    ]);
    assert.deepEqual(calls, [
      [
        { userId: "user-1", organizationId: "org-1" },
        "/api/mcp/chatgpt/messages",
        response,
        {
          authMethod: "oauth",
          oauthClientId: "client_chatgpt",
          oauthOrganizations: null,
          via: "chatgpt_app",
        },
        "org:member",
      ],
    ]);
  });

  it("challenges a request without a bearer token, an API-key header included", async () => {
    const cases: Array<Record<string, string>> = [
      {},
      { "x-ringee-api-key": "ringee_sk_x" },
    ];
    for (const headers of cases) {
      const {
        controller,
        authCalls,
        headers: sent,
        response,
      } = harness(async () => caller);
      await assert.rejects(
        controller.sse(request(headers), response),
        UnauthorizedException,
      );
      assert.deepEqual(authCalls, []);
      assert.match(
        sent["WWW-Authenticate"] ?? "",
        /resource_metadata="https:\/\/chatgpt\.example\.test\/mcp-meta"/,
      );
    }
  });

  it("challenges a refused token with invalid_token and opens nothing", async () => {
    const { controller, calls, headers, response } = harness(async () => {
      throw new UnauthorizedException("Invalid access token.");
    });
    await assert.rejects(
      controller.messages(
        "session-1",
        request({ authorization: "Bearer eyJ.token.sig" }),
        response,
        {},
      ),
      UnauthorizedException,
    );
    assert.equal(calls.length, 0);
    assert.match(headers["WWW-Authenticate"] ?? "", /error="invalid_token"/);
  });

  it("answers 403 without a challenge for an account that may not act", async () => {
    const { controller, calls, headers, response } = harness(async () => {
      throw new ForbiddenException("Account disabled");
    });
    await assert.rejects(
      controller.sse(request({ authorization: "Bearer eyJ.t.s" }), response),
      ForbiddenException,
    );
    assert.equal(calls.length, 0);
    assert.equal(headers["WWW-Authenticate"], undefined);
  });

  it("publishes the app server's metadata, the resource it accepts tokens for", () => {
    const { controller } = harness(async () => caller);
    assert.deepEqual(controller.oauthProtectedResource(), {
      resource: CHATGPT_APP,
    });
    assert.throws(
      () =>
        harness(async () => caller, null).controller.oauthProtectedResource(),
      NotFoundException,
    );
  });
});
