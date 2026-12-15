import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import {
  Prisma,
  Organization,
  OrganizationMembership,
  User,
  UserEmail,
} from "@prisma/client";
import { ClerkOrganization, type OwnershipContext } from "@ringee/platform";
import { randomBytes } from "crypto";

@Injectable()
export class OrganizationRepository {
  constructor(private prisma: PrismaService) {}

  private generateEncryptionKey(): string {
    return randomBytes(32).toString("hex");
  }

  /**
   * Prisma DROPS `undefined` filters rather than matching nothing, so a lookup
   * by an id the caller never had collapses to `where: {}` and this `findFirst`
   * hands back THE FIRST ORGANIZATION IN THE TABLE — another tenant entirely.
   * A blank id has no organization; every lookup below says so first.
   */
  private static missingId(value: string | null | undefined): boolean {
    return typeof value !== "string" || value.trim() === "";
  }

  async findByClerkId(clerkId: string): Promise<Organization | null> {
    if (OrganizationRepository.missingId(clerkId)) return null;
    return this.prisma.organization.findFirst({
      where: { clerkId },
      include: { members: true },
    });
  }

  async findById(id: string): Promise<Organization | null> {
    if (OrganizationRepository.missingId(id)) return null;
    return this.prisma.organization.findFirst({
      where: { id },
      include: { members: true },
    });
  }

  /**
   * All organizations the user belongs to (resolved membership only — pending
   * clerk-only invitations are excluded). Used to list switchable workspaces.
   */
  async findMembershipsByUserId(
    userId: string,
  ): Promise<Array<OrganizationMembership & { organization: Organization }>> {
    return this.prisma.organizationMembership.findMany({
      where: { userId },
      include: { organization: true },
      orderBy: { organization: { name: "asc" } },
    });
  }

  /**
   * Resolved admin memberships of an organization, with each admin's user row
   * and emails. Used to notify the organization about operational failures.
   * Matches both Clerk-style ("org:admin") and plain ("admin") role values.
   */
  async findAdminMembersWithEmails(
    organizationId: string,
  ): Promise<Array<User & { emails: UserEmail[] }>> {
    const memberships = await this.prisma.organizationMembership.findMany({
      where: {
        organizationId,
        userId: { not: null },
        role: { contains: "admin" },
      },
      include: { user: { include: { emails: true } } },
    });
    return memberships
      .map((m) => m.user)
      .filter((u): u is User & { emails: UserEmail[] } => u !== null);
  }

  /**
   * Every resolved member of an organization — admins and members alike —
   * with their user row and all their emails. Used to notify the whole team.
   */
  async findMembersWithEmails(
    organizationId: string,
  ): Promise<Array<User & { emails: UserEmail[] }>> {
    const memberships = await this.prisma.organizationMembership.findMany({
      where: { organizationId, userId: { not: null } },
      include: { user: { include: { emails: true } } },
    });
    return memberships
      .map((m) => m.user)
      .filter((u): u is User & { emails: UserEmail[] } => u !== null);
  }

  /**
   * All resolved members of an organization with their user row + primary email.
   * Pending (clerk-only) invitations are excluded. Used by Ringee Infra to seed
   * Team Member nodes.
   */
  async listMembersWithUsers(
    organizationId: string,
  ): Promise<
    Array<
      OrganizationMembership & { user: (User & { emails: UserEmail[] }) | null }
    >
  > {
    return this.prisma.organizationMembership.findMany({
      where: { organizationId, userId: { not: null } },
      include: { user: { include: { emails: { take: 1 } } } },
      orderBy: { createdAt: "asc" },
    });
  }

  /** Which of `userIds` are administrators of the organization. */
  async listAdminUserIds(
    organizationId: string,
    userIds: string[],
  ): Promise<string[]> {
    if (userIds.length === 0) return [];
    const rows = await this.prisma.organizationMembership.findMany({
      where: { organizationId, userId: { in: userIds }, role: "org:admin" },
      select: { userId: true },
    });
    return rows.flatMap((row) => (row.userId ? [row.userId] : []));
  }

  /** True when the user has a resolved membership in the organization. */
  async isMember(userId: string, organizationId: string): Promise<boolean> {
    const count = await this.prisma.organizationMembership.count({
      where: { userId, organizationId },
    });
    return count > 0;
  }

  /**
   * The user's role in the organization (`org:admin`, `org:member`, …), or
   * null when they are not a member. The same single-row read as `isMember`,
   * for callers that also need the role.
   */
  async findMemberRole(
    userId: string,
    organizationId: string,
  ): Promise<string | null> {
    const membership = await this.prisma.organizationMembership.findFirst({
      where: { userId, organizationId },
      select: { role: true },
    });
    return membership?.role ?? null;
  }

  /**
   * Whether `userId` belongs to the workspace `ctx` names (WRK-001): a current
   * member of the organization, or — a personal workspace has exactly one
   * person — its owner. Never membership in some other organization.
   */
  isWorkspaceMember(
    ctx: OwnershipContext,
    userId: string | null | undefined,
  ): Promise<boolean> {
    if (!userId) return Promise.resolve(false);
    if (!ctx.organizationId) return Promise.resolve(userId === ctx.userId);
    return this.isMember(userId, ctx.organizationId);
  }

  /**
   * Whether `ctx.userId` administers the workspace right now: an organization
   * admin, re-read from the membership, or the owner of a personal workspace
   * (WRK-004).
   */
  async isWorkspaceAdmin(ctx: OwnershipContext): Promise<boolean> {
    if (!ctx.organizationId) return true;
    return (
      await this.listAdminUserIds(ctx.organizationId, [ctx.userId])
    ).includes(ctx.userId);
  }

  findExtension(organizationId: string, membershipId: string) {
    return this.prisma.organizationMembership.findFirst({
      where: {
        id: membershipId,
        organizationId,
        userId: { not: null },
        extension: { not: null },
      },
    });
  }

  async setExtension(
    organizationId: string,
    userId: string,
    extension: string | null,
  ) {
    return this.prisma.organizationMembership.updateMany({
      where: { organizationId, userId },
      data: { extension },
    });
  }

  private mapClerkToPrisma(
    clerkOrg: ClerkOrganization,
  ): Prisma.OrganizationCreateInput {
    return {
      clerkId: clerkOrg.id,
      name: clerkOrg.name,
      slug: clerkOrg.slug ?? null,
      imageUrl: clerkOrg.imageUrl ?? null,
      createdBy: clerkOrg.createdBy ?? null,
    };
  }

  async syncFromClerkOrganization(
    clerkOrg: ClerkOrganization,
  ): Promise<Organization> {
    const existing = await this.findByClerkId(clerkOrg.id);
    const mapped = this.mapClerkToPrisma(clerkOrg);

    if (existing) {
      // Update existing organization (don't regenerate key)
      return this.prisma.organization.update({
        where: { clerkId: clerkOrg.id },
        data: {
          ...mapped,
          updatedAt: new Date(),
        },
        include: { members: true },
      });
    }

    // Create new organization with encryption key
    return this.prisma.organization.create({
      data: {
        ...mapped,
        encryptionKey: this.generateEncryptionKey(),
      },
      include: { members: true },
    });
  }

  async updateFromClerkOrganization(
    clerkOrg: ClerkOrganization,
  ): Promise<Organization> {
    const mapped = this.mapClerkToPrisma(clerkOrg);

    return this.prisma.organization.update({
      where: { clerkId: clerkOrg.id },
      data: {
        ...mapped,
        updatedAt: new Date(),
      },
      include: { members: true },
    });
  }

  async deleteByClerkId(clerkId: string): Promise<void> {
    const org = await this.findByClerkId(clerkId);

    if (!org) {
      throw new Error("Organization not found");
    }

    await this.prisma.organization.delete({
      where: { clerkId },
    });
  }

  async addMembership(
    organizationClerkId: string,
    userClerkId: string,
    role: string,
  ): Promise<void> {
    const org = await this.prisma.organization.findUnique({
      where: { clerkId: organizationClerkId },
    });

    if (!org) {
      throw new Error("Organization not found");
    }

    const user = await this.prisma.user.findUnique({
      where: { clerkId: userClerkId },
    });

    // When the user already exists, create the membership with their userId.
    // Si no existe (invitación pendiente), crear con clerkUserId solamente
    await this.prisma.organizationMembership.upsert({
      where: {
        organizationId_clerkUserId: {
          organizationId: org.id,
          clerkUserId: userClerkId,
        },
      },
      create: {
        organizationId: org.id,
        userId: user?.id,
        clerkUserId: userClerkId,
        role,
      },
      update: {
        userId: user?.id, // Backfill userId once the user exists
        role,
        updatedAt: new Date(),
      },
    });
  }

  async removeMembership(
    organizationClerkId: string,
    userClerkId: string,
  ): Promise<void> {
    const org = await this.prisma.organization.findUnique({
      where: { clerkId: organizationClerkId },
    });

    const user = await this.prisma.user.findUnique({
      where: { clerkId: userClerkId },
    });

    if (!org || !user) {
      return;
    }

    await this.prisma.organizationMembership.deleteMany({
      where: {
        organizationId: org.id,
        userId: user.id,
      },
    });
  }
  async updateCustomerId(
    id: string,
    customerId: string,
  ): Promise<Organization> {
    return this.prisma.organization.update({
      where: { id },
      data: { customerId },
      include: { members: true },
    });
  }
}
