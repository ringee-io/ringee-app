import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  OAuthAccessTokenError,
  OAuthProviderUnavailableError,
  type VerifiedOAuthAccessToken,
} from "@ringee/platform";
import { McpAccessService, type McpTokenAudience } from "./mcp-access.service";

const CANONICAL = "https://api.example.test/api/mcp";
const CHATGPT = "https://chatgpt.example.test/mcp";
/** What the ChatGPT app published as its resource before it named `/mcp`. */
const CHATGPT_ORIGIN = "https://chatgpt.example.test";
const KEY = `ringee_sk_${"a".repeat(64)}`;

const user = (overrides: Record<string, unknown> = {}) => ({
  id: "user-1",
  clerkId: "user_clerk_1",
  blockedAt: null,
  phoneRequired: false,
  phoneVerified: true,
  ...overrides,
});

function verified(
  overrides: Partial<VerifiedOAuthAccessToken> = {},
): VerifiedOAuthAccessToken {
  return {
    subject: "user_clerk_1",
    clientId: "client_chatgpt",
    scopes: ["openid", "profile", "email"],
    audiences: [CANONICAL],
    organizations: null,
    expiresAt: new Date(Date.now() + 3_600_000),
    tokenId: "jti-1",
    format: "jwt",
    ...overrides,
  };
}

interface Setup {
  token?: () => Promise<VerifiedOAuthAccessToken>;
  owner?: ReturnType<typeof user> | null;
  workspace?: { organizationId: string | null; role: string | null };
  key?: () => Promise<unknown>;
  /** Ringee organizations by id, with the identity provider's id. */
  orgs?: Record<string, { id: string; clerkId: string }>;
}

function setup(options: Setup = {}) {
  const calls = {
    apiKey: [] as string[],
    verify: [] as string[],
    users: [] as string[],
  };
  const apiKeys = {
    authenticate: async (raw: string) => {
      calls.apiKey.push(raw);
      if (options.key) return options.key();
      return {
        apiKey: { id: "key-1", source: "dashboard", lastClientName: null },
        user: user(),
        ctx: { userId: "user-1", organizationId: "org-1" },
        role: "org:member",
      };
    },
  };
  const verifier = {
    issuer: "https://clerk.example.test",
    verify: async (token: string) => {
      calls.verify.push(token);
      return (options.token ?? (async () => verified()))();
    },
  };
  const users = {
    getByClerkId: async (clerkId: string) => {
      calls.users.push(clerkId);
      return options.owner === undefined ? user() : options.owner;
    },
  };
  const organizations = {
    getActiveWorkspace: async () =>
      options.workspace ?? { organizationId: "org-1", role: "org:admin" },
    getOrganizationById: async (id: string) => options.orgs?.[id] ?? null,
  };
  const service = new McpAccessService(
    apiKeys as never,
    verifier as never,
    users as never,
    organizations as never,
  );
  return { service, calls };
}

const canonical: McpTokenAudience = { mustInclude: CANONICAL };
const legacy: McpTokenAudience = {
  oneOf: [CHATGPT, CHATGPT_ORIGIN],
  orUnbound: true,
};
const status = (code: number) => (error: unknown) =>
  (error as { getStatus(): number }).getStatus() === code;

describe("McpAccessService — one credential, one mechanism (MCP-010)", () => {
  it("checks a bearer with the personal-key prefix as a key and never as OAuth", async () => {
    const { service, calls } = setup({
      key: async () => {
        throw new UnauthorizedException("Invalid API key");
      },
    });
    await assert.rejects(
      service.authenticate({ value: KEY, header: "authorization" }, canonical),
      UnauthorizedException,
    );
    assert.deepEqual(calls.apiKey, [KEY]);
    assert.deepEqual(
      calls.verify,
      [],
      "a bad key must not fall through to OAuth",
    );
  });

  it("checks X-Ringee-Api-Key as a key whatever it looks like", async () => {
    const { service, calls } = setup();
    const caller = await service.authenticate(
      { value: "eyJhbGciOi.payload.sig", header: "x-ringee-api-key" },
      canonical,
    );
    assert.equal(caller.method, "api_key");
    assert.deepEqual(calls.verify, []);
  });

  it("resolves a valid key into the key's user and active workspace", async () => {
    const { service } = setup();
    const caller = await service.authenticate(
      { value: KEY, header: "authorization" },
      canonical,
    );
    assert.equal(caller.method, "api_key");
    assert.deepEqual(caller.ctx, { userId: "user-1", organizationId: "org-1" });
    assert.equal(caller.role, "org:member");
  });

  it("checks any other bearer as an OAuth token and never as a key", async () => {
    const { service, calls } = setup({
      token: async () => {
        throw new OAuthAccessTokenError("invalid", "Invalid access token.");
      },
    });
    await assert.rejects(
      service.authenticate(
        { value: "eyJ.x.y", header: "authorization" },
        canonical,
      ),
      UnauthorizedException,
    );
    assert.deepEqual(calls.verify, ["eyJ.x.y"]);
    assert.deepEqual(
      calls.apiKey,
      [],
      "a bad token must not fall through to the key lookup",
    );
  });

  it("resolves an OAuth token into the account that owns the login, in its active workspace", async () => {
    const { service, calls } = setup({
      workspace: { organizationId: "org-9", role: "org:member" },
    });
    const caller = await service.authenticate(
      { value: "eyJ.x.y", header: "authorization" },
      canonical,
    );
    assert.equal(caller.method, "oauth");
    assert.deepEqual(caller.ctx, { userId: "user-1", organizationId: "org-9" });
    assert.equal(caller.role, "org:member");
    assert.deepEqual(calls.users, ["user_clerk_1"]);
    assert.ok(caller.method === "oauth");
    assert.deepEqual(caller.oauth, {
      clientId: "client_chatgpt",
      tokenId: "jti-1",
      scopes: ["openid", "profile", "email"],
      organizations: null,
    });
  });

  it("never hands a personal key to the authorization server on an OAuth-only route", async () => {
    const { service, calls } = setup();
    await assert.rejects(
      service.authenticateOAuthToken(KEY, legacy),
      UnauthorizedException,
    );
    assert.deepEqual(calls.verify, []);
    assert.deepEqual(calls.apiKey, []);
  });

  it("answers 503, not 401, when the authorization server cannot be asked", async () => {
    const { service } = setup({
      token: async () => {
        throw new OAuthProviderUnavailableError("down");
      },
    });
    await assert.rejects(
      service.authenticateOAuthToken("eyJ.x.y", canonical),
      ServiceUnavailableException,
    );
  });
});

describe("McpAccessService — audiences (RFC 8707)", () => {
  const cases: Array<[string, string[], McpTokenAudience, boolean]> = [
    ["canonical token on the canonical endpoint", [CANONICAL], canonical, true],
    [
      "trailing-slash spelling of the canonical resource",
      [`${CANONICAL}/`],
      canonical,
      true,
    ],
    [
      "token without an audience on the canonical endpoint",
      [],
      canonical,
      false,
    ],
    [
      "ChatGPT app token on the canonical endpoint",
      [CHATGPT],
      canonical,
      false,
    ],
    ["ChatGPT app token on its own route", [CHATGPT], legacy, true],
    ["token without an audience, on the ChatGPT route", [], legacy, true],
    ["canonical token on the ChatGPT route", [CANONICAL], legacy, false],
    [
      "ChatGPT app token for its earlier resource, on its own route",
      [CHATGPT_ORIGIN],
      legacy,
      true,
    ],
    [
      "token for another resource on the ChatGPT route",
      ["https://other.example.test/mcp"],
      legacy,
      false,
    ],
    [
      "token for another resource on the canonical endpoint",
      ["https://other.example.test/api"],
      canonical,
      false,
    ],
  ];
  for (const [label, audiences, rule, accepted] of cases) {
    it(`${accepted ? "accepts" : "refuses"} a ${label}`, async () => {
      const { service, calls } = setup({
        token: async () => verified({ audiences }),
      });
      const attempt = service.authenticateOAuthToken("eyJ.x.y", rule);
      if (accepted) {
        assert.equal((await attempt).method, "oauth");
      } else {
        await assert.rejects(attempt, status(401));
        assert.deepEqual(
          calls.users,
          [],
          "no account is read for a foreign token",
        );
      }
    });
  }
});

describe("McpAccessService — the same account checks as API keys", () => {
  it("refuses a sign-in no Ringee account owns", async () => {
    const { service } = setup({ owner: null });
    await assert.rejects(
      service.authenticateOAuthToken("eyJ.x.y", canonical),
      status(401),
    );
  });

  it("refuses a blocked account (WRK-007)", async () => {
    const { service } = setup({ owner: user({ blockedAt: new Date() }) });
    await assert.rejects(
      service.authenticateOAuthToken("eyJ.x.y", canonical),
      ForbiddenException,
    );
  });

  it("refuses an account that still owes its phone verification", async () => {
    const { service } = setup({
      owner: user({ phoneRequired: true, phoneVerified: false }),
    });
    await assert.rejects(
      service.authenticateOAuthToken("eyJ.x.y", canonical),
      (error: unknown) =>
        error instanceof ForbiddenException &&
        /phone number/.test(error.message),
    );
  });

  it("exposes the authorization server it trusts", () => {
    assert.equal(setup().service.oauthIssuer, "https://clerk.example.test");
  });
});

describe("McpAccessService — organizations granted at consent", () => {
  const orgs = {
    "org-1": { id: "org-1", clerkId: "org_clerk_a" },
    "org-2": { id: "org-2", clerkId: "org_clerk_b" },
  };
  const granted = (organizations: string[] | null) => async () =>
    verified({ organizations });

  it("acts in an organization the person granted, and hands the grants on", async () => {
    const { service } = setup({
      token: granted(["org_clerk_a"]),
      orgs,
      workspace: { organizationId: "org-1", role: "org:member" },
    });
    const caller = await service.authenticateOAuthToken("eyJ.x.y", canonical);
    assert.deepEqual(caller.ctx, { userId: "user-1", organizationId: "org-1" });
    assert.ok(caller.method === "oauth");
    assert.deepEqual(caller.oauth.organizations, ["org_clerk_a"]);
  });

  it("refuses an active organization the token was not granted", async () => {
    const { service } = setup({
      token: granted(["org_clerk_a"]),
      orgs,
      workspace: { organizationId: "org-2", role: "org:admin" },
    });
    await assert.rejects(
      service.authenticateOAuthToken("eyJ.x.y", canonical),
      (error: unknown) =>
        error instanceof ForbiddenException &&
        /not granted access/.test(error.message),
    );
  });

  it("refuses when the active organization cannot be found", async () => {
    const { service } = setup({
      token: granted(["org_clerk_a"]),
      orgs: {},
      workspace: { organizationId: "org-1", role: "org:member" },
    });
    await assert.rejects(
      service.authenticateOAuthToken("eyJ.x.y", canonical),
      ForbiddenException,
    );
  });

  it("keeps the personal workspace available to a token that names organizations", async () => {
    const { service } = setup({
      token: granted(["org_clerk_a"]),
      orgs,
      workspace: { organizationId: null, role: null },
    });
    const caller = await service.authenticateOAuthToken("eyJ.x.y", canonical);
    assert.deepEqual(caller.ctx, { userId: "user-1", organizationId: null });
  });

  it("lets a token that names no organization act as the user, like a key", async () => {
    const { service } = setup({
      token: granted(null),
      orgs,
      workspace: { organizationId: "org-2", role: "org:admin" },
    });
    const caller = await service.authenticateOAuthToken("eyJ.x.y", canonical);
    assert.equal(caller.ctx.organizationId, "org-2");
  });
});
