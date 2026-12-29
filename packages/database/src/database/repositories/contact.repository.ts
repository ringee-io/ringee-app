import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import {
  Prisma,
  Contact,
  Call,
  CallbackStatus,
  CallOutcome,
  MeetingStatus,
} from "@prisma/client";
import {
  OwnershipContext,
  buildOwnershipFilter,
  normalizePhoneE164,
} from "@ringee/platform";
import { replaceContactTags } from "./tag.repository";
import { workspaceOwnershipSql } from "./workspace-scope";

/**
 * The lock every write that gives a workspace's contact a number takes on that
 * number — a create, an upsert's find-or-create, a move to a new number — for
 * the rest of its transaction. It releases with the transaction, even if the
 * process dies.
 */
function lockContactPhone(
  tx: Prisma.TransactionClient,
  ctx: OwnershipContext,
  phoneNumber: string,
) {
  const workspace = ctx.organizationId
    ? `org:${ctx.organizationId}`
    : `user:${ctx.userId}`;
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`contact-phone:${workspace}:${phoneNumber}`}, 0))`;
}

/** A contact row with the multi-value email/phone relations needed for dedup. */
export type ContactDedupMatch = Prisma.ContactGetPayload<{
  include: { emails: true; phones: true };
}>;

/** A contact row with its single most-recent call (outcome + time) attached. */
export type ContactWithLastCall = Prisma.ContactGetPayload<{
  include: { calls: { select: { outcome: true; createdAt: true } } };
}>;

const CONTACT_WITH_LATEST_NOTES_SELECT = {
  id: true,
  name: true,
  firstName: true,
  lastName: true,
  phoneNumber: true,
  email: true,
  company: true,
  jobTitle: true,
  locationCity: true,
  locationRegion: true,
  locationCountry: true,
  tags: {
    where: { tag: { deletedAt: null } },
    select: { tag: { select: { name: true } } },
  },
  _count: { select: { notes: { where: { deletedAt: null } } } },
} satisfies Prisma.ContactSelect;

/** A contact with the history its detail view shows. */
const CONTACT_DETAIL_INCLUDE = {
  notes: { where: { deletedAt: null }, orderBy: { createdAt: "desc" } },
  calls: { orderBy: { createdAt: "desc" }, take: 20 },
  meetings: { orderBy: { scheduledAt: "desc" } },
  tags: { include: { tag: true } },
  phones: { orderBy: { isPrimary: "desc" } },
  emails: { orderBy: { isPrimary: "desc" } },
  affiliations: {
    include: { company: true },
    orderBy: { isPrimary: "desc" },
  },
} satisfies Prisma.ContactInclude;

const CONTACT_BRIEF_SELECT = {
  id: true,
  jobTitle: true,
  email: true,
  company: true,
  revenue: true,
  companySize: true,
  linkedinUrl: true,
  websiteUrl: true,
  locationCity: true,
  locationRegion: true,
  locationCountry: true,
  affiliations: {
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
    take: 1,
    select: {
      company: {
        select: {
          name: true,
          industry: true,
          revenueRange: true,
          employeeCountRange: true,
          employeeCount: true,
          website: true,
          domain: true,
          linkedinUrl: true,
        },
      },
    },
  },
} satisfies Prisma.ContactSelect;

/** A contact as the Call page introduces it (`findBriefForOwner`). */
export type ContactBrief = Prisma.ContactGetPayload<{
  select: typeof CONTACT_BRIEF_SELECT;
}>;

/** Who a contact is, its tags, and its latest notes with their authors. */
export type ContactWithLatestNotes = Prisma.ContactGetPayload<{
  select: typeof CONTACT_WITH_LATEST_NOTES_SELECT & {
    notes: {
      select: {
        content: true;
        createdAt: true;
        user: { select: { firstName: true; lastName: true } };
      };
    };
  };
}>;

@Injectable()
export class ContactRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    ctx: OwnershipContext,
    data: Omit<Prisma.ContactCreateInput, "user" | "organization">,
  ): Promise<Contact> {
    return this.prisma.contact.create({
      data: {
        ...data,
        user: { connect: { id: ctx.userId } },
        organization: ctx.organizationId
          ? { connect: { id: ctx.organizationId } }
          : undefined,
      },
    });
  }

  /**
   * Creates the contact for a number unless the workspace already has a live
   * one, and says which happened.
   *
   * The check and the write are one step because nothing else makes them one:
   * `Contact` has no unique index over a live number (its
   * `@@unique([userId, phoneNumber, deletedAt])` includes a nullable column,
   * and PostgreSQL treats every NULL as distinct), so "find, then create" lets
   * simultaneous callers each create the contact. A transaction-scoped
   * advisory lock on the workspace and number serialises them instead, and
   * releases with the transaction even if the process dies. It orders only the
   * callers that come through here.
   */
  async createUnlessPhoneTaken(
    ctx: OwnershipContext,
    phoneNumber: string,
    data: Omit<Prisma.ContactCreateInput, "user" | "organization">,
    crmIdentity?: Pick<
      Prisma.CrmContactLinkUncheckedCreateInput,
      "connectionId" | "provider" | "externalId"
    >,
  ): Promise<{ contact: Contact; created: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      await lockContactPhone(tx, ctx, phoneNumber);
      // Reserve the external identity before any local creation. The link's
      // unique key serializes imports even when the CRM has changed the phone.
      const link = crmIdentity
        ? await tx.crmContactLink.upsert({
            where: {
              connectionId_externalType_externalId: {
                connectionId: crmIdentity.connectionId,
                externalType: "person",
                externalId: crmIdentity.externalId,
              },
            },
            create: { ...crmIdentity, externalType: "person" },
            update: { updatedAt: new Date() },
          })
        : null;
      const scope = { ...buildOwnershipFilter(ctx), deletedAt: null };
      if (link?.contactId) {
        const contact = await tx.contact.findFirstOrThrow({
          where: { ...scope, id: link.contactId },
        });
        return { contact, created: false };
      }
      const existing = await tx.contact.findFirst({
        where: { ...scope, phoneNumber },
      });
      const contact =
        existing ??
        (await tx.contact.create({
          data: {
            ...data,
            user: { connect: { id: ctx.userId } },
            organization: ctx.organizationId
              ? { connect: { id: ctx.organizationId } }
              : undefined,
          },
        }));
      if (link)
        await tx.crmContactLink.update({
          where: { id: link.id },
          data: { contactId: contact.id },
        });
      return { contact, created: !existing };
    });
  }

  async findById(id: string): Promise<Contact | null> {
    return this.prisma.contact.findFirst({
      where: { id, deletedAt: null },
      include: CONTACT_DETAIL_INCLUDE,
    });
  }

  /** {@link findById}, but only when the contact belongs to the workspace. */
  async findDetailForOwner(
    ctx: OwnershipContext,
    id: string,
    memberUserId?: string,
  ): Promise<(Contact & { calls: Call[] }) | null> {
    const contact = await this.prisma.contact.findFirst({
      where: { id, deletedAt: null, ...buildOwnershipFilter(ctx) },
      include: { ...CONTACT_DETAIL_INCLUDE, calls: false },
    });
    if (!contact) return null;
    const calls = await this.findCallHistory(ctx, [contact], {
      memberUserId,
      limit: 20,
    });
    return {
      ...contact,
      calls,
      lastCallAt:
        calls[0]?.createdAt ?? (memberUserId ? null : contact.lastCallAt),
    };
  }

  /**
   * Include legacy calls whose webhook arrived before their contact existed.
   * Only an unlinked call to an unambiguous complete international number is
   * eligible; an explicit link always wins. Both sides are workspace-scoped.
   */
  private async callHistoryWhere(
    ctx: OwnershipContext,
    contacts: Array<{
      id: string;
      phoneNumber: string;
      phones?: Array<{ phone: string; phoneE164: string | null }>;
    }>,
    memberUserId?: string,
    limitPerNumber = 1,
  ): Promise<Prisma.CallWhereInput> {
    const numbers = new Set<string>();
    const addNumber = (phone: string | null) => {
      if (!phone?.trim().startsWith("+")) return;
      const normalized = normalizePhoneE164(phone);
      if (!normalized || !/^\+[1-9]\d{6,14}$/.test(normalized)) return;
      numbers.add(phone);
      numbers.add(normalized);
    };
    for (const contact of contacts) {
      addNumber(contact.phoneNumber);
      for (const phone of contact.phones ?? []) {
        addNumber(phone.phone);
        addNumber(phone.phoneE164);
      }
    }
    const phones = [...numbers];
    const owners = await this.findPhoneOwners(ctx, phones);
    const numberOwners = new Map<string, Set<string>>();
    for (const owner of owners) {
      const normalized = normalizePhoneE164(owner.phone);
      if (!normalized) continue;
      const ids = numberOwners.get(normalized) ?? new Set<string>();
      ids.add(owner.id);
      numberOwners.set(normalized, ids);
    }
    const contactIds = new Set(contacts.map((contact) => contact.id));
    const unambiguous = [
      ...new Set([...phones, ...owners.map((owner) => owner.phone)]),
    ].filter((phone) => {
      const ids = numberOwners.get(normalizePhoneE164(phone) ?? "");
      return ids?.size === 1 && contactIds.has([...ids][0]!);
    });
    const digits = [
      ...new Set(
        unambiguous.map((phone) => normalizePhoneE164(phone)!.slice(1)),
      ),
    ];
    const unlinked = digits.length
      ? await this.prisma.$queryRaw<Array<{ id: string }>>`
          SELECT ranked."id" FROM (
            SELECT c."id", row_number() OVER (
              PARTITION BY CASE WHEN c.direction IN ('inbound', 'incoming')
                THEN regexp_replace(c."fromNumber", '[^0-9]', '', 'g')
                ELSE regexp_replace(c."toNumber", '[^0-9]', '', 'g') END
              ORDER BY c."createdAt" DESC, c."id" DESC
            ) AS position
            FROM "Call" c
            WHERE ${workspaceOwnershipSql(ctx, "c")}
              ${memberUserId ? Prisma.sql`AND c."userId" = ${memberUserId}::uuid` : Prisma.empty}
              AND c."contactId" IS NULL
              AND (
                (c.direction IN ('inbound', 'incoming') AND c."fromNumber" LIKE '+%'
                  AND regexp_replace(c."fromNumber", '[^0-9]', '', 'g') IN (${Prisma.join(digits)}))
                OR (c.direction IN ('outbound', 'outgoing') AND c."toNumber" LIKE '+%'
                  AND regexp_replace(c."toNumber", '[^0-9]', '', 'g') IN (${Prisma.join(digits)}))
              )
          ) ranked WHERE ranked.position <= ${limitPerNumber}
        `
      : [];
    return {
      ...buildOwnershipFilter(ctx),
      ...(memberUserId ? { userId: memberUserId } : {}),
      OR: [
        { contactId: { in: [...contactIds] } },
        ...(unlinked.length
          ? [
              {
                contactId: null,
                id: { in: unlinked.map((call) => call.id) },
              },
            ]
          : []),
      ],
    };
  }

  /** Full international matches, including punctuation in legacy primary phones. */
  private async findPhoneOwners(ctx: OwnershipContext, phones: string[]) {
    const digits = [
      ...new Set(
        phones.flatMap((phone) => {
          if (!phone.trim().startsWith("+")) return [];
          const normalized = normalizePhoneE164(phone);
          return normalized && /^\+[1-9]\d{6,14}$/.test(normalized)
            ? [normalized.slice(1)]
            : [];
        }),
      ),
    ];
    if (!digits.length) return [];
    return this.prisma.$queryRaw<Array<{ id: string; phone: string }>>`
      SELECT c."id", c."phoneNumber" AS phone FROM "Contact" c
      WHERE ${workspaceOwnershipSql(ctx, "c")} AND c."deletedAt" IS NULL
        AND c."phoneNumber" LIKE '+%'
        AND regexp_replace(c."phoneNumber", '[^0-9]', '', 'g') IN (${Prisma.join(digits)})
      UNION
      SELECT c."id", n.phone FROM "Contact" c
      JOIN "ContactPhone" p ON p."contactId" = c."id"
      CROSS JOIN LATERAL (VALUES (p.phone), (p."phoneE164")) AS n(phone)
      WHERE ${workspaceOwnershipSql(ctx, "c")} AND c."deletedAt" IS NULL
        AND n.phone LIKE '+%'
        AND regexp_replace(n.phone, '[^0-9]', '', 'g') IN (${Prisma.join(digits)})
    `;
  }

  async findCallHistory(
    ctx: OwnershipContext,
    contacts: Array<{
      id: string;
      phoneNumber: string;
      phones?: Array<{ phone: string; phoneE164: string | null }>;
    }>,
    options: { memberUserId?: string; limit?: number } = {},
  ): Promise<Call[]> {
    if (!contacts.length) return [];
    return this.prisma.call.findMany({
      where: await this.callHistoryWhere(
        ctx,
        contacts,
        options.memberUserId,
        options.limit ?? 20,
      ),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: options.limit ?? 20,
    });
  }

  async findByIdForOwner(
    ctx: OwnershipContext,
    id: string,
  ): Promise<Contact | null> {
    return this.prisma.contact.findFirst({
      where: { id, deletedAt: null, ...buildOwnershipFilter(ctx) },
    });
  }

  /**
   * What the Call page shows about a contact before calling them: role,
   * where they are, their links, and their primary company's profile.
   * Only when the contact belongs to the workspace.
   */
  async findBriefForOwner(
    ctx: OwnershipContext,
    id: string,
  ): Promise<ContactBrief | null> {
    return this.prisma.contact.findFirst({
      where: { id, deletedAt: null, ...buildOwnershipFilter(ctx) },
      select: CONTACT_BRIEF_SELECT,
    });
  }

  /**
   * A contact of the workspace as a notification shows it: who they are, their
   * tags, and their `noteLimit` most recent notes, newest first. `_count.notes`
   * says how many there are in all.
   */
  async findWithLatestNotesForOwner(
    ctx: OwnershipContext,
    id: string,
    noteLimit: number,
  ): Promise<ContactWithLatestNotes | null> {
    return this.prisma.contact.findFirst({
      where: { id, deletedAt: null, ...buildOwnershipFilter(ctx) },
      select: {
        ...CONTACT_WITH_LATEST_NOTES_SELECT,
        notes: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
          take: noteLimit,
          select: {
            content: true,
            createdAt: true,
            user: { select: { firstName: true, lastName: true } },
          },
        },
      },
    });
  }

  /**
   * Minimal read of a contact — no relations. `findById` eager-loads calls,
   * notes, meetings and tags, which is far too heavy for the per-record work a
   * bulk CRM sync does thousands of times in a row.
   */
  async findBasicById(
    id: string,
  ): Promise<Pick<Contact, "id" | "phoneNumber" | "name" | "email"> | null> {
    return this.prisma.contact.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, phoneNumber: true, name: true, email: true },
    });
  }

  async findByPhone(
    ctx: OwnershipContext,
    phoneNumber: string,
  ): Promise<Contact | null> {
    const ownershipFilter = buildOwnershipFilter(ctx);
    const normalized = normalizePhoneE164(phoneNumber);
    // A North American number stored without its `+` (`14155552671`) is
    // dialed on its E.164 form (`dialableE164`), so a call to that form is a
    // call to this contact, not to a new one.
    const unprefixed =
      normalized && /^\+1\d{10}$/.test(normalized) ? normalized.slice(1) : null;
    const phones = [
      ...new Set(
        [phoneNumber, normalized, unprefixed].filter(
          (phone): phone is string => !!phone,
        ),
      ),
    ];
    const exact = await this.prisma.contact.findFirst({
      where: {
        ...ownershipFilter,
        deletedAt: null,
        OR: [
          { phoneNumber: { in: phones } },
          {
            phones: {
              some: {
                OR: [{ phone: { in: phones } }, { phoneE164: { in: phones } }],
              },
            },
          },
        ],
      },
      orderBy: { createdAt: "asc" },
    });
    if (exact) return exact;
    const owners = await this.findPhoneOwners(ctx, phones);
    const ids = owners.map((owner) => owner.id);
    if (!ids.length && unprefixed) {
      // The same number stored formatted, still without its `+`
      // (`1 (415) 555-2671`).
      const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT c."id" FROM "Contact" c
        WHERE ${workspaceOwnershipSql(ctx, "c")} AND c."deletedAt" IS NULL
          AND c."phoneNumber" NOT LIKE '+%'
          AND regexp_replace(c."phoneNumber", '[^0-9]', '', 'g') = ${unprefixed}
      `;
      ids.push(...rows.map((row) => row.id));
    }
    if (!ids.length) return null;
    return this.prisma.contact.findFirst({
      where: {
        ...ownershipFilter,
        deletedAt: null,
        id: { in: ids },
      },
      orderBy: { createdAt: "asc" },
    });
  }

  /**
   * Find a contact by its primary email within the owner's scope. Complements
   * the ContactEmail lookup: contacts imported before the multi-email table
   * existed — and rows written concurrently, before their ContactEmail is
   * flushed — only carry the address here.
   */
  async findByEmail(
    ctx: OwnershipContext,
    email: string,
  ): Promise<Contact | null> {
    const ownershipFilter = buildOwnershipFilter(ctx);
    return this.prisma.contact.findFirst({
      where: {
        ...ownershipFilter,
        email: { equals: email, mode: "insensitive" },
        deletedAt: null,
      },
      orderBy: { createdAt: "asc" },
    });
  }

  async listByOwner(
    ctx: OwnershipContext,
    options?: {
      search?: string;
      sort?: string;
      page?: number;
      limit?: number;
      tagIds?: string[];
      memberUserId?: string;
    },
  ): Promise<{
    data: Contact[];
    meta: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const { search, page = 1, limit = 10, sort, tagIds } = options || {};

    let orderBy: Prisma.ContactOrderByWithRelationInput = {
      updatedAt: "desc",
    };

    if (sort) {
      orderBy = JSON.parse(sort);
    }

    const ownershipFilter = buildOwnershipFilter(ctx);

    // Build tag filter
    const tagFilter =
      tagIds && tagIds.length > 0
        ? {
            tags: {
              some: {
                tagId: { in: tagIds },
              },
            },
          }
        : {};

    const where: Prisma.ContactWhereInput = {
      ...ownershipFilter,
      deletedAt: null,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" } },
              { phoneNumber: { contains: search, mode: "insensitive" } },
              { email: { contains: search, mode: "insensitive" } },
              { company: { contains: search, mode: "insensitive" } },
              { jobTitle: { contains: search, mode: "insensitive" } },
              { locationRegion: { contains: search, mode: "insensitive" } },
              { websiteUrl: { contains: search, mode: "insensitive" } },
              { revenue: { contains: search, mode: "insensitive" } },
              { companySize: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
      ...tagFilter,
    };

    const total = await this.prisma.contact.count({ where });

    const data = await this.prisma.contact.findMany({
      where,
      orderBy,
      include: {
        notes: {
          take: 5,
          orderBy: { createdAt: "desc" },
          where: { deletedAt: null },
        },
        tags: {
          include: {
            tag: true,
          },
        },
        affiliations: {
          select: {
            isPrimary: true,
            company: { select: { linkedinUrl: true } },
          },
          orderBy: [{ isPrimary: "desc" }, { createdAt: "desc" }],
          take: 1,
        },
        phones: { select: { phone: true, phoneE164: true } },
      },
      skip: (page - 1) * limit,
      take: limit,
    });

    const history = data.length
      ? await this.prisma.call.groupBy({
          by: ["contactId", "direction", "fromNumber", "toNumber"],
          where: await this.callHistoryWhere(ctx, data, options?.memberUserId),
          _max: { createdAt: true },
        })
      : [];
    const byNumber = new Map<string, string>();
    for (const contact of data)
      for (const phone of [
        contact.phoneNumber,
        ...contact.phones.flatMap((p) => [p.phone, p.phoneE164]),
      ]) {
        if (!phone?.trim().startsWith("+")) continue;
        const normalized = phone && normalizePhoneE164(phone);
        if (normalized) byNumber.set(normalized, contact.id);
      }
    const latest = new Map<string, Date>();
    for (const call of history) {
      const phone = ["inbound", "incoming"].includes(call.direction ?? "")
        ? call.fromNumber
        : call.toNumber;
      const id =
        call.contactId ?? byNumber.get(normalizePhoneE164(phone) ?? "");
      const date = call._max.createdAt;
      if (id && date && (!latest.has(id) || date > latest.get(id)!))
        latest.set(id, date);
    }

    return {
      data: data.map((contact) => ({
        ...contact,
        lastCallAt:
          latest.get(contact.id) ??
          (options?.memberUserId ? null : contact.lastCallAt),
      })),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * List contacts whose calls reached one of the given outcomes — the basis
   * for ICP learning ("who already converted/engaged"). Read-only.
   *
   * - `match: "any"` (default): the contact has at least one call whose outcome
   *   is in `outcomes`. Filtered and paginated entirely in the database.
   * - `match: "last"`: only the contact's MOST RECENT call counts. Prisma
   *   relation filters can't express "the latest related row matches", so we
   *   first pick the latest call per in-scope contact (Postgres `DISTINCT ON`
   *   via `distinct` + ordered `findMany`), keep those whose outcome is in
   *   `outcomes`, then page over that id set.
   *
   * Contacts flagged `doNotCall`/`unsubscribed` are excluded unless
   * `includeUnreachable` is set. Soft-deleted contacts are always excluded.
   * Each row carries its single most-recent call so callers can surface
   * `lastOutcome`/`lastCallAt`.
   */
  async listByCallOutcome(
    ctx: OwnershipContext,
    options: {
      outcomes: CallOutcome[];
      match?: "any" | "last";
      includeUnreachable?: boolean;
      page?: number;
      limit?: number;
      memberUserId?: string;
    },
  ): Promise<{
    data: ContactWithLastCall[];
    meta: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const {
      outcomes,
      match = "any",
      includeUnreachable = false,
      page = 1,
      limit = 10,
    } = options;

    const ownershipFilter = buildOwnershipFilter(ctx);
    const callWhere: Prisma.CallWhereInput = {
      ...ownershipFilter,
      ...(ctx.organizationId && options.memberUserId
        ? { userId: options.memberUserId }
        : {}),
    };
    // Marketing-preference exclusions, applied unless explicitly overridden.
    const reachableFilter: Prisma.ContactWhereInput = includeUnreachable
      ? {}
      : { doNotCall: false, unsubscribed: false };

    const baseWhere: Prisma.ContactWhereInput = {
      ...ownershipFilter,
      deletedAt: null,
      ...reachableFilter,
    };

    let where: Prisma.ContactWhereInput;

    if (match === "last") {
      // Latest call per in-scope contact, then keep the qualifying ones.
      const latestCalls = await this.prisma.call.findMany({
        where: { ...callWhere, contact: { is: baseWhere } },
        orderBy: [{ contactId: "asc" }, { createdAt: "desc" }],
        distinct: ["contactId"],
        select: { contactId: true, outcome: true },
      });
      const wanted = new Set<CallOutcome>(outcomes);
      const matchingIds = latestCalls
        .filter((c) => c.contactId && c.outcome && wanted.has(c.outcome))
        .map((c) => c.contactId as string);
      where = { ...baseWhere, id: { in: matchingIds } };
    } else {
      where = {
        ...baseWhere,
        calls: { some: { ...callWhere, outcome: { in: outcomes } } },
      };
    }

    const total = await this.prisma.contact.count({ where });

    const data = await this.prisma.contact.findMany({
      where,
      orderBy: { lastCallAt: "desc" },
      include: {
        calls: {
          where: callWhere,
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { outcome: true, createdAt: true },
        },
      },
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async update(id: string, data: Prisma.ContactUpdateInput): Promise<Contact> {
    return this.prisma.contact.update({
      where: { id },
      data,
    });
  }

  /**
   * Updates a live contact of the workspace. When keyed by phone, the number
   * must still match what was looked up. A contact that no longer matches
   * returns `null`.
   *
   * `tagIds`, when given, replaces the tags of the contact the number matched,
   * in the same transaction: the fields and the tags are written together or
   * not at all, and never onto a contact that no longer matches.
   */
  async updateForOwner(
    ctx: OwnershipContext,
    id: string,
    data: Prisma.ContactUpdateManyMutationInput,
    tagIds?: string[],
    expectedPhoneNumber?: string,
  ): Promise<Contact | null> {
    if (
      expectedPhoneNumber === undefined &&
      !tagIds &&
      Object.values(data).every((value) => value === undefined)
    ) {
      return this.findByIdForOwner(ctx, id);
    }
    const ownershipFilter = buildOwnershipFilter(ctx);
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.contact.updateMany({
        where: {
          id,
          phoneNumber: expectedPhoneNumber,
          deletedAt: null,
          ...ownershipFilter,
        },
        // Even a tags-only update takes the contact row lock before writing
        // relations. It serializes with concurrent edits and soft deletes.
        data: { ...data, updatedAt: new Date() },
      });
      if (count === 0) return null;
      if (tagIds) await replaceContactTags(tx, id, tagIds);
      return tx.contact.findFirst({
        where: { id, deletedAt: null, ...ownershipFilter },
      });
    });
  }

  /**
   * Gives a live contact of the workspace a new number, with the rest of
   * `data` and, when given, `tagIds` as its tags — unless another live contact
   * of the workspace already has the number (`"taken"`). `null` when the
   * contact itself is gone.
   *
   * The check and the write are one step under the lock
   * `createUnlessPhoneTaken` takes on the number, so a move racing a create,
   * an upsert or another move to the same number cannot leave the workspace
   * two live contacts with it.
   */
  async updateUnlessPhoneTaken(
    ctx: OwnershipContext,
    id: string,
    phoneNumber: string,
    data: Prisma.ContactUpdateManyMutationInput,
    tagIds?: string[],
  ): Promise<Contact | "taken" | null> {
    const ownershipFilter = buildOwnershipFilter(ctx);
    return this.prisma.$transaction(async (tx) => {
      await lockContactPhone(tx, ctx, phoneNumber);
      const holder = await tx.contact.findFirst({
        where: {
          ...ownershipFilter,
          phoneNumber,
          deletedAt: null,
          id: { not: id },
        },
        select: { id: true },
      });
      if (holder) return "taken";
      const { count } = await tx.contact.updateMany({
        where: { id, deletedAt: null, ...ownershipFilter },
        data: { ...data, phoneNumber, updatedAt: new Date() },
      });
      if (count === 0) return null;
      if (tagIds) await replaceContactTags(tx, id, tagIds);
      return tx.contact.findFirst({
        where: { id, deletedAt: null, ...ownershipFilter },
      });
    });
  }

  /**
   * Soft-deletes a live contact of the workspace only while its number is
   * still `phoneNumber` — the number its deleter confirmed. `null` when
   * nothing matched: the number changed, or the contact was already deleted.
   */
  async softDeleteIfPhone(
    ctx: OwnershipContext,
    id: string,
    phoneNumber: string,
  ): Promise<Contact | null> {
    const ownershipFilter = buildOwnershipFilter(ctx);
    const { count } = await this.prisma.contact.updateMany({
      where: { id, phoneNumber, deletedAt: null, ...ownershipFilter },
      data: { deletedAt: new Date() },
    });
    if (count === 0) return null;
    return this.prisma.contact.findFirst({
      where: { id, ...ownershipFilter },
    });
  }

  /**
   * Soft-deletes a live contact of the workspace that nobody changed after
   * `asOf`, its `updatedAt` then, and that was never put to use: nobody called
   * or wrote to them, they are in no campaign, list or call session, and no
   * later note, callback or meeting stands. What was deleted or cancelled does
   * not count, and neither does a call to that number linked to nobody: it was
   * there before the contact and stays as it was. False when nothing was
   * deleted.
   */
  async softDeleteIfUnused(
    ctx: OwnershipContext,
    id: string,
    asOf: Date,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // Linking anything to a contact holds its row as well, so nobody starts
      // using this one between the check and the delete.
      await tx.$queryRaw`
        SELECT "id" FROM "Contact"
        WHERE "id" = ${id}::uuid AND ${workspaceOwnershipSql(ctx)}
        FOR UPDATE
      `;
      const { count } = await tx.contact.updateMany({
        where: {
          id,
          updatedAt: asOf,
          deletedAt: null,
          ...buildOwnershipFilter(ctx),
          calls: { none: {} },
          aiVoiceAgentCalls: { none: {} },
          messages: { none: {} },
          campaignLeads: { none: {} },
          listEntries: { none: {} },
          callSessionItems: { none: {} },
          // One it was created with is part of it.
          notes: { none: { deletedAt: null, createdAt: { gt: asOf } } },
          callbacks: { none: { status: { not: CallbackStatus.cancelled } } },
          meetings: { none: { status: { not: MeetingStatus.cancelled } } },
        },
        data: { deletedAt: new Date() },
      });
      return count === 1;
    });
  }

  /**
   * Whether this author already left this exact note on the contact since
   * `since`. A note deleted afterwards still counts: it was added.
   */
  async hasNoteSince(
    contactId: string,
    userId: string,
    content: string,
    since: Date,
  ): Promise<boolean> {
    const note = await this.prisma.contactNote.findFirst({
      where: { contactId, userId, content, createdAt: { gte: since } },
      select: { id: true },
    });
    return !!note;
  }

  async addNote(
    contactId: string,
    userId: string,
    content: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    return db.contactNote.create({
      data: {
        contactId,
        userId,
        content,
      },
    });
  }

  async addNoteForOwner(
    ctx: OwnershipContext,
    contactId: string,
    content: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      // Hold the live parent in its workspace until the note is inserted.
      // Soft deletes and workspace changes also take a lock on this row.
      const [contact] = await tx.$queryRaw<
        Pick<
          Contact,
          | "id"
          | "userId"
          | "organizationId"
          | "phoneNumber"
          | "fullName"
          | "email"
        >[]
      >`
        SELECT "id", "userId", "organizationId", "phoneNumber", "fullName", "email"
        FROM "Contact"
        WHERE "id" = ${contactId}::uuid AND "deletedAt" IS NULL
          AND ${workspaceOwnershipSql(ctx)}
        FOR SHARE
      `;
      if (!contact) return null;
      const note = await this.addNote(contact.id, ctx.userId, content, tx);
      return { note, contact };
    });
  }

  async updateLastCall(contactId: string, date: Date) {
    return this.prisma.contact.update({
      where: { id: contactId },
      data: { lastCallAt: date },
    });
  }

  async deleteContact(contactId: string) {
    return this.prisma.contact.update({
      where: { id: contactId },
      data: { deletedAt: new Date() },
    });
  }

  /**
   * Find existing contacts by phone numbers for duplicate detection
   */
  async findByPhoneNumbers(
    ctx: OwnershipContext,
    phoneNumbers: string[],
  ): Promise<string[]> {
    const ownershipFilter = buildOwnershipFilter(ctx);
    const existing = await this.prisma.contact.findMany({
      where: {
        ...ownershipFilter,
        phoneNumber: { in: phoneNumbers },
        deletedAt: null,
      },
      select: { phoneNumber: true },
    });
    return existing.map((c) => c.phoneNumber);
  }

  /**
   * Find contact IDs by phone numbers (for tag assignment after import)
   */
  async findContactIdsByPhoneNumbers(
    ctx: OwnershipContext,
    phoneNumbers: string[],
  ): Promise<string[]> {
    const ownershipFilter = buildOwnershipFilter(ctx);
    const contacts = await this.prisma.contact.findMany({
      where: {
        ...ownershipFilter,
        phoneNumber: { in: phoneNumbers },
        deletedAt: null,
      },
      select: { id: true },
    });
    return contacts.map((c) => c.id);
  }

  /** The ids among `ids` that are live contacts of the workspace. */
  async findOwnedIds(ctx: OwnershipContext, ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const contacts = await this.prisma.contact.findMany({
      where: { ...buildOwnershipFilter(ctx), id: { in: ids }, deletedAt: null },
      select: { id: true },
    });
    return contacts.map((c) => c.id);
  }

  /**
   * Find contacts matching any of the given identity keys. Used by the
   * prospecting agent to detect leads Ringee already has BEFORE spending
   * provider credits to reveal them again. Matches the scalar
   * phone/email/linkedin columns, the multi-value email/phone relations, and
   * the lead-import externalId stored under `enrichmentMetadata.externalId`.
   *
   * Email/LinkedIn matching is case-folded best-effort (we query both the
   * original and lowercased forms); a missed case-variant only means a
   * duplicate is not flagged, which is acceptable degradation for a
   * credit-saving heuristic.
   */
  async findByDedupKeys(
    ctx: OwnershipContext,
    keys: {
      emails?: string[];
      phones?: string[];
      linkedinUrls?: string[];
      externalIds?: string[];
    },
  ): Promise<ContactDedupMatch[]> {
    const expand = (values: string[] | undefined): string[] => {
      const out = new Set<string>();
      for (const raw of values ?? []) {
        const trimmed = raw?.trim();
        if (!trimmed) continue;
        out.add(trimmed);
        out.add(trimmed.toLowerCase());
      }
      return [...out];
    };

    const emails = expand(keys.emails);
    const phones = expand(keys.phones);
    const linkedinUrls = expand(keys.linkedinUrls);
    const externalIds = [
      ...new Set(
        (keys.externalIds ?? []).map((v) => v?.trim()).filter(Boolean),
      ),
    ] as string[];

    const or: Prisma.ContactWhereInput[] = [];
    if (emails.length) {
      or.push({ email: { in: emails } });
      or.push({ emails: { some: { email: { in: emails } } } });
    }
    if (phones.length) {
      or.push({ phoneNumber: { in: phones } });
      or.push({
        phones: {
          some: {
            OR: [{ phone: { in: phones } }, { phoneE164: { in: phones } }],
          },
        },
      });
    }
    if (linkedinUrls.length) {
      or.push({ linkedinUrl: { in: linkedinUrls } });
    }
    for (const externalId of externalIds) {
      or.push({
        enrichmentMetadata: { path: ["externalId"], equals: externalId },
      });
    }
    if (or.length === 0) return [];

    return this.prisma.contact.findMany({
      where: { ...buildOwnershipFilter(ctx), deletedAt: null, OR: or },
      include: { emails: true, phones: true },
      take: 1000,
    });
  }

  /**
   * Batch create contacts for CSV import
   */
  async createMany(
    ctx: OwnershipContext,
    contacts: Array<{
      phoneNumber: string;
      name: string;
      email?: string;
      company?: string;
      jobTitle?: string;
      location?: string;
      state?: string;
      website?: string;
      linkedinUrl?: string;
      companyLinkedinUrl?: string;
      revenue?: string;
      companySize?: string;
      customFields?: Record<string, string>;
    }>,
  ): Promise<number> {
    const result = await this.prisma.contact.createMany({
      data: contacts.map((contact) => ({
        phoneNumber: contact.phoneNumber,
        name: contact.name,
        email: contact.email,
        company: contact.company,
        jobTitle: contact.jobTitle,
        locationCity: contact.location,
        locationRegion: contact.state,
        websiteUrl: contact.website,
        linkedinUrl: contact.linkedinUrl,
        revenue: contact.revenue,
        companySize: contact.companySize,
        customFields: contact.customFields,
        userId: ctx.userId,
        organizationId: ctx.organizationId ?? null,
      })),
      skipDuplicates: true,
    });
    return result.count;
  }

  /**
   * Apply sales-profile columns from an import to contacts that already exist.
   * Empty CSV cells are omitted so an import never erases stored enrichment.
   */
  async updateImportedSalesProperties(
    ctx: OwnershipContext,
    contacts: Array<{
      phoneNumber: string;
      jobTitle?: string;
      state?: string;
      website?: string;
      linkedinUrl?: string;
      companyLinkedinUrl?: string;
      revenue?: string;
      companySize?: string;
      customFields?: Record<string, string>;
    }>,
  ): Promise<void> {
    const ownershipFilter = buildOwnershipFilter(ctx);
    const operations: Prisma.PrismaPromise<Prisma.BatchPayload | number>[] = [];
    for (const contact of contacts) {
      const data: Prisma.ContactUpdateManyMutationInput = {};
      if (contact.jobTitle) data.jobTitle = contact.jobTitle;
      if (contact.state) data.locationRegion = contact.state;
      if (contact.website) data.websiteUrl = contact.website;
      if (contact.linkedinUrl) data.linkedinUrl = contact.linkedinUrl;
      if (contact.revenue) data.revenue = contact.revenue;
      if (contact.companySize) data.companySize = contact.companySize;
      if (Object.keys(data).length > 0) {
        operations.push(
          this.prisma.contact.updateMany({
            where: {
              ...ownershipFilter,
              phoneNumber: contact.phoneNumber,
              deletedAt: null,
            },
            data,
          }),
        );
      }

      if (
        contact.customFields &&
        Object.keys(contact.customFields).length > 0
      ) {
        const owner = ownershipFilter.organizationId
          ? Prisma.sql`"organizationId" = ${ownershipFilter.organizationId}::uuid`
          : Prisma.sql`"userId" = ${ownershipFilter.userId}::uuid AND "organizationId" IS NULL`;
        // Merge in SQL so an import cannot erase another writer's fields
        // between a read and a write. Blank cells never enter this patch.
        operations.push(
          this.prisma.$executeRaw(Prisma.sql`
          UPDATE "Contact"
          SET "customFields" = COALESCE(NULLIF("customFields", 'null'::jsonb), '{}'::jsonb)
                || ${JSON.stringify(contact.customFields)}::jsonb,
              "updatedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
          WHERE "phoneNumber" = ${contact.phoneNumber}
            AND "deletedAt" IS NULL AND ${owner}
        `),
        );
      }
    }

    if (operations.length > 0) {
      await this.prisma.$transaction(operations);
    }
  }

  /** Minimal contact data needed to attach imported company profiles. */
  async findImportTargetsByPhoneNumbers(
    ctx: OwnershipContext,
    phoneNumbers: string[],
  ): Promise<
    Array<{
      id: string;
      phoneNumber: string;
      company: string | null;
      jobTitle: string | null;
    }>
  > {
    return this.prisma.contact.findMany({
      where: {
        ...buildOwnershipFilter(ctx),
        phoneNumber: { in: phoneNumbers },
        deletedAt: null,
      },
      select: {
        id: true,
        phoneNumber: true,
        company: true,
        jobTitle: true,
      },
    });
  }

  /** Soft-deletes a note, only when it is one of `contactId`'s notes. */
  async deleteNote(contactId: string, noteId: string) {
    const note = await this.prisma.contactNote.findFirst({
      where: { id: noteId, contactId },
    });

    if (!note) {
      throw new NotFoundException("Note not found");
    }

    return this.prisma.contactNote.update({
      where: { id: noteId },
      data: { deletedAt: new Date() },
    });
  }
  async deleteByTags(ctx: OwnershipContext, tagIds: string[]) {
    const ownershipFilter = buildOwnershipFilter(ctx);
    return this.prisma.contact.updateMany({
      where: {
        ...ownershipFilter,
        deletedAt: null,
        tags: { some: { tagId: { in: tagIds } } },
      },
      data: { deletedAt: new Date() },
    });
  }
}

/** Count automatic dispatches under the contact lock shared by both schedulers.
 * The caller has already locked its meeting (when any), before calling this.
 * A committed try whose call is `failed` with no provider leg — refused before
 * anything was placed — uses none of the day's calls; an uncertain one does. */
export async function automaticContactDispatchAvailable(
  tx: Prisma.TransactionClient,
  input: {
    /** The dispatch's persisted workspace: an organization, or one owner's personal workspace. */
    workspace: OwnershipContext;
    contactId: string;
    timezone: string;
    now: Date;
    callbackId?: string;
    reminderId?: string;
    agreed: boolean;
    dailyLimit: number;
    /** Service-owned admission evaluated after the contact dispatch lock. */
    admit?: (now: Date) => boolean;
  },
): Promise<boolean> {
  const locked = await tx.$queryRaw<
    Array<{ id: string }>
  >`SELECT "id" FROM "Contact"
    WHERE "id" = ${input.contactId}::uuid AND ${workspaceOwnershipSql(input.workspace)}
      AND "deletedAt" IS NULL FOR NO KEY UPDATE`;
  if (!locked.length) return false;
  const now = input.admit ? new Date() : input.now;
  if (input.admit && !input.admit(now)) return false;
  const [usage] = await tx.$queryRaw<Array<{ count: number; active: number }>>`
    WITH attempts AS (
      SELECT cb."dispatchCommittedAt" AS at, cb."status"::text AS state,
        ac."status"::text AS call_state, ac."providerCallControlId" AS leg
      FROM "CallbackTask" cb LEFT JOIN "AiVoiceAgentCall" ac ON ac.id = cb."agentCallId"
      WHERE ${workspaceOwnershipSql(input.workspace, "cb")} AND cb."contactId" = ${input.contactId}::uuid
        AND cb."dispatchCommittedAt" IS NOT NULL
        AND cb.id <> ${input.callbackId ?? "00000000-0000-0000-0000-000000000000"}::uuid
      UNION ALL
      SELECT r."dispatchCommittedAt", r."status"::text, ac."status"::text, ac."providerCallControlId"
      FROM "MeetingReminderExecution" r JOIN "Meeting" m ON m.id = r."meetingId"
        LEFT JOIN "AiVoiceAgentCall" ac ON ac.id = r."agentCallId"
      WHERE ${workspaceOwnershipSql(input.workspace, "r")} AND m."contactId" = ${input.contactId}::uuid
        AND r."dispatchCommittedAt" IS NOT NULL
        AND r.id <> ${input.reminderId ?? "00000000-0000-0000-0000-000000000000"}::uuid
    ) SELECT count(*) FILTER (WHERE at >=
      ((date_trunc('day', ${now}::timestamptz AT TIME ZONE ${input.timezone})
        AT TIME ZONE ${input.timezone}) AT TIME ZONE 'UTC')
        AND (call_state IS DISTINCT FROM 'failed' OR leg IS NOT NULL))::int AS count,
      count(*) FILTER (WHERE call_state IN ('created', 'initiating', 'ringing', 'in_progress')
        OR (leg IS NULL AND state IN ('in_progress', 'claimed', 'placed')) )::int AS active
    FROM attempts
  `;
  return (
    !usage?.active && (input.agreed || (usage?.count ?? 0) < input.dailyLimit)
  );
}
