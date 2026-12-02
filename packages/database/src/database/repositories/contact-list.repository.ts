import { Injectable } from "@nestjs/common";
import { CallOutcome, DispositionCategory, Prisma } from "@prisma/client";
import {
  OwnershipContext,
  buildOwnershipData,
  buildOwnershipFilter,
} from "@ringee/platform";
import { PrismaService } from "../prisma.service";
import { workspaceOwnershipSql } from "./workspace-scope";

/** How a contact got into a list. */
export type ContactListEntrySource = "csv" | "manual";

/**
 * Where a contact stands in a list, by the last call to them since they
 * joined it (LIST-006). A disposition's own id is its key; the rest are these.
 */
export const LIST_DISPOSITION_KEY = {
  /** Nobody has called them since they joined the list. */
  notCalled: "not_called",
  /** Called, and the call recorded no outcome or disposition. */
  noDisposition: "no_disposition",
  /** Called only by teammates, whose calls the reader does not see. */
  teammate: "teammate",
  /** `outcome:<CallOutcome>`: a call whose outcome no disposition names. */
  outcomePrefix: "outcome:",
} as const;

/**
 * Whose calls a list's dispositions are read from: the workspace's, or — for
 * an organization member — only `callsUserId`'s own (`resolveMemberFilter`).
 */
export interface ContactListCallScope extends OwnershipContext {
  callsUserId?: string;
}

/** The disposition a key names. */
export interface ContactListDispositionInfo {
  id: string;
  label: string;
  color: string | null;
  category: DispositionCategory;
  canonicalOutcome: CallOutcome | null;
  sortOrder: number;
}

/** One entry's place in the breakdown. */
export interface ContactListEntryDisposition {
  entryId: string;
  /** A disposition's id, or one of {@link LIST_DISPOSITION_KEY}. */
  key: string;
  /** Set when the key is a disposition. */
  disposition: ContactListDispositionInfo | null;
}

/** How many of a list's contacts stand at one key. */
export interface ContactListDispositionCount {
  key: string;
  count: number;
  /** Set when the key is a disposition. */
  disposition: ContactListDispositionInfo | null;
}

/** The columns of `"Disposition" d` a key's disposition is read from. */
const DISPOSITION_COLUMNS = Prisma.sql`
  d.id AS "dispositionId",
  d.label,
  d.color,
  d.category,
  d."canonicalOutcome",
  d."sortOrder"`;

interface DispositionColumns {
  dispositionId: string | null;
  label: string | null;
  color: string | null;
  category: DispositionCategory | null;
  canonicalOutcome: CallOutcome | null;
  sortOrder: number | null;
}

function dispositionOf(
  row: DispositionColumns,
): ContactListDispositionInfo | null {
  if (!row.dispositionId || row.label === null || row.category === null) {
    return null;
  }
  return {
    id: row.dispositionId,
    label: row.label,
    color: row.color,
    category: row.category,
    canonicalOutcome: row.canonicalOutcome,
    sortOrder: row.sortOrder ?? 0,
  };
}

/** Rows per `createMany` when filing contacts into a list. */
const ENTRY_BATCH_SIZE = 1000;

/** A person a list names: who created it, who works it. */
const PERSON_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  imageUrl: true,
  emails: {
    select: { email: true },
    orderBy: { isPrimary: "desc" },
    take: 1,
  },
} satisfies Prisma.UserSelect;

/** A soft-deleted contact is no longer in any list, though its entry stays. */
const LIVE_ENTRY = {
  contact: { deletedAt: null },
} satisfies Prisma.ContactListEntryWhereInput;

const LIST_SELECT = {
  id: true,
  name: true,
  description: true,
  userId: true,
  organizationId: true,
  assignedToId: true,
  createdAt: true,
  updatedAt: true,
  user: { select: PERSON_SELECT },
  assignedTo: { select: PERSON_SELECT },
  _count: { select: { entries: { where: LIVE_ENTRY } } },
} satisfies Prisma.ContactListSelect;

export type ContactListRecord = Prisma.ContactListGetPayload<{
  select: typeof LIST_SELECT;
}>;

const ENTRY_SELECT = {
  id: true,
  source: true,
  createdAt: true,
  contact: {
    select: {
      id: true,
      name: true,
      firstName: true,
      lastName: true,
      phoneNumber: true,
      email: true,
      company: true,
      jobTitle: true,
      lastCallAt: true,
      doNotCall: true,
    },
  },
} satisfies Prisma.ContactListEntrySelect;

export type ContactListEntryRecord = Prisma.ContactListEntryGetPayload<{
  select: typeof ENTRY_SELECT;
}>;

/** A list as the person it is assigned to picks it on the Call page. */
const WORKED_LIST_SELECT = {
  id: true,
  name: true,
  description: true,
  _count: { select: { entries: { where: LIVE_ENTRY } } },
} satisfies Prisma.ContactListSelect;

export type WorkedContactList = Prisma.ContactListGetPayload<{
  select: typeof WORKED_LIST_SELECT;
}>;

/**
 * Still to call: a live contact nobody has called since it joined the list,
 * and one not flagged Do Not Call (LIST-005).
 */
const TO_CALL = {
  calledAt: null,
  contact: { deletedAt: null, doNotCall: false },
} satisfies Prisma.ContactListEntryWhereInput;

const ENTRY_TO_CALL_SELECT = {
  id: true,
  sequence: true,
  createdAt: true,
  skippedAt: true,
  contact: {
    select: {
      id: true,
      name: true,
      firstName: true,
      lastName: true,
      company: true,
      phoneNumber: true,
      timezone: true,
    },
  },
} satisfies Prisma.ContactListEntrySelect;

export type ContactListEntryToCall = Prisma.ContactListEntryGetPayload<{
  select: typeof ENTRY_TO_CALL_SELECT;
}>;

/**
 * Each live entry of the list with its key (LIST-006), as the CTE `entry`
 * (`entryId`, `sequence`, `dispositionId`, `key`), for the statement that
 * follows it to read. `where` narrows the entries, over `e` (the entry) and
 * `ct` (its contact).
 *
 * The call that decides an entry is the latest one to its number since it
 * joined the list — outbound, in the workspace, one that reached the carrier:
 * the calls LIST-005 counts. A call that carries a disposition stands under
 * it; one with only an outcome (an unanswered call, an AI agent's, a bare
 * outcome logged through the API) under the workspace's first disposition
 * for that outcome, so an unanswered call and a "No answer" picked by hand
 * fall together. An entry LIST-005 recorded as called whose call is not
 * matched here — its number stored in another format — still counts as
 * called.
 */
function entryDispositionsSql(
  listId: string,
  scope: ContactListCallScope,
  where: Prisma.Sql = Prisma.empty,
): Prisma.Sql {
  const ownCallsOnly = scope.callsUserId
    ? Prisma.sql`AND c."userId" = ${scope.callsUserId}::uuid`
    : Prisma.empty;
  // A member's teammates may have called the contact: the list knows it was
  // called, but the call is not the member's to see.
  const calledByTeammate = scope.callsUserId
    ? Prisma.sql`WHEN EXISTS (
          SELECT 1
          FROM "Call" o
          WHERE o."toNumber" = ct."phoneNumber"
            AND ${workspaceOwnershipSql(scope, "o")}
            AND o.direction = 'outbound'
            AND o."callControlId" IS NOT NULL
            AND o."createdAt" >= e."createdAt"
        ) THEN ${LIST_DISPOSITION_KEY.teammate}::text`
    : Prisma.empty;

  return Prisma.sql`
    WITH fold AS (
      SELECT DISTINCT ON (d."canonicalOutcome") d."canonicalOutcome" AS outcome, d.id
      FROM "Disposition" d
      WHERE ${workspaceOwnershipSql(scope, "d")}
        AND d."campaignId" IS NULL
        AND d."canonicalOutcome" IS NOT NULL
      ORDER BY d."canonicalOutcome", d."isActive" DESC, d."isDefault" DESC,
        d."sortOrder" ASC, d.id ASC
    ),
    entry AS (
      SELECT
        e.id AS "entryId",
        e.sequence,
        COALESCE(lc."dispositionId", f.id) AS "dispositionId",
        CASE
          WHEN lc.id IS NOT NULL THEN COALESCE(
            lc."dispositionId"::text,
            f.id::text,
            ${LIST_DISPOSITION_KEY.outcomePrefix}::text || lc.outcome::text,
            ${LIST_DISPOSITION_KEY.noDisposition}::text
          )
          ${calledByTeammate}
          WHEN e."calledAt" IS NOT NULL THEN ${LIST_DISPOSITION_KEY.noDisposition}::text
          ELSE ${LIST_DISPOSITION_KEY.notCalled}::text
        END AS key
      FROM "ContactListEntry" e
      JOIN "Contact" ct ON ct.id = e."contactId" AND ct."deletedAt" IS NULL
      LEFT JOIN LATERAL (
        SELECT c.id, c.outcome, c."dispositionId"
        FROM "Call" c
        WHERE c."toNumber" = ct."phoneNumber"
          AND ${workspaceOwnershipSql(scope, "c")}
          AND c.direction = 'outbound'
          AND c."callControlId" IS NOT NULL
          AND c."createdAt" >= e."createdAt"
          ${ownCallsOnly}
        ORDER BY c."createdAt" DESC, c.id DESC
        LIMIT 1
      ) lc ON TRUE
      LEFT JOIN fold f ON lc."dispositionId" IS NULL AND f.outcome = lc.outcome
      WHERE e."listId" = ${listId}::uuid
      ${where}
    )`;
}

/**
 * The contact search of {@link ContactListRepository.listEntries} in SQL: the
 * same columns, matched the way Prisma's `contains` matches them.
 */
function contactSearchSql(search: string): Prisma.Sql {
  const pattern = `%${search}%`;
  return Prisma.sql`AND (
    ct.name ILIKE ${pattern}
    OR ct."firstName" ILIKE ${pattern}
    OR ct."lastName" ILIKE ${pattern}
    OR ct."phoneNumber" LIKE ${pattern}
    OR ct.email ILIKE ${pattern}
    OR ct.company ILIKE ${pattern}
  )`;
}

@Injectable()
export class ContactListRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(
    ctx: OwnershipContext,
    data: { name: string; description: string | null; assignedToId: string },
  ): Promise<ContactListRecord> {
    return this.prisma.contactList.create({
      data: { ...buildOwnershipData(ctx), ...data },
      select: LIST_SELECT,
    });
  }

  /** The list, only when it belongs to the workspace (WRK-002). */
  findInWorkspace(
    ctx: OwnershipContext,
    id: string,
  ): Promise<ContactListRecord | null> {
    return this.prisma.contactList.findFirst({
      where: { id, ...buildOwnershipFilter(ctx) },
      select: LIST_SELECT,
    });
  }

  /** The workspace's lists, newest first; `assignedToId` narrows to one person's. */
  async listInWorkspace(
    ctx: OwnershipContext,
    options: {
      assignedToId?: string;
      search?: string;
      page: number;
      limit: number;
    },
  ): Promise<{ data: ContactListRecord[]; total: number }> {
    const search = options.search?.trim();
    const where: Prisma.ContactListWhereInput = {
      ...buildOwnershipFilter(ctx),
      ...(options.assignedToId ? { assignedToId: options.assignedToId } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" } },
              { description: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [total, data] = await Promise.all([
      this.prisma.contactList.count({ where }),
      this.prisma.contactList.findMany({
        where,
        select: LIST_SELECT,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (options.page - 1) * options.limit,
        take: options.limit,
      }),
    ]);
    return { data, total };
  }

  /**
   * The workspace's oldest list that still exists — an organization's, or the
   * person's own. The onboarding gift is for that list only (BILL-022).
   */
  async firstInWorkspace(ctx: OwnershipContext): Promise<string | null> {
    const first = await this.prisma.contactList.findFirst({
      where: buildOwnershipFilter(ctx),
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    return first?.id ?? null;
  }

  /** Callers load the list through `findInWorkspace` first. */
  update(
    id: string,
    data: {
      name?: string;
      description?: string | null;
      assignedToId?: string;
    },
  ): Promise<ContactListRecord> {
    return this.prisma.contactList.update({
      where: { id },
      data,
      select: LIST_SELECT,
    });
  }

  /** Removes the list and its entries. The contacts themselves stay. */
  async delete(id: string, onlyIfEmpty = false): Promise<void> {
    await this.prisma.contactList.deleteMany({
      where: { id, ...(onlyIfEmpty ? { entries: { none: {} } } : {}) },
    });
  }

  /**
   * Puts contacts in the list in the order given, skipping the ones it already
   * holds, and returns how many went in. The entry `sequence` follows the
   * insert order, which is what keeps a CSV's rows in the file's order.
   *
   * The contacts must already be known to belong to the list's workspace.
   */
  async addEntries(
    listId: string,
    contactIds: string[],
    meta: { source: ContactListEntrySource; addedById: string },
  ): Promise<number> {
    let added = 0;
    for (let i = 0; i < contactIds.length; i += ENTRY_BATCH_SIZE) {
      const { count } = await this.prisma.contactListEntry.createMany({
        data: contactIds.slice(i, i + ENTRY_BATCH_SIZE).map((contactId) => ({
          listId,
          contactId,
          source: meta.source,
          addedById: meta.addedById,
        })),
        skipDuplicates: true,
      });
      added += count;
    }
    return added;
  }

  async removeEntry(listId: string, contactId: string): Promise<boolean> {
    const { count } = await this.prisma.contactListEntry.deleteMany({
      where: { listId, contactId },
    });
    return count > 0;
  }

  /** The list's live contacts in the order it is worked in. */
  async listEntries(
    listId: string,
    options: { search?: string; page: number; limit: number },
  ): Promise<{ data: ContactListEntryRecord[]; total: number }> {
    const search = options.search?.trim();
    const where: Prisma.ContactListEntryWhereInput = {
      listId,
      contact: {
        deletedAt: null,
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { firstName: { contains: search, mode: "insensitive" } },
                { lastName: { contains: search, mode: "insensitive" } },
                { phoneNumber: { contains: search } },
                { email: { contains: search, mode: "insensitive" } },
                { company: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
    };

    const [total, data] = await Promise.all([
      this.prisma.contactListEntry.count({ where }),
      this.prisma.contactListEntry.findMany({
        where,
        select: ENTRY_SELECT,
        orderBy: { sequence: "asc" },
        skip: (options.page - 1) * options.limit,
        take: options.limit,
      }),
    ]);
    return { data, total };
  }

  /**
   * {@link listEntries}, narrowed to the entries whose key (LIST-006) is one
   * of `keys`, each with its key.
   */
  async listEntriesByDisposition(
    listId: string,
    scope: ContactListCallScope,
    options: { keys: string[]; search?: string; page: number; limit: number },
  ): Promise<{
    data: ContactListEntryRecord[];
    keys: ContactListEntryDisposition[];
    total: number;
  }> {
    const search = options.search?.trim();
    const rows = await this.prisma.$queryRaw<
      ({
        total: number;
        entryId: string | null;
        key: string | null;
      } & DispositionColumns)[]
    >(Prisma.sql`
      ${entryDispositionsSql(
        listId,
        scope,
        search ? contactSearchSql(search) : Prisma.empty,
      )},
      matched AS MATERIALIZED (
        SELECT entry."entryId", entry.sequence, entry.key, entry."dispositionId"
        FROM entry
        WHERE entry.key = ANY(${options.keys}::text[])
      )
      SELECT counted.total, page."entryId", page.key, ${DISPOSITION_COLUMNS}
      FROM (SELECT COUNT(*)::int AS total FROM matched) counted
      LEFT JOIN LATERAL (
        SELECT matched.*
        FROM matched
        ORDER BY matched.sequence ASC
        OFFSET ${(options.page - 1) * options.limit}
        LIMIT ${options.limit}
      ) page ON TRUE
      LEFT JOIN "Disposition" d ON d.id = page."dispositionId"
      ORDER BY page.sequence ASC
    `);

    const keys = rows.flatMap((row) =>
      row.entryId && row.key
        ? [
            {
              entryId: row.entryId,
              key: row.key,
              disposition: dispositionOf(row),
            },
          ]
        : [],
    );
    const found = keys.length
      ? await this.prisma.contactListEntry.findMany({
          where: {
            listId,
            id: { in: keys.map((row) => row.entryId) },
            ...LIVE_ENTRY,
          },
          select: ENTRY_SELECT,
        })
      : [];
    const byId = new Map(found.map((entry) => [entry.id, entry]));
    return {
      data: keys.flatMap((row) => byId.get(row.entryId) ?? []),
      keys,
      total: rows[0]?.total ?? 0,
    };
  }

  /** The key (LIST-006) of each of the list's entries in `entryIds`. */
  async findEntryDispositions(
    listId: string,
    scope: ContactListCallScope,
    entryIds: string[],
  ): Promise<ContactListEntryDisposition[]> {
    if (entryIds.length === 0) return [];
    const rows = await this.prisma.$queryRaw<
      ({ entryId: string; key: string } & DispositionColumns)[]
    >(Prisma.sql`
      ${entryDispositionsSql(
        listId,
        scope,
        Prisma.sql`AND e.id = ANY(${entryIds}::uuid[])`,
      )}
      SELECT entry."entryId", entry.key, ${DISPOSITION_COLUMNS}
      FROM entry
      LEFT JOIN "Disposition" d ON d.id = entry."dispositionId"
    `);
    return rows.map((row) => ({
      entryId: row.entryId,
      key: row.key,
      disposition: dispositionOf(row),
    }));
  }

  /** How many of the list's live contacts stand at each key (LIST-006). */
  async countByDisposition(
    listId: string,
    scope: ContactListCallScope,
  ): Promise<ContactListDispositionCount[]> {
    const rows = await this.prisma.$queryRaw<
      ({ key: string; count: number } & DispositionColumns)[]
    >(Prisma.sql`
      ${entryDispositionsSql(listId, scope)}
      SELECT entry.key, COUNT(*)::int AS count, ${DISPOSITION_COLUMNS}
      FROM entry
      LEFT JOIN "Disposition" d ON d.id = entry."dispositionId"
      GROUP BY entry.key, d.id
    `);
    return rows.map((row) => ({
      key: row.key,
      count: row.count,
      disposition: dispositionOf(row),
    }));
  }

  /** The workspace's lists assigned to `userId`, newest first. */
  listAssignedTo(
    ctx: OwnershipContext,
    userId: string,
    limit: number,
  ): Promise<WorkedContactList[]> {
    return this.prisma.contactList.findMany({
      where: { ...buildOwnershipFilter(ctx), assignedToId: userId },
      select: WORKED_LIST_SELECT,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: limit,
    });
  }

  /** The list, only when it is in the workspace and assigned to `userId`. */
  findAssignedTo(
    ctx: OwnershipContext,
    listId: string,
    userId: string,
  ): Promise<WorkedContactList | null> {
    return this.prisma.contactList.findFirst({
      where: { id: listId, ...buildOwnershipFilter(ctx), assignedToId: userId },
      select: WORKED_LIST_SELECT,
    });
  }

  /** How many contacts each list still has to call. */
  async countToCall(listIds: string[]): Promise<Map<string, number>> {
    if (listIds.length === 0) return new Map();
    const rows = await this.prisma.contactListEntry.groupBy({
      by: ["listId"],
      where: { listId: { in: listIds }, ...TO_CALL },
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.listId, row._count._all]));
  }

  /**
   * One page of the list's contacts still to call, in the order "Call next"
   * offers them: never skipped ones by `sequence`, or — with `skipped` — the
   * skipped ones, longest skipped first. `after` is the last entry of the
   * previous page.
   */
  listToCall(
    listId: string,
    options: {
      skipped: boolean;
      after?: Pick<ContactListEntryToCall, "sequence" | "skippedAt">;
      limit: number;
    },
  ): Promise<ContactListEntryToCall[]> {
    const { after } = options;
    let where: Prisma.ContactListEntryWhereInput;
    if (!options.skipped) {
      where = {
        skippedAt: null,
        ...(after ? { sequence: { gt: after.sequence } } : {}),
      };
    } else if (after?.skippedAt) {
      where = {
        OR: [
          { skippedAt: { gt: after.skippedAt } },
          { skippedAt: after.skippedAt, sequence: { gt: after.sequence } },
        ],
      };
    } else {
      where = { skippedAt: { not: null } };
    }

    return this.prisma.contactListEntry.findMany({
      where: { listId, ...TO_CALL, ...where },
      select: ENTRY_TO_CALL_SELECT,
      orderBy: options.skipped
        ? [{ skippedAt: "asc" }, { sequence: "asc" }]
        : { sequence: "asc" },
      take: options.limit,
    });
  }

  /**
   * Records that each entry's contact has been called since it joined the
   * list. The first call recorded stays.
   */
  async markCalled(entries: { id: string; at: Date }[]): Promise<void> {
    if (entries.length === 0) return;
    await this.prisma.$transaction(
      entries.map((entry) =>
        this.prisma.contactListEntry.updateMany({
          where: { id: entry.id, calledAt: null },
          data: { calledAt: entry.at },
        }),
      ),
    );
  }

  /**
   * Sends an entry still to call to the back of its list. False when the list
   * holds no such entry, or its contact has already been called.
   */
  async skipEntry(listId: string, entryId: string, at: Date): Promise<boolean> {
    const { count } = await this.prisma.contactListEntry.updateMany({
      where: { id: entryId, listId, calledAt: null },
      data: { skippedAt: at },
    });
    return count > 0;
  }

  /** Which of the workspace's lists assigned to `userId` hold each contact. */
  listsHolding(
    ctx: OwnershipContext,
    userId: string,
    contactIds: string[],
  ): Promise<{ contactId: string; list: { id: string; name: string } }[]> {
    if (contactIds.length === 0) return Promise.resolve([]);
    return this.prisma.contactListEntry.findMany({
      where: {
        contactId: { in: contactIds },
        list: { ...buildOwnershipFilter(ctx), assignedToId: userId },
      },
      select: { contactId: true, list: { select: { id: true, name: true } } },
      orderBy: [{ list: { name: "asc" } }, { listId: "asc" }],
    });
  }
}
