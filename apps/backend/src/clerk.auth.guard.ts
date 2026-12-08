import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ClerkUserRepository, IS_PUBLIC_KEY } from "@ringee/platform";
import { getAuth } from "@clerk/express";
import {
  CLERK_USER_BAN_REASON,
  OrganizationService,
  UserService,
} from "@ringee/services";
import { UserRepository } from "@ringee/database";

@Injectable()
export class ClerkAuthGuard implements CanActivate {
  private readonly pendingUserSyncs = new Map<string, Promise<string>>();
  private readonly pendingMetadataRepairs = new Map<string, Promise<void>>();

  constructor(
    private reflector: Reflector,
    private readonly organizationService: OrganizationService,
    private readonly userService: UserService,
    private readonly userRepository: UserRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest();

    const { isAuthenticated, orgId, orgRole, userId } = getAuth(request);

    if (!isAuthenticated) {
      throw new UnauthorizedException("Unauthorized");
    }

    const ringeeUser = await this.findCachedUserByClerkId(userId);
    if (
      ringeeUser?.blockedAt &&
      !(await this.restoreMissedClerkUnban(ringeeUser, userId))
    ) {
      throw new ForbiddenException("Account disabled");
    }

    if (orgId) {
      const org = await this.organizationService.getByClerkId(orgId);

      if (!org) {
        throw new UnauthorizedException("Unauthorized");
      }

      request.clerkOrgId = org?.id;
      request.orgRole = orgRole || null;
    }

    request.clerkUserId = userId;
    // Once per request: a route guard (VoiceAgentAccessGuard) and
    // @CurrentUser() may both need the Ringee user, and each lookup is a
    // Clerk API call. The row that owns the login, read above for the block
    // check, is who the request acts as (AUTH-003).
    let resolution: ReturnType<ClerkAuthGuard["resolveRingeeUser"]> | undefined;
    request.resolveRingeeUser = () =>
      (resolution ??= this.resolveRingeeUser(userId, ringeeUser));

    return isAuthenticated;
  }

  /**
   * Repair a missed or already-delivered Clerk unban webhook on the user's
   * first authenticated request. Fail closed if Clerk cannot be reached, and
   * never lift a block created by another Ringee enforcement path.
   */
  private async restoreMissedClerkUnban(
    ringeeUser: { id: string; blockedReason: string | null },
    clerkUserId: string,
  ): Promise<boolean> {
    if (ringeeUser.blockedReason !== CLERK_USER_BAN_REASON) {
      return false;
    }

    try {
      const clerkUser = await ClerkUserRepository.findById(clerkUserId);
      if (clerkUser.banned) {
        return false;
      }

      const unblocked = await this.userService.unblockAccount(
        ringeeUser.id,
        CLERK_USER_BAN_REASON,
      );
      return Boolean(unblocked);
    } catch (error) {
      console.warn(
        `Could not reconcile Clerk access for Ringee user ${ringeeUser.id}`,
        error,
      );
      return false;
    }
  }

  /**
   * The Ringee user a Clerk login acts as (AUTH-003): the `User` row that owns
   * its Clerk id — the row the Clerk webhooks sync and every member picker
   * resolves (`/user/by-clerk-ids`). `privateMetadata.userId` only caches that
   * id. When it names somebody else, the owning row wins and the metadata is
   * repaired: a member assigned to a campaign was otherwise refused it
   * (CMP-002) because the request ran as the id in the metadata.
   *
   * Clerk can redirect a newly-created user before the `user.created` webhook
   * has created the matching local row and stored its UUID in private metadata.
   * Resolve that race on the first authenticated request. The post-signup
   * `/auth/sign-up/continue` page intentionally makes such a request before it
   * renders, so the account is already manageable from Ringee's backoffice
   * while phone verification is still pending.
   */
  private async resolveRingeeUser(
    clerkUserId: string,
    cachedOwner: { id: string } | null,
  ) {
    const clerkUser = await ClerkUserRepository.findById(clerkUserId);
    const privateMetadata = clerkUser.privateMetadata as Record<
      string,
      unknown
    >;
    const metadataUserId = privateMetadata.userId;

    if (typeof metadataUserId === "string" && metadataUserId) {
      const ringeeUserId = await this.loginOwnerId(
        clerkUserId,
        metadataUserId,
        cachedOwner,
      );
      if (ringeeUserId !== metadataUserId) {
        this.repairMetadataUserId(clerkUserId, clerkUser, ringeeUserId);
      }
      return { clerkUser, ringeeUserId };
    }

    let pendingSync = this.pendingUserSyncs.get(clerkUserId);

    if (!pendingSync) {
      pendingSync = this.syncRingeeUser(clerkUserId, clerkUser);
      this.pendingUserSyncs.set(clerkUserId, pendingSync);
    }

    try {
      const ringeeUserId = await pendingSync;
      return { clerkUser, ringeeUserId };
    } finally {
      if (this.pendingUserSyncs.get(clerkUserId) === pendingSync) {
        this.pendingUserSyncs.delete(clerkUserId);
      }
    }
  }

  /**
   * Who a login whose metadata names `metadataUserId` acts as. The owner read
   * for the block check settles the usual case without another query. A
   * disagreement is read again from the database first, so a cached row that
   * no longer owns the login never makes the request act as somebody else.
   * With no row owning the login, the metadata stands, as it always has.
   */
  private async loginOwnerId(
    clerkUserId: string,
    metadataUserId: string,
    cachedOwner: { id: string } | null,
  ): Promise<string> {
    if (!cachedOwner || cachedOwner.id === metadataUserId) {
      return metadataUserId;
    }

    const owner = await this.userRepository.findByClerkId(clerkUserId);
    if (!owner || owner.id === metadataUserId) {
      return metadataUserId;
    }

    console.warn(
      `Clerk user ${clerkUserId} names Ringee user ${metadataUserId} in its metadata, but Ringee user ${owner.id} owns the login; acting as ${owner.id}`,
    );
    return owner.id;
  }

  /**
   * Point the login's metadata back at the user that owns it. The request does
   * not wait: it already acts as the owner, and a failed write is retried by
   * the login's next request. One write at a time per login, because a
   * dashboard opens with many requests at once.
   */
  private repairMetadataUserId(
    clerkUserId: string,
    clerkUser: Awaited<ReturnType<typeof ClerkUserRepository.findById>>,
    ringeeUserId: string,
  ): void {
    if (this.pendingMetadataRepairs.has(clerkUserId)) return;

    const repair = this.userService
      .linkRingeeIdToClerk(clerkUserId, clerkUser, ringeeUserId)
      .catch((error) => {
        console.warn(
          `Could not repair Ringee user metadata for Clerk user ${clerkUserId}`,
          error,
        );
      })
      .finally(() => this.pendingMetadataRepairs.delete(clerkUserId));
    this.pendingMetadataRepairs.set(clerkUserId, repair);
  }

  private async syncRingeeUser(
    clerkUserId: string,
    clerkUser: Awaited<ReturnType<typeof ClerkUserRepository.findById>>,
  ): Promise<string> {
    const existing = await this.findCachedUserByClerkId(clerkUserId);
    const user =
      existing ?? (await this.userRepository.syncFromClerkUser(clerkUser));

    if (!existing) {
      await this.userService.warmUserCache(user).catch((error) => {
        // Authentication must remain available if Redis has a transient
        // outage; PostgreSQL and Clerk are still the sources of truth.
        console.warn(
          `Could not cache Ringee user for Clerk user ${clerkUserId}`,
          error,
        );
      });
    }

    try {
      await ClerkUserRepository.updateMetadata(clerkUserId, {
        privateMetadata: {
          ...(clerkUser.privateMetadata as Record<string, unknown>),
          userId: user.id,
        },
      });
    } catch (error) {
      // The local user is already usable. Do not fail the dashboard if writing
      // the Clerk metadata is briefly unavailable; a later request or webhook
      // will retry the repair.
      console.warn(
        `Could not persist Ringee user metadata for Clerk user ${clerkUserId}`,
        error,
      );
    }

    return user.id;
  }

  private async findCachedUserByClerkId(clerkUserId: string) {
    try {
      return await this.userService.getCachedByClerkId(clerkUserId);
    } catch (error) {
      // Redis is an optimization here, not a signup dependency.
      console.warn(
        `Could not read cached Ringee user for Clerk user ${clerkUserId}`,
        error,
      );
      return this.userRepository.findByClerkId(clerkUserId);
    }
  }
}
