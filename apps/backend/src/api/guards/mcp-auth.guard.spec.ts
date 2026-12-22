/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from "@nestjs/common";
import {
  McpAuthGuard,
  McpDirectoryAuthGuard,
  type McpAuthRequest,
} from "./mcp-auth.guard";
import { PersonalApiKeyGuard } from "./personal-api-key.guard";

const CANONICAL = "https://api.example.test/api/mcp";
const KEY = `ringee_sk_${"b".repeat(64)}`;

function run(
  headers: Record<string, string | string[]>,
  authenticate: (
    credential: unknown,
    audience: unknown,
  ) => Promise<unknown> = async () => ({
    method: "oauth",
  }),
  Guard: typeof McpAuthGuard = McpAuthGuard,
) {
  const calls: unknown[][] = [];
  const guard = new Guard(
    {
      authenticate: async (credential: unknown, audience: unknown) => {
        calls.push([credential, audience]);
        return authenticate(credential, audience);
      },
    } as never,
    {
      resource: CANONICAL,
      directoryResource: `${CANONICAL}/directory`,
      challenge: (resource: string, refused?: string) =>
        `Bearer realm="Ringee", resource_metadata="${resource}-meta"${refused !== undefined ? ', error="invalid_token"' : ""}`,
    } as never,
  );
  const request = { headers } as unknown as McpAuthRequest;
  const sent: Record<string, string> = {};
  const response = {
    setHeader: (name: string, value: string) => {
      sent[name] = value;
    },
  };
  const context = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
  return { attempt: () => guard.canActivate(context), calls, request, sent };
}

describe("McpAuthGuard — the canonical MCP endpoint (MCP-010)", () => {
  it("challenges a request without credentials so OAuth clients can discover sign-in", async () => {
    const { attempt, calls, sent } = run({});
    await assert.rejects(attempt(), (error: unknown) => {
      assert.ok(error instanceof UnauthorizedException);
      // API-key clients read the same message as before.
      assert.equal(
        error.message,
        "Missing API key. Send it as `Authorization: Bearer <key>`.",
      );
      return true;
    });
    assert.deepEqual(calls, []);
    assert.equal(
      sent["WWW-Authenticate"],
      `Bearer realm="Ringee", resource_metadata="${CANONICAL}-meta"`,
    );
  });

  it("hands a personal key and an OAuth token to the shared layer, bound to this resource", async () => {
    for (const [headers, expected] of [
      [
        { authorization: `Bearer ${KEY}` },
        { value: KEY, header: "authorization" },
      ],
      [{ "x-ringee-api-key": KEY }, { value: KEY, header: "x-ringee-api-key" }],
      [
        { authorization: "bearer eyJ.t.s" },
        { value: "eyJ.t.s", header: "authorization" },
      ],
    ] as const) {
      const { attempt, calls, request } = run(headers as never, async () => ({
        method: "api_key",
        marker: expected.value,
      }));
      assert.equal(await attempt(), true);
      assert.deepEqual(calls, [[expected, { mustInclude: CANONICAL }]]);
      assert.deepEqual(request.mcpCaller, {
        method: "api_key",
        marker: expected.value,
      });
    }
  });

  it("refuses two credentials at once, or a repeated header", async () => {
    const cases: Array<Record<string, string | string[]>> = [
      { authorization: `Bearer ${KEY}`, "x-ringee-api-key": KEY },
      { "x-ringee-api-key": [KEY, KEY] },
    ];
    for (const headers of cases) {
      const { attempt, calls, sent } = run(headers);
      await assert.rejects(attempt(), UnauthorizedException);
      assert.deepEqual(calls, []);
      assert.match(sent["WWW-Authenticate"] ?? "", /error="invalid_token"/);
    }
  });

  it("challenges a refused credential with invalid_token", async () => {
    const { attempt, sent } = run(
      { authorization: "Bearer eyJ.t.s" },
      async () => {
        throw new UnauthorizedException(
          "This access token was not issued for this server.",
        );
      },
    );
    await assert.rejects(attempt(), UnauthorizedException);
    assert.match(sent["WWW-Authenticate"] ?? "", /error="invalid_token"/);
  });

  it("passes a 403 through without an OAuth challenge", async () => {
    const { attempt, sent } = run(
      { authorization: `Bearer ${KEY}` },
      async () => {
        throw new ForbiddenException("Account disabled");
      },
    );
    await assert.rejects(attempt(), ForbiddenException);
    assert.equal(sent["WWW-Authenticate"], undefined);
  });
});

describe("PersonalApiKeyGuard — API-key-only surfaces keep their behavior", () => {
  it("answers a request without a key exactly as before", async () => {
    const sent: Record<string, string> = {};
    const guard = new PersonalApiKeyGuard({
      authenticate: async () => {
        throw new Error("not reached");
      },
    } as never);
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ headers: {} }),
        getResponse: () => ({
          setHeader: (name: string, value: string) => (sent[name] = value),
        }),
      }),
    } as unknown as ExecutionContext;
    await assert.rejects(guard.canActivate(context), UnauthorizedException);
    assert.equal(sent["WWW-Authenticate"], 'Bearer realm="Ringee"');
  });

  it("checks whatever bearer it gets as a key", async () => {
    const seen: string[] = [];
    const request = { headers: { authorization: "Bearer eyJ.t.s" } } as Record<
      string,
      unknown
    >;
    const guard = new PersonalApiKeyGuard({
      authenticate: async (raw: string) => {
        seen.push(raw);
        throw new UnauthorizedException("Invalid API key");
      },
    } as never);
    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ setHeader: () => undefined }),
      }),
    } as unknown as ExecutionContext;
    await assert.rejects(guard.canActivate(context), UnauthorizedException);
    assert.deepEqual(seen, ["eyJ.t.s"]);
  });
});

describe("McpDirectoryAuthGuard — the endpoint in Claude's directory (MCP-011)", () => {
  it("asks for tokens issued for its own resource, and says so", async () => {
    const directory = `${CANONICAL}/directory`;
    const accepted = run(
      { authorization: "Bearer oauth-token" },
      undefined,
      McpDirectoryAuthGuard,
    );
    assert.equal(await accepted.attempt(), true);
    assert.deepEqual(accepted.calls[0]![1], { mustInclude: directory });

    const challenged = run({}, undefined, McpDirectoryAuthGuard);
    await assert.rejects(challenged.attempt());
    assert.equal(
      challenged.sent["WWW-Authenticate"],
      `Bearer realm="Ringee", resource_metadata="${directory}-meta"`,
    );
  });
});
