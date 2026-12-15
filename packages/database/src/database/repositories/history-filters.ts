import { Prisma } from "@prisma/client";
import { OwnershipContext, buildOwnershipFilter } from "@ringee/platform";
import type { PrismaService } from "../prisma.service";

/**
 * Filters shared by the two history screens — Activities (calls) and
 * Callbacks: the search box, the "Ringee number" a call went through and the
 * lists a contact belongs to. One definition, so the two screens find the same
 * person and the same line the same way.
 */

/** The `direction` values an inbound call has been stored with. */
export const INBOUND_DIRECTIONS = ["inbound", "incoming"];

/** A call that came in. */
export const inboundCallWhere: Prisma.CallWhereInput = {
  direction: { in: INBOUND_DIRECTIONS },
};

/**
 * A call that went out. Rows from before `direction` was stored have none and
 * were all web-dialer calls, so a missing direction counts as outbound.
 */
export const outboundCallWhere: Prisma.CallWhereInput = {
  OR: [{ direction: null }, { direction: { notIn: INBOUND_DIRECTIONS } }],
};

/**
 * The calls that went through one of the workspace's numbers: the number
 * dialed out from on an outbound call, the number called on an inbound one.
 */
export function callLineWhere(line: string): Prisma.CallWhereInput {
  return {
    OR: [
      { AND: [inboundCallWhere, { toNumber: line }] },
      { AND: [outboundCallWhere, { fromNumber: line }] },
    ],
  };
}

/** `Call.source` on a call an AI voice agent placed or answered. */
const AI_VOICE_AGENT_CALL_SOURCE = "ai_voice_agent";

/**
 * Who handled the records a history screen lists. AI voice agents work the
 * same calls and callbacks people do, so a workspace measures them the same
 * way: one agent's records, every agent's, or only people's (CALL-016).
 */
export type HistoryAgentFilter =
  | { kind: "agent"; agentId: string }
  | { kind: "any" }
  | { kind: "none" };

/**
 * A call an AI voice agent placed or answered, by either mark it carries: its
 * source, or the agent call bound to it.
 */
const AGENT_CALL_WHERE: Prisma.CallWhereInput = {
  OR: [
    { source: AI_VOICE_AGENT_CALL_SOURCE },
    { aiVoiceAgentCall: { isNot: null } },
  ],
};

/**
 * The calls an agent filter keeps. One agent's calls are the ones it placed or
 * answered and the ones it took over from another agent (AGENT-021): a call
 * two agents worked counts for both. Only people's calls carry neither mark —
 * written without `NOT`, which would drop the rows whose source is null.
 */
export function callAgentWhere(
  filter: HistoryAgentFilter,
): Prisma.CallWhereInput {
  switch (filter.kind) {
    case "any":
      return AGENT_CALL_WHERE;
    case "none":
      return {
        AND: [
          {
            OR: [
              { source: null },
              { source: { not: AI_VOICE_AGENT_CALL_SOURCE } },
            ],
          },
          { aiVoiceAgentCall: { is: null } },
        ],
      };
    case "agent":
      return {
        aiVoiceAgentCall: {
          is: {
            OR: [
              { agentId: filter.agentId },
              { participants: { some: { agentId: filter.agentId } } },
            ],
          },
        },
      };
  }
}

/** SQL equivalent of callAgentWhere for aggregate queries with a Call alias. */
export function callAgentSql(
  filter: HistoryAgentFilter | undefined,
  callId: Prisma.Sql,
  source: Prisma.Sql,
): Prisma.Sql {
  if (!filter) return Prisma.empty;
  const relation = (agent: Prisma.Sql) => Prisma.sql`EXISTS (
    SELECT 1 FROM "AiVoiceAgentCall" ac
    WHERE ac."callId" = ${callId} ${agent}
  )`;
  if (filter.kind === "any")
    return Prisma.sql`AND (${source} = ${AI_VOICE_AGENT_CALL_SOURCE} OR ${relation(Prisma.empty)})`;
  if (filter.kind === "none")
    return Prisma.sql`AND ${source} IS DISTINCT FROM ${AI_VOICE_AGENT_CALL_SOURCE} AND NOT ${relation(Prisma.empty)}`;
  return Prisma.sql`AND ${relation(Prisma.sql`AND (
    ac."agentId" = ${filter.agentId}::uuid OR EXISTS (
      SELECT 1 FROM "AiVoiceAgentCallParticipant" p
      WHERE p."agentCallId" = ac.id AND p."agentId" = ${filter.agentId}::uuid
    )
  )`)}`;
}

/**
 * The calls a viewer may open (CALL-016): every call of the workspace for
 * whoever runs it, only their own for an org member. `memberId` is that
 * member's id; leave it out for a freelancer or an admin.
 */
export function visibleCallWhere(
  ctx: OwnershipContext,
  memberId?: string,
): Prisma.CallWhereInput {
  return {
    ...buildOwnershipFilter(ctx),
    ...(memberId ? { userId: memberId } : {}),
  };
}

/**
 * The digits of a search that reads as a phone number — "305 555 0164",
 * "(305) 555-0164", "+1 305…" — so it matches the stored E.164 number however
 * it was typed. `null` for anything else (a name, a company, fewer than three
 * digits).
 */
export function phoneDigitsOf(term: string): string | null {
  const digits = term.replace(/\D/g, "");
  if (digits.length < 3) return null;
  return /^[+\d\s().-]+$/.test(term) ? digits : null;
}

/** The contacts a search names: by name, company or phone number. */
export function contactSearchWhere(term: string): Prisma.ContactWhereInput[] {
  const digits = phoneDigitsOf(term);
  return [
    { name: { contains: term, mode: "insensitive" } },
    { firstName: { contains: term, mode: "insensitive" } },
    { lastName: { contains: term, mode: "insensitive" } },
    { company: { contains: term, mode: "insensitive" } },
    { phoneNumber: { contains: digits ?? term } },
  ];
}

/**
 * The contact lists a viewer may see (LIST-001): every list of the workspace
 * for whoever runs it, only the lists assigned to them for an org member.
 * `assigneeId` is that member's id; leave it out for a freelancer or an admin.
 */
export function visibleListWhere(
  ctx: OwnershipContext,
  assigneeId?: string,
): Prisma.ContactListWhereInput {
  return {
    ...buildOwnershipFilter(ctx),
    ...(assigneeId ? { assignedToId: assigneeId } : {}),
  };
}

/** Contacts in one list the viewer may see. */
export function contactInListWhere(
  ctx: OwnershipContext,
  listId: string,
  assigneeId?: string,
): Prisma.ContactWhereInput {
  return {
    listEntries: {
      some: { listId, list: visibleListWhere(ctx, assigneeId) },
    },
  };
}

/**
 * The lists that hold each contact, among the ones the viewer may see,
 * alphabetically — what a history row names under its campaign.
 */
export async function listsHoldingContacts(
  prisma: Pick<PrismaService, "contactListEntry">,
  ctx: OwnershipContext,
  contactIds: string[],
  assigneeId?: string,
): Promise<Map<string, { id: string; name: string }[]>> {
  const byContact = new Map<string, { id: string; name: string }[]>();
  const ids = [...new Set(contactIds)];
  if (ids.length === 0) return byContact;
  const entries = await prisma.contactListEntry.findMany({
    where: {
      contactId: { in: ids },
      list: visibleListWhere(ctx, assigneeId),
    },
    select: { contactId: true, list: { select: { id: true, name: true } } },
    orderBy: [{ list: { name: "asc" } }, { listId: "asc" }],
  });
  for (const entry of entries) {
    const lists = byContact.get(entry.contactId) ?? [];
    lists.push(entry.list);
    byContact.set(entry.contactId, lists);
  }
  return byContact;
}
