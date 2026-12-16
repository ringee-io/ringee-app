/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ForbiddenException } from "@nestjs/common";
import { fromOAuthUser, fromPersonalKey } from "@ringee/platform";
import { McpFunc } from "./mcp.func";

/**
 * MCP-010: a connector granted particular organizations on Clerk's consent
 * screen lists and selects only those (and personal). The active workspace is
 * shared by every credential of the user, so a switch outside the grants is
 * refused before it is written.
 */
const USER = "user-1";
const memberships = [
  { id: "org-a", clerkId: "org_clerk_a", name: "Acme", role: "org:member" },
  { id: "org-b", clerkId: "org_clerk_b", name: "Globex", role: "org:admin" },
];

function harness() {
  const writes: Array<string | null> = [];
  const listedWith: unknown[] = [];
  const organizationService = {
    listMembershipsForUser: async (
      _userId: string,
      only?: readonly string[] | null,
    ) =>
      memberships
        .filter((m) => !only || only.includes(m.clerkId))
        .map(({ id, name, role }) => ({ id, name, role })),
    listWorkspaces: async (
      _userId: string,
      only?: readonly string[] | null,
    ) => {
      listedWith.push(only ?? null);
      return { active: "personal", workspaces: [] };
    },
    setActiveWorkspace: async (
      _userId: string,
      organizationId: string | null,
    ) => {
      writes.push(organizationId);
    },
  };
  const func = Object.create(McpFunc.prototype) as McpFunc;
  Object.defineProperty(func, "organizationService", {
    value: organizationService,
  });
  return { func, writes, listedWith };
}

const restricted = fromOAuthUser({
  userId: USER,
  organizationId: "org-a",
  role: "org:member",
  organizationGrants: ["org_clerk_a"],
});
const unrestricted = fromPersonalKey({
  userId: USER,
  organizationId: null,
  role: null,
  apiKeyId: "key-1",
});
const ctx = { userId: USER, organizationId: "org-a" };

describe("workspace tools honor OAuth organization grants (MCP-010)", () => {
  it("refuses to select an organization the token was not granted, without writing", async () => {
    const { func, writes } = harness();
    await assert.rejects(
      func.switchWorkspace(ctx, { workspaceId: "org-b" }, restricted),
      ForbiddenException,
    );
    await assert.rejects(
      func.switchWorkspace(ctx, { workspaceId: "Globex" }, restricted),
      ForbiddenException,
    );
    assert.deepEqual(writes, []);
  });

  it("selects a granted organization or the personal workspace", async () => {
    const { func, writes, listedWith } = harness();
    await func.switchWorkspace(ctx, { workspaceId: "org-a" }, restricted);
    await func.switchWorkspace(ctx, { workspaceId: "personal" }, restricted);
    assert.deepEqual(writes, ["org-a", null]);
    assert.deepEqual(listedWith, [["org_clerk_a"], ["org_clerk_a"]]);
  });

  it("lists only the granted organizations to a restricted token", async () => {
    const { func, listedWith } = harness();
    await func.listWorkspaces(ctx, {}, restricted);
    await func.listWorkspaces(ctx, {}, unrestricted);
    assert.deepEqual(listedWith, [["org_clerk_a"], null]);
  });

  it("treats a token granted no organization as limited to personal", async () => {
    const { func, writes } = harness();
    const none = fromOAuthUser({
      userId: USER,
      organizationId: null,
      role: null,
      organizationGrants: [],
    });
    await assert.rejects(
      func.switchWorkspace(ctx, { workspaceId: "org-a" }, none),
      ForbiddenException,
    );
    await func.switchWorkspace(ctx, { workspaceId: "personal" }, none);
    assert.deepEqual(writes, [null]);
  });

  it("lets a credential without grants select any membership", async () => {
    const { func, writes } = harness();
    await func.switchWorkspace(ctx, { workspaceId: "org-b" }, unrestricted);
    assert.deepEqual(writes, ["org-b"]);
  });
});
