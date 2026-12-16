import { describe, expect, it } from "vitest";
import {
  authorityOf,
  fromClerkUser,
  fromIntegrationKey,
  fromOAuthUser,
  fromPersonalKey,
  toOwnershipContext,
} from "./execution-context";
import { createOwnershipContext, resolveMemberFilter } from "./ownership.types";

/**
 * DP-201: one factory per credential. Each must reproduce today's workspace
 * and narrowing rules exactly — the context is additive, never a new rule.
 */
describe("authorityOf", () => {
  it("makes the person in a personal workspace its owner, whatever the role", () => {
    expect(authorityOf(null, null)).toBe("owner");
    expect(authorityOf(undefined, "org:member")).toBe("owner");
  });

  it("reads both admin spellings and defaults everything else to member", () => {
    expect(authorityOf("org-1", "org:admin")).toBe("admin");
    expect(authorityOf("org-1", "admin")).toBe("admin");
    expect(authorityOf("org-1", "org:member")).toBe("member");
    expect(authorityOf("org-1", null)).toBe("member");
    expect(authorityOf("org-1", "owner")).toBe("member");
  });
});

describe("fromIntegrationKey", () => {
  it("is the stored integration's workspace, acting as the integration", () => {
    const ctx = fromIntegrationKey({
      integrationId: "int-1",
      userId: "creator-1",
      organizationId: "org-1",
    });
    expect(ctx).toEqual({
      userId: "creator-1",
      organizationId: "org-1",
      actor: {
        kind: "integration",
        integrationId: "int-1",
        ownerUserId: "creator-1",
      },
      source: "public_api",
      credential: { method: "integration_key", id: "int-1" },
    });
  });

  it("never narrows to a member and leaves authority to the service", () => {
    const ctx = fromIntegrationKey({
      integrationId: "int-1",
      userId: "creator-1",
      organizationId: "org-1",
    });
    expect(ctx.memberScopeUserId).toBeUndefined();
    expect(ctx.authority).toBeUndefined();
  });

  it("keeps a personal integration personal", () => {
    expect(
      fromIntegrationKey({
        integrationId: "int-2",
        userId: "owner-1",
        organizationId: null,
      }).organizationId,
    ).toBeNull();
  });
});

describe("fromPersonalKey", () => {
  const base = { userId: "user-1", apiKeyId: "key-1" };

  it("narrows an organization member to their own rows", () => {
    const ctx = fromPersonalKey({
      ...base,
      organizationId: "org-1",
      role: "org:member",
    });
    expect(ctx.authority).toBe("member");
    expect(ctx.memberScopeUserId).toBe("user-1");
    expect(ctx.actor).toEqual({ kind: "user", userId: "user-1" });
    expect(ctx.credential).toEqual({ method: "personal_key", id: "key-1" });
  });

  it("does not narrow an admin or a personal workspace's owner", () => {
    for (const [organizationId, role, authority] of [
      ["org-1", "org:admin", "admin"],
      [null, null, "owner"],
    ] as const) {
      const ctx = fromPersonalKey({ ...base, organizationId, role });
      expect(ctx.authority).toBe(authority);
      expect(ctx.memberScopeUserId).toBeUndefined();
    }
  });

  it("preserves member-scoped history for the legacy plain admin spelling", () => {
    const ctx = fromPersonalKey({
      ...base,
      organizationId: "org-1",
      role: "admin",
    });
    expect(ctx.authority).toBe("admin");
    expect(ctx.memberScopeUserId).toBe(base.userId);
  });

  it("attributes the CLI by the client name it announces, anything else to MCP", () => {
    const of = (clientName?: string | null) =>
      fromPersonalKey({
        ...base,
        organizationId: null,
        role: null,
        clientName,
      }).source;
    expect(of("ringee-cli")).toBe("cli");
    expect(of("claude-ai")).toBe("mcp");
    expect(of(null)).toBe("mcp");
    expect(of(undefined)).toBe("mcp");
  });
});

describe("fromOAuthUser", () => {
  it("follows the same authority rule as a personal key, from any MCP client", () => {
    const ctx = fromOAuthUser({
      userId: "user-1",
      organizationId: "org-1",
      role: "org:member",
    });
    expect(ctx.source).toBe("mcp");
    expect(ctx.credential).toEqual({ method: "oauth" });
    expect(ctx.memberScopeUserId).toBe("user-1");
  });

  it("names the surface and the OAuth client, for attribution only", () => {
    const ctx = fromOAuthUser({
      userId: "user-1",
      organizationId: null,
      role: null,
      clientId: "client_abc",
      source: "chatgpt",
    });
    expect(ctx.source).toBe("chatgpt");
    expect(ctx.credential).toEqual({ method: "oauth", id: "client_abc" });
    expect(ctx.authority).toBe("owner");
    expect(ctx.memberScopeUserId).toBeUndefined();
  });

  it("carries the organizations the token was granted, and nothing when none", () => {
    const base = { userId: "user-1", organizationId: null, role: null };
    expect(
      fromOAuthUser({ ...base, organizationGrants: ["org_a"] })
        .organizationGrants,
    ).toEqual(["org_a"]);
    expect(
      "organizationGrants" in
        fromOAuthUser({ ...base, organizationGrants: null }),
    ).toBe(false);
  });
});

describe("fromClerkUser", () => {
  const users = [
    { id: "u-1", activeOrgId: null, activeOrgRole: null },
    { id: "u-2", activeOrgId: "org-1", activeOrgRole: "org:admin" },
    { id: "u-3", activeOrgId: "org-1", activeOrgRole: "org:member" },
  ];

  it("matches createOwnershipContext and resolveMemberFilter for every role", () => {
    for (const user of users) {
      const ctx = fromClerkUser(user);
      expect(toOwnershipContext(ctx)).toEqual(createOwnershipContext(user));
      expect(ctx.memberScopeUserId).toBe(resolveMemberFilter(user));
      expect(ctx.source).toBe("dashboard");
    }
  });
});

describe("toOwnershipContext", () => {
  it("hands existing services exactly the two ownership fields", () => {
    const ctx = fromPersonalKey({
      userId: "user-1",
      organizationId: "org-1",
      role: "org:member",
      apiKeyId: "key-1",
    });
    expect(toOwnershipContext(ctx)).toEqual({
      userId: "user-1",
      organizationId: "org-1",
    });
    expect(Object.keys(toOwnershipContext({ userId: "u" }))).toEqual([
      "userId",
      "organizationId",
    ]);
  });
});
