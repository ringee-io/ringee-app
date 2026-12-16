/// <reference types="node" />

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { OrganizationRepository } from "@ringee/database";
import type { RedisService } from "@ringee/platform";
import { OrganizationService } from "./organization.service";

const USER = "11111111-1111-4111-8111-111111111111";
const ORG = "22222222-2222-4222-8222-222222222222";

/**
 * DP-201: agent credentials read the active MCP workspace and the person's
 * role there in one membership read. The workspace it resolves must stay what
 * `getActiveWorkspaceOrgId` resolves, including the fallback to personal.
 */
function build(stored: string | null, roles: Record<string, string>) {
  const keys = new Map<string, string>();
  if (stored) keys.set(`mcp:workspace:${USER}`, stored);
  const reads: string[] = [];
  const redis = {
    get: async (key: string) => keys.get(key) ?? null,
    del: async (key: string) => {
      keys.delete(key);
    },
  } as unknown as RedisService;
  const repo = {
    findMemberRole: async (userId: string, organizationId: string) => {
      reads.push(`role ${userId} ${organizationId}`);
      return roles[organizationId] ?? null;
    },
    isMember: async (userId: string, organizationId: string) => {
      reads.push(`member ${userId} ${organizationId}`);
      return organizationId in roles;
    },
    findMembershipsByUserId: async () =>
      Object.entries(roles).map(([id, role]) => ({
        role,
        organization: {
          id,
          name: `Org ${id.slice(0, 4)}`,
          slug: null,
          imageUrl: null,
        },
      })),
  } as unknown as OrganizationRepository;
  return { service: new OrganizationService(repo, redis), keys, reads };
}

describe("OrganizationService.getActiveWorkspace", () => {
  it("is personal, with no role, when no organization is selected", async () => {
    const { service, reads } = build(null, {});
    assert.deepEqual(await service.getActiveWorkspace(USER), {
      organizationId: null,
      role: null,
    });
    assert.deepEqual(reads, [], "no membership read for the personal scope");
  });

  it("returns the organization and the role from one membership read", async () => {
    const { service, reads } = build(ORG, { [ORG]: "org:member" });
    assert.deepEqual(await service.getActiveWorkspace(USER), {
      organizationId: ORG,
      role: "org:member",
    });
    assert.deepEqual(reads, [`role ${USER} ${ORG}`]);
  });

  it("falls back to personal and clears the key for a revoked member", async () => {
    const { service, keys } = build(ORG, {});
    assert.deepEqual(await service.getActiveWorkspace(USER), {
      organizationId: null,
      role: null,
    });
    assert.equal(keys.size, 0, "the stale selection is cleared");
  });

  it("resolves the same workspace as getActiveWorkspaceOrgId", async () => {
    for (const [stored, roles] of [
      [null, {}],
      [ORG, { [ORG]: "org:admin" }],
      [ORG, {}],
    ] as const) {
      const a = build(stored, roles);
      const b = build(stored, roles);
      assert.equal(
        (await a.service.getActiveWorkspace(USER)).organizationId,
        await b.service.getActiveWorkspaceOrgId(USER),
      );
    }
  });
});

describe("OrganizationService.listWorkspaces", () => {
  it("lists Personal and each organization, flagging the active one", async () => {
    const { service } = build(ORG, { [ORG]: "org:admin" });
    const picker = await service.listWorkspaces(USER);
    assert.equal(picker.active, ORG);
    assert.deepEqual(
      picker.workspaces.map((w) => [w.id, w.type, w.role, w.active]),
      [
        ["personal", "personal", null, false],
        [ORG, "organization", "org:admin", true],
      ],
    );
  });

  it("marks Personal active when no organization is selected", async () => {
    const { service } = build(null, { [ORG]: "org:member" });
    const picker = await service.listWorkspaces(USER);
    assert.equal(picker.active, "personal");
    assert.equal(picker.workspaces[0]!.active, true);
  });
});

describe("OrganizationService.listWorkspaces with organization grants (MCP-010)", () => {
  const ORG_B = "33333333-3333-4333-8333-333333333333";
  function withClerkIds(stored: string | null) {
    const keys = new Map<string, string>();
    if (stored) keys.set(`mcp:workspace:${USER}`, stored);
    const redis = {
      get: async (key: string) => keys.get(key) ?? null,
      del: async (key: string) => {
        keys.delete(key);
      },
    } as unknown as RedisService;
    const memberships = [
      { id: ORG, clerkId: "org_clerk_a", name: "Acme" },
      { id: ORG_B, clerkId: "org_clerk_b", name: "Globex" },
    ];
    const repo = {
      isMember: async (_userId: string, organizationId: string) =>
        memberships.some((m) => m.id === organizationId),
      findMembershipsByUserId: async () =>
        memberships.map((organization) => ({
          role: "org:member",
          organization: { ...organization, slug: null, imageUrl: null },
        })),
    } as unknown as OrganizationRepository;
    return new OrganizationService(repo, redis);
  }

  it("lists every membership for a credential that is not limited", async () => {
    const picker = await withClerkIds(ORG).listWorkspaces(USER);
    assert.deepEqual(
      picker.workspaces.map((w) => w.id),
      ["personal", ORG, ORG_B],
    );
  });

  it("lists only the granted organizations, besides personal", async () => {
    const picker = await withClerkIds(ORG).listWorkspaces(USER, [
      "org_clerk_a",
    ]);
    assert.deepEqual(
      picker.workspaces.map((w) => w.id),
      ["personal", ORG],
    );
    assert.equal(picker.active, ORG);
    // The identity provider's id never reaches the picker.
    assert.ok(picker.workspaces.every((w) => !("clerkId" in w)));
  });

  it("reads an empty grant list as no organization at all, not as unlimited", async () => {
    const service = withClerkIds(null);
    const picker = await service.listWorkspaces(USER, []);
    assert.deepEqual(
      picker.workspaces.map((w) => w.id),
      ["personal"],
    );
    assert.deepEqual(await service.listMembershipsForUser(USER, []), []);
  });

  it("filters the memberships a switch can resolve against", async () => {
    const memberships = await withClerkIds(null).listMembershipsForUser(USER, [
      "org_clerk_b",
    ]);
    assert.deepEqual(
      memberships.map((m) => m.id),
      [ORG_B],
    );
  });
});
