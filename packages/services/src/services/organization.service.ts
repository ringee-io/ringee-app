import { ForbiddenException, Injectable } from "@nestjs/common";
import { Organization, OrganizationRepository } from "@ringee/database";
import { ClerkOrganizationRepository, RedisService } from "@ringee/platform";

/** One entry of the workspace picker agents show (list_workspaces). */
export interface WorkspaceOption {
  /** The organization id, or the literal "personal". */
  id: string;
  type: "personal" | "organization";
  name: string;
  role: string | null;
  imageUrl: string | null;
  active: boolean;
}

/** The user's workspaces for agent credentials, the active one flagged. */
export interface WorkspacePicker {
  /** The active organization id, or "personal". */
  active: string;
  workspaces: WorkspaceOption[];
}

/** One switchable workspace the user can scope their MCP session to. */
export interface UserWorkspaceMembership {
  id: string;
  name: string;
  slug: string | null;
  imageUrl: string | null;
  role: string;
}

@Injectable()
export class OrganizationService {
  constructor(
    private readonly organizationRepository: OrganizationRepository,
    private readonly redisService: RedisService,
  ) {}

  /**
   * Redis key holding the user's chosen MCP workspace (an organization id).
   * Absent = personal scope. This is how agent credentials — personal API keys
   * and OAuth access tokens, which carry no active organization — pick which
   * workspace they operate in (MCP-006, MCP-010).
   */
  private static workspaceKey(userId: string): string {
    return `mcp:workspace:${userId}`;
  }

  async getOrganizationById(id: string): Promise<Organization | null> {
    return this.organizationRepository.findById(id);
  }

  async getByClerkId(clerkId: string): Promise<Organization | null> {
    // No id, no organization. Without this the cache key becomes the literal
    // `organization:undefined` and the lookup behind it used to resolve to an
    // arbitrary tenant (see OrganizationRepository).
    if (typeof clerkId !== "string" || !clerkId.trim()) return null;

    const cachedOrg = await this.redisService.get<Organization>(
      `organization:${clerkId}`,
    );

    if (cachedOrg) {
      return cachedOrg;
    }

    const org = await this.organizationRepository.findByClerkId(clerkId);

    if (org) {
      await this.redisService.set(`organization:${clerkId}`, org);
    }

    return org;
  }
  /** Create or refresh the local organization row from Clerk. */
  async syncFromClerk(clerkOrgId: string): Promise<Organization> {
    const clerkOrg = await ClerkOrganizationRepository.findById(clerkOrgId);
    return this.organizationRepository.syncFromClerkOrganization(clerkOrg);
  }

  /** Refresh mutable fields of an existing organization from Clerk. */
  async updateFromClerk(clerkOrgId: string): Promise<void> {
    const clerkOrg = await ClerkOrganizationRepository.findById(clerkOrgId);
    await this.organizationRepository.updateFromClerkOrganization(clerkOrg);
  }

  async deleteFromClerk(clerkOrgId: string): Promise<void> {
    await this.organizationRepository.deleteByClerkId(clerkOrgId);
  }

  async addMembership(
    clerkOrgId: string,
    clerkUserId: string,
    role: string,
  ): Promise<void> {
    await this.organizationRepository.addMembership(
      clerkOrgId,
      clerkUserId,
      role,
    );
  }

  async removeMembership(
    clerkOrgId: string,
    clerkUserId: string,
  ): Promise<void> {
    await this.organizationRepository.removeMembership(clerkOrgId, clerkUserId);
  }

  async updateCustomerId(
    id: string,
    customerId: string,
  ): Promise<Organization> {
    return this.organizationRepository.updateCustomerId(id, customerId);
  }

  /** Whether the user currently belongs to the organization. */
  async isMember(userId: string, organizationId: string): Promise<boolean> {
    return this.organizationRepository.isMember(userId, organizationId);
  }

  getMemberRole(
    userId: string,
    organizationId: string,
  ): Promise<string | null> {
    return this.organizationRepository.findMemberRole(userId, organizationId);
  }

  /** Organizations the user can switch into (resolved memberships only). */
  /**
   * `onlyOrganizations` (identity-provider organization ids) narrows the list
   * to the organizations an OAuth token was granted (MCP-010); omitted or
   * null, every membership is listed.
   */
  async listMembershipsForUser(
    userId: string,
    onlyOrganizations?: readonly string[] | null,
  ): Promise<UserWorkspaceMembership[]> {
    const memberships = (
      await this.organizationRepository.findMembershipsByUserId(userId)
    ).filter(
      (m) =>
        !onlyOrganizations ||
        onlyOrganizations.includes(m.organization.clerkId),
    );
    return memberships.map((m) => ({
      id: m.organization.id,
      name: m.organization.name,
      slug: m.organization.slug,
      imageUrl: m.organization.imageUrl,
      role: m.role,
    }));
  }

  /**
   * The user's currently selected MCP workspace organization id, or null for
   * the personal scope. Re-validates membership on every read so a revoked
   * member silently falls back to personal (and the stale key is cleared).
   */
  async getActiveWorkspaceOrgId(userId: string): Promise<string | null> {
    const orgId = await this.redisService.get<string>(
      OrganizationService.workspaceKey(userId),
    );
    if (!orgId) {
      return null;
    }
    const stillMember = await this.organizationRepository.isMember(
      userId,
      orgId,
    );
    if (!stillMember) {
      await this.redisService.del(OrganizationService.workspaceKey(userId));
      return null;
    }
    return orgId;
  }

  /**
   * The workspaces an agent credential can act in — the personal scope plus
   * every organization the user belongs to, or only those an OAuth token was
   * granted (`onlyOrganizations`, MCP-010) — with the active one flagged
   * (MCP-006). What `list_workspaces` and `switch_workspace` return.
   */
  async listWorkspaces(
    userId: string,
    onlyOrganizations?: readonly string[] | null,
  ): Promise<WorkspacePicker> {
    const [memberships, activeOrgId] = await Promise.all([
      this.listMembershipsForUser(userId, onlyOrganizations),
      this.getActiveWorkspaceOrgId(userId),
    ]);

    const workspaces: WorkspaceOption[] = [
      {
        id: "personal",
        type: "personal",
        name: "Personal",
        role: null,
        imageUrl: null,
        active: activeOrgId === null,
      },
      ...memberships.map(
        (m): WorkspaceOption => ({
          id: m.id,
          type: "organization",
          name: m.name,
          role: m.role,
          imageUrl: m.imageUrl,
          active: m.id === activeOrgId,
        }),
      ),
    ];

    return { active: activeOrgId ?? "personal", workspaces };
  }

  /**
   * `getActiveWorkspaceOrgId` plus the user's role there, from the same
   * single membership read: what an agent credential needs to build its
   * execution context (DP-201). A revoked member falls back to personal and
   * the stale key is cleared, exactly as there.
   */
  async getActiveWorkspace(
    userId: string,
  ): Promise<{ organizationId: string | null; role: string | null }> {
    const key = OrganizationService.workspaceKey(userId);
    const orgId = await this.redisService.get<string>(key);
    if (!orgId) {
      return { organizationId: null, role: null };
    }
    const role = await this.getMemberRole(userId, orgId);
    if (role === null) {
      await this.redisService.del(key);
      return { organizationId: null, role: null };
    }
    return { organizationId: orgId, role };
  }

  /**
   * Persist the user's chosen MCP workspace. `null` selects the personal
   * scope; an organization id requires a resolved membership. Takes effect on
   * the next MCP request (each request re-resolves the scope from this value).
   */
  async setActiveWorkspace(
    userId: string,
    organizationId: string | null,
  ): Promise<void> {
    const key = OrganizationService.workspaceKey(userId);
    if (!organizationId) {
      await this.redisService.del(key);
      return;
    }
    const isMember = await this.organizationRepository.isMember(
      userId,
      organizationId,
    );
    if (!isMember) {
      throw new ForbiddenException("You are not a member of that organization");
    }
    await this.redisService.set(key, organizationId);
  }
}
