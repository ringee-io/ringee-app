import { BadRequestException } from "@nestjs/common";
import { isUUID } from "class-validator";
import { CurrentUserData, resolveMemberFilter } from "@ringee/platform";
import type { HistoryAgentFilter } from "@ringee/database";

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

/** An ISO-8601 instant, on a day the calendar has. */
export function optionalInstant(
  raw: string | undefined,
  field: string,
): Date | undefined {
  if (raw === undefined || raw === "") return undefined;
  const value = new Date(raw);
  if (Number.isNaN(value.getTime()) || !isCalendarDay(raw))
    throw new BadRequestException(`${field} must be a valid date`);
  return value;
}

/**
 * Whether the `YYYY-MM-DD` a value starts with is a real day. `new Date` rolls
 * an impossible one over instead of refusing it: "2026-02-30" reads as
 * March 2.
 */
function isCalendarDay(raw: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!match) return true;
  const [year, month, day] = match.slice(1).map(Number) as [
    number,
    number,
    number,
  ];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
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
 * Who handled the records (`agentId`): one AI voice agent's id, `any` for
 * every agent's, `none` for only people's. An agent of another workspace is
 * not refused, it just matches nothing: the rows are the workspace's own.
 */
export function optionalAgentFilter(
  raw: string | undefined,
): HistoryAgentFilter | undefined {
  if (raw === undefined || raw === "") return undefined;
  if (raw === "any") return { kind: "any" };
  if (raw === "none") return { kind: "none" };
  if (!isUUID(raw))
    throw new BadRequestException("agentId must be a UUID, any or none");
  return { kind: "agent", agentId: raw };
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
