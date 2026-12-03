import { BadRequestException } from "@nestjs/common";
import { isUUID } from "class-validator";
import { CurrentUserData, resolveMemberFilter } from "@ringee/platform";

/**
 * Query parameters shared by the two history screens — Activities
 * (`GET /telephony/calls`) and Callbacks (`GET /callbacks`) — and their
 * summary and filter-option routes. A malformed value is a 400 here, never a
 * failed query further down.
 */

/** An id the client sends to narrow a list; checked, never trusted further. */
export function optionalUuid(
  raw: string | undefined,
  field: string,
): string | undefined {
  if (raw === undefined || raw === "") return undefined;
  if (!isUUID(raw)) throw new BadRequestException(`${field} must be a UUID`);
  return raw;
}

/** A free-text value (a search, a company, a phone number), trimmed. */
export function optionalText(
  raw: string | undefined,
  field: string,
  max = 200,
): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string")
    throw new BadRequestException(`${field} must be a single value`);
  const value = raw.trim();
  if (!value) return undefined;
  if (value.length > max)
    throw new BadRequestException(`${field} must be at most ${max} characters`);
  return value;
}

/** An ISO-8601 instant. */
export function optionalInstant(
  raw: string | undefined,
  field: string,
): Date | undefined {
  if (raw === undefined || raw === "") return undefined;
  const value = new Date(raw);
  if (Number.isNaN(value.getTime()))
    throw new BadRequestException(`${field} must be a valid date`);
  return value;
}

/** One of a fixed set of values. */
export function optionalChoice<T extends string>(
  raw: string | undefined,
  field: string,
  choices: readonly T[],
): T | undefined {
  if (raw === undefined || raw === "") return undefined;
  if (!choices.includes(raw as T))
    throw new BadRequestException(
      `${field} must be one of: ${choices.join(", ")}`,
    );
  return raw as T;
}

/**
 * Who is looking at a history screen, as the server decides it — never from
 * what the client claims.
 *
 * - `userId`: the person the rows are narrowed to. An org member is always
 *   themselves; an admin may name a member (`"me"` is themselves) or nobody;
 *   a freelancer's workspace is already only theirs.
 * - `viewerMemberId`: set for an org member, whose lists and linked records
 *   are their own (LIST-001).
 * - `seesTeam`: whether to offer other people as a filter — an admin of an
 *   organization.
 */
export function historyViewer(
  user: CurrentUserData,
  requestedUserId?: string,
): { userId?: string; viewerMemberId?: string; seesTeam: boolean } {
  const requested =
    requestedUserId === "me"
      ? user.id
      : requestedUserId === "null" || requestedUserId === "undefined"
        ? undefined
        : optionalUuid(requestedUserId, "userId");
  return {
    userId: resolveMemberFilter(user, requested),
    viewerMemberId: resolveMemberFilter(user),
    seesTeam: !!user.activeOrgId && user.activeOrgRole === "org:admin",
  };
}
