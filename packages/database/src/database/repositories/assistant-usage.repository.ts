import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";

/** The moments counted, and the zone whose calendar days they fall on. */
export interface AssistantUsageWindow {
  start: Date;
  end: Date;
  /** A valid IANA zone; the caller checks it. */
  timeZone: string;
}

export interface AssistantUsageTotals {
  /** People who wrote to it. */
  people: number;
  /** Of them, those who had never written to it before. */
  newPeople: number;
  /** Of them, those who wrote on two days or more. */
  returningPeople: number;
  messages: number;
  conversations: number;
}

export interface AssistantUsageReach {
  /** People with a call in the window: who could be using it. */
  callers: number;
  /** Of them, those who also wrote to it. */
  callersUsingIt: number;
}

export interface AssistantUsageChanges {
  /** Changes it made in a workspace, at once or after the person's OK. */
  made: number;
  /** Of them, those the person took back. */
  undone: number;
}

export interface AssistantUsageDayRow {
  /** YYYY-MM-DD, in the window's zone. */
  day: string;
  messages: number;
  people: number;
}

export interface AssistantUsageEndingRow {
  /** How the answer ended (`AssistantTurnEnd`); null while it is written. */
  end: string | null;
  messages: number;
  /** Seconds from the message to that ending, for half and for nine in ten. */
  medianSeconds: number;
  p90Seconds: number;
}

export interface AssistantUsageTopicRow {
  topic: string;
  conversations: number;
  people: number;
}

export interface AssistantUsagePageRow {
  /** The section of the dashboard it was written from; null when unknown. */
  page: string | null;
  messages: number;
  people: number;
}

export interface AssistantUsageToolRow {
  /** Null for the names that are not one of the assistant's tools. */
  toolName: string | null;
  calls: number;
  people: number;
  failed: number;
}

export interface AssistantUsageApprovalRow {
  toolName: string;
  asked: number;
  approved: number;
  declined: number;
  /** Of the approved, those that could not be done. */
  failed: number;
}

/** A person in one of their workspaces. */
export interface AssistantUsagePersonRow {
  userId: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  organizationId: string | null;
  organizationName: string | null;
  messages: number;
  conversations: number;
  days: number;
  /** Credit charged for their answers in that workspace. */
  credit: number;
  lastMessageAt: Date;
}

/**
 * The dashboard section inside the context a message was sent with. It is one
 * word or a few, written by the server; a quote inside a name is escaped there,
 * so nothing a person typed can look like it.
 */
export const ASSISTANT_PAGE_PATTERN = '"page":"([a-z ]+)"';
/** What the ledger names every reply and summary of the assistant (BILL-024). */
export const ASSISTANT_DEBIT_SOURCE_PREFIX = "ai.assistant.";
/** Cards that show or offer something. Any other card is a change it made. */
export const ASSISTANT_CARDS_WITHOUT_CHANGE = [
  "call_offer",
  "page_offer",
  "numbers",
] as const;

/** A moment as the columns keep it: UTC, without a zone. */
const utc = (at: Date) => Prisma.sql`(${at}::timestamptz AT TIME ZONE 'UTC')`;

const during = (column: Prisma.Sql, { start, end }: AssistantUsageWindow) =>
  Prisma.sql`${column} >= ${utc(start)} AND ${column} <= ${utc(end)}`;

const dayOf = (column: Prisma.Sql, { timeZone }: AssistantUsageWindow) =>
  Prisma.sql`(${column} AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})::date`;

/**
 * `row` in the window, of a conversation `c` with the assistant. A conversation
 * is dated by its latest message, just before the message is written, and its
 * answer goes on for a few minutes: the hour leaves room for both. That date
 * has an index, so a short window does not read the whole history.
 */
const ofAssistant = (row: Prisma.Sql, window: AssistantUsageWindow) =>
  Prisma.sql`
    c."agent" = 'assistant'
    AND c."lastMessageAt" >= ${utc(window.start)} - interval '1 hour'
    AND ${during(Prisma.sql`${row}."createdAt"`, window)}`;

const messages = (role: "user" | "tool", window: AssistantUsageWindow) =>
  Prisma.sql`
    "AiMessage" m
    JOIN "AiConversation" c ON c."id" = m."conversationId"
    WHERE ${ofAssistant(Prisma.sql`m`, window)}
      AND m."role" = ${role}::"AiMessageRole"`;

const events = (window: AssistantUsageWindow) =>
  Prisma.sql`
    "AiToolEvent" e
    JOIN "AiConversation" c ON c."id" = e."conversationId"
    WHERE ${ofAssistant(Prisma.sql`e`, window)}`;

/**
 * How much the floating assistant is used, across every workspace, for the
 * super-admin backoffice only.
 *
 * A conversation is private to its author (WRK-008), so this counts and never
 * reads: no query here returns a title, a message, an answer, or what a tool
 * was given or gave back. It adds up what the assistant already keeps
 * (`services/assistant`), so there is nothing else to record.
 */
@Injectable()
export class AssistantUsageRepository {
  constructor(private readonly prisma: PrismaService) {}

  async totals(window: AssistantUsageWindow): Promise<AssistantUsageTotals> {
    const [row] = await this.prisma.$queryRaw<
      AssistantUsageTotals[]
    >(Prisma.sql`
      WITH person AS (
        SELECT c."userId",
               COUNT(*) AS messages,
               COUNT(DISTINCT c."id") AS conversations,
               COUNT(DISTINCT ${dayOf(Prisma.sql`m."createdAt"`, window)}) AS days
        FROM ${messages("user", window)}
        GROUP BY c."userId"
      )
      SELECT COUNT(*)::int AS people,
             COUNT(*) FILTER (WHERE NOT EXISTS (
               SELECT 1
               FROM "AiConversation" c
               JOIN "AiMessage" m ON m."conversationId" = c."id"
               WHERE c."userId" = p."userId" AND c."agent" = 'assistant'
                 AND m."role" = 'user' AND m."createdAt" < ${utc(window.start)}
             ))::int AS "newPeople",
             COUNT(*) FILTER (WHERE p.days > 1)::int AS "returningPeople",
             COALESCE(SUM(p.messages), 0)::int AS messages,
             COALESCE(SUM(p.conversations), 0)::int AS conversations
      FROM person p
    `);
    return row!;
  }

  /** Who had calls, as the backoffice dashboard counts its active users. */
  async reach(window: AssistantUsageWindow): Promise<AssistantUsageReach> {
    const [row] = await this.prisma.$queryRaw<AssistantUsageReach[]>(Prisma.sql`
      SELECT COUNT(*)::int AS callers,
             COUNT(*) FILTER (WHERE k."userId" IN (
               SELECT c."userId" FROM ${messages("user", window)}
             ))::int AS "callersUsingIt"
      FROM (
        SELECT DISTINCT "userId" FROM "Call"
        WHERE "userId" IS NOT NULL
          AND ${during(Prisma.sql`"createdAt"`, window)}
      ) k
    `);
    return row!;
  }

  /** Every day of the window, the ones without a message included. */
  daily(window: AssistantUsageWindow): Promise<AssistantUsageDayRow[]> {
    const day = (at: Date) => dayOf(utc(at), window);
    return this.prisma.$queryRaw<AssistantUsageDayRow[]>(Prisma.sql`
      SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
             COUNT(a."userId")::int AS messages,
             COUNT(DISTINCT a."userId")::int AS people
      FROM generate_series(
        ${day(window.start)}::timestamp, ${day(window.end)}::timestamp, interval '1 day'
      ) AS d(day)
      LEFT JOIN (
        SELECT c."userId", ${dayOf(Prisma.sql`m."createdAt"`, window)} AS day
        FROM ${messages("user", window)}
      ) a ON a.day = d.day::date
      GROUP BY d.day
      ORDER BY d.day
    `);
  }

  /**
   * How the answers ended. One without an ending is still being written for the
   * few minutes a turn may last; after that it was cut short, as the person
   * reads it (`turnViews`). The message is written again only when its turn
   * ends, which is what times it.
   */
  endings(window: AssistantUsageWindow): Promise<AssistantUsageEndingRow[]> {
    const seconds = Prisma.sql`EXTRACT(EPOCH FROM m."updatedAt" - m."createdAt")`;
    return this.prisma.$queryRaw<AssistantUsageEndingRow[]>(Prisma.sql`
      SELECT COALESCE(
               m."toolPayload" ->> 'end',
               CASE WHEN m."createdAt" < (now() AT TIME ZONE 'UTC') - interval '5 minutes'
                    THEN 'interrupted' END
             ) AS "end",
             COUNT(*)::int AS messages,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY ${seconds})::float AS "medianSeconds",
             percentile_cont(0.9) WITHIN GROUP (ORDER BY ${seconds})::float AS "p90Seconds"
      FROM ${messages("user", window)}
      GROUP BY 1
      ORDER BY 2 DESC, 1
    `);
  }

  /** What the conversations written in were about, by the last thing done. */
  topics(window: AssistantUsageWindow): Promise<AssistantUsageTopicRow[]> {
    return this.prisma.$queryRaw<AssistantUsageTopicRow[]>(Prisma.sql`
      SELECT COALESCE(c."agentState" ->> 'topic', 'other') AS topic,
             COUNT(DISTINCT c."id")::int AS conversations,
             COUNT(DISTINCT c."userId")::int AS people
      FROM ${messages("user", window)}
      GROUP BY 1
      ORDER BY 2 DESC, 1
    `);
  }

  /** Where people were when they wrote. */
  pages(window: AssistantUsageWindow): Promise<AssistantUsagePageRow[]> {
    return this.prisma.$queryRaw<AssistantUsagePageRow[]>(Prisma.sql`
      SELECT substring(m."toolPayload" ->> 'context' FROM ${ASSISTANT_PAGE_PATTERN}) AS page,
             COUNT(*)::int AS messages,
             COUNT(DISTINCT c."userId")::int AS people
      FROM ${messages("user", window)}
      GROUP BY 1
      ORDER BY 2 DESC, 1
    `);
  }

  /**
   * What it did on its own. A step that never got to run is not counted, nor
   * one that only asked for an OK: those are in `approvals`.
   *
   * A step keeps the name as Claude called it, and one that Claude made up can
   * carry what somebody wrote. Only the `known` ones are returned by name.
   */
  tools(
    window: AssistantUsageWindow,
    known: readonly string[],
    limit = 40,
  ): Promise<AssistantUsageToolRow[]> {
    const state = Prisma.sql`m."toolPayload" #>> '{step,state}'`;
    return this.prisma.$queryRaw<AssistantUsageToolRow[]>(Prisma.sql`
      SELECT CASE WHEN m."toolName" = ANY(${[...known]}::text[])
                  THEN m."toolName" END AS "toolName",
             COUNT(*)::int AS calls,
             COUNT(DISTINCT c."userId")::int AS people,
             COUNT(*) FILTER (WHERE ${state} = 'failed')::int AS failed
      FROM ${messages("tool", window)}
        AND m."toolName" IS NOT NULL
        AND ${state} IS DISTINCT FROM 'skipped'
        AND m."toolPayload" #>> '{step,kind}' IS DISTINCT FROM 'prepare_approval'
      GROUP BY 1
      ORDER BY 2 DESC, 1
      LIMIT ${limit}
    `);
  }

  /** What it asked an OK for, and what people said. The rest never answered. */
  approvals(
    window: AssistantUsageWindow,
  ): Promise<AssistantUsageApprovalRow[]> {
    return this.prisma.$queryRaw<AssistantUsageApprovalRow[]>(Prisma.sql`
      SELECT e."payload" ->> 'tool' AS "toolName",
             COUNT(*)::int AS asked,
             COUNT(*) FILTER (WHERE e."resolutionData" ->> 'accepted' = 'true')::int AS approved,
             COUNT(*) FILTER (WHERE e."resolutionData" ->> 'state' = 'declined')::int AS declined,
             COUNT(*) FILTER (WHERE e."resolutionData" ->> 'state' = 'failed')::int AS failed
      FROM ${events(window)}
        AND e."kind" = 'confirmation_request'
      GROUP BY 1
      ORDER BY 2 DESC, 1
    `);
  }

  async changes(window: AssistantUsageWindow): Promise<AssistantUsageChanges> {
    const [row] = await this.prisma.$queryRaw<
      AssistantUsageChanges[]
    >(Prisma.sql`
      SELECT COUNT(*)::int AS made,
             COUNT(*) FILTER (WHERE e."resolutionData" ->> 'state' = 'undone')::int AS undone
      FROM ${events(window)}
        AND (
          (e."kind" = 'tool_result'
            AND e."payload" #>> '{card,type}' NOT IN (${Prisma.join([...ASSISTANT_CARDS_WITHOUT_CHANGE])}))
          OR (e."kind" = 'confirmation_request' AND e."resolutionData" ->> 'state' = 'done')
        )
    `);
    return row!;
  }

  /** What was charged for it, summaries included: the ledger's own figure. */
  async credit(window: AssistantUsageWindow): Promise<number> {
    const [row] = await this.prisma.$queryRaw<{ credit: number }[]>(Prisma.sql`
      SELECT COALESCE(SUM(d."amount"), 0)::float AS credit
      FROM "CreditDebit" d
      WHERE ${debits(window)}
    `);
    return row!.credit;
  }

  /** Who writes to it the most, in each of their workspaces. */
  people(
    window: AssistantUsageWindow,
    limit = 100,
  ): Promise<AssistantUsagePersonRow[]> {
    return this.prisma.$queryRaw<AssistantUsagePersonRow[]>(Prisma.sql`
      WITH person AS (
        SELECT c."userId", c."organizationId",
               COUNT(*)::int AS messages,
               COUNT(DISTINCT c."id")::int AS conversations,
               COUNT(DISTINCT ${dayOf(Prisma.sql`m."createdAt"`, window)})::int AS days,
               MAX(m."createdAt") AS "lastMessageAt"
        FROM ${messages("user", window)}
        GROUP BY c."userId", c."organizationId"
      ), charged AS (
        SELECT d."userId", d."organizationId", SUM(d."amount") AS credit
        FROM "CreditDebit" d
        WHERE ${debits(window)}
        GROUP BY d."userId", d."organizationId"
      )
      SELECT p."userId", u."firstName", u."lastName",
             (SELECT ue."email" FROM "UserEmail" ue
               WHERE ue."userId" = p."userId"
               ORDER BY ue."isPrimary" DESC, ue."createdAt" ASC
               LIMIT 1) AS email,
             p."organizationId", o."name" AS "organizationName",
             p.messages, p.conversations, p.days,
             COALESCE(ch.credit, 0)::float AS credit,
             p."lastMessageAt"
      FROM person p
      JOIN "User" u ON u."id" = p."userId"
      LEFT JOIN "Organization" o ON o."id" = p."organizationId"
      LEFT JOIN charged ch
        ON ch."userId" = p."userId"
        AND ch."organizationId" IS NOT DISTINCT FROM p."organizationId"
      ORDER BY p.messages DESC, p."lastMessageAt" DESC
      LIMIT ${limit}
    `);
  }
}

const debits = (window: AssistantUsageWindow) =>
  Prisma.sql`
    starts_with(d."source", ${ASSISTANT_DEBIT_SOURCE_PREFIX})
    AND ${during(Prisma.sql`d."createdAt"`, window)}`;
