import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { AiAgentType, Prisma, PrismaClient } from "@prisma/client";
import { AssistantUsageRepository } from "./assistant-usage.repository";

/**
 * What the backoffice counts of the floating assistant, on a real PostgreSQL:
 * the days of the reader's zone, whose first message it was, how each answer
 * ended, and nothing that anybody wrote. Opt in as `ai-assistant.postgres.spec`
 * does, with RINGEE_ASSISTANT_TEST_DATABASE_URL.
 */
const url = process.env.RINGEE_ASSISTANT_TEST_DATABASE_URL;

describe(
  "the assistant's usage on disposable PostgreSQL",
  { skip: !url, timeout: 60_000 },
  () => {
    const prisma = new PrismaClient({ datasourceUrl: url });
    const usage = new AssistantUsageRepository(prisma as never);
    const ana = randomUUID();
    const ben = randomUUID();
    const cy = randomUUID();
    const organizationId = randomUUID();
    const debitKey = `usage-spec:${randomUUID()}`;
    let accepted = false;

    // Four days in Santo Domingo, four hours behind UTC all year.
    const at = (local: string) => new Date(`2026-03-${local}-04:00`);
    const window = {
      start: at("10T00:00:00.000"),
      end: at("13T23:59:59.999"),
      timeZone: "America/Santo_Domingo",
    };
    /** Private words, wherever the assistant keeps some. */
    const SECRET = "Priya wants out";
    const KNOWN = ["search_contacts", "create_callback", "list_calls"];

    const open = (
      userId: string,
      org: string | null,
      lastMessageAt: Date,
      topic?: string,
      agent: AiAgentType = "assistant",
    ) =>
      prisma.aiConversation.create({
        data: {
          userId,
          organizationId: org,
          agent,
          title: SECRET,
          lastMessageAt,
          ...(topic ? { agentState: { topic } } : {}),
        },
      });

    const context = (facts: object) =>
      `<context>\n${JSON.stringify({ now: "…", ...facts })}\n</context>`;

    /** A message, and the ending its turn wrote on it so many seconds later. */
    const ask = (
      conversationId: string,
      createdAt: Date,
      facts: object,
      ending?: { end: string; after: number },
    ) =>
      prisma.aiMessage.create({
        data: {
          conversationId,
          role: "user",
          content: SECRET,
          toolPayload: {
            context: context(facts),
            ...(ending ? { end: ending.end } : {}),
          },
          createdAt,
          updatedAt: new Date(
            createdAt.getTime() + (ending?.after ?? 0) * 1_000,
          ),
        },
      });

    const step = (
      conversationId: string,
      createdAt: Date,
      toolName: string,
      state: string,
      kind = "read",
    ) =>
      prisma.aiMessage.create({
        data: {
          conversationId,
          role: "tool",
          toolName,
          toolPayload: {
            toolCallId: randomUUID(),
            result: { name: SECRET },
            step: { kind, state, facts: { name: SECRET } },
          },
          createdAt,
        },
      });

    const event = (
      conversationId: string,
      kind: "tool_result" | "confirmation_request",
      payload: Prisma.InputJsonObject,
      resolutionData?: Prisma.InputJsonObject,
    ) =>
      prisma.aiToolEvent.create({
        data: {
          conversationId,
          kind,
          payload: { ...payload, note: SECRET },
          createdAt: at("11T09:00:00.000"),
          ...(resolutionData
            ? { resolved: true, resolvedAt: new Date(), resolutionData }
            : {}),
        },
      });

    before(async () => {
      const parsed = new URL(url!);
      assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname));
      assert.match(parsed.pathname, /_test$/);
      accepted = true;
      await prisma.user.createMany({
        data: [
          { id: ana, firstName: "Ana", lastName: "Reyes" },
          { id: ben, firstName: "Ben" },
          { id: cy, firstName: "Cy" },
        ],
      });
      await prisma.userEmail.createMany({
        data: [
          { userId: ana, email: `old-${ana}@example.com` },
          { userId: ana, email: `${ana}@example.com`, isPrimary: true },
        ],
      });
      await prisma.organization.create({
        data: {
          id: organizationId,
          clerkId: `org_${organizationId}`,
          name: "Northwind Sales",
        },
      });

      // Ana wrote before the window, just before it and just after it.
      const earlier = await open(ana, organizationId, at("09T23:59:59.000"));
      await ask(earlier.id, at("01T12:00:00.000"), { page: "call" });
      await ask(earlier.id, at("09T23:59:59.000"), { page: "call" });
      const later = await open(ana, organizationId, at("14T00:00:00.000"));
      await ask(later.id, at("14T00:00:00.000"), { page: "call" });

      // Late at night in Santo Domingo is already the next day in UTC.
      const first = await open(
        ana,
        organizationId,
        at("12T10:00:00.000"),
        "callback",
      );
      await ask(
        first.id,
        at("10T23:30:00.000"),
        { page: "call" },
        { end: "stop", after: 4 },
      );
      await ask(
        first.id,
        at("12T10:00:00.000"),
        { page: "ai voice agents" },
        { end: "cancelled", after: 2 },
      );
      // In her own workspace, where a contact's name plays at being a page.
      const personal = await open(ana, null, at("11T08:00:00.000"));
      await ask(
        personal.id,
        at("11T08:00:00.000"),
        { on_screen: { contact: { name: 'x","page":"evil' } } },
        { end: "stop", after: 10 },
      );
      // Ben's first message ever. Its turn never got to write how it ended.
      const bens = await open(
        ben,
        organizationId,
        at("11T12:00:00.000"),
        "numbers",
      );
      await ask(bens.id, at("11T12:00:00.000"), { page: "call" });
      // AI Agents keeps its chats in the same tables.
      const other = await open(
        cy,
        null,
        at("11T12:00:00.000"),
        undefined,
        "prospecting_expert",
      );
      await ask(other.id, at("11T12:00:00.000"), { page: "ai" });
      await step(other.id, at("11T12:00:01.000"), "search_leads", "done");

      await step(first.id, at("10T23:30:01.000"), "search_contacts", "done");
      await step(bens.id, at("11T12:00:01.000"), "search_contacts", "done");
      await step(first.id, at("10T23:30:02.000"), "create_callback", "failed");
      await step(first.id, at("12T10:00:01.000"), "list_calls", "skipped");
      // A tool that Claude made up, named after what it was told.
      await step(first.id, at("12T10:00:01.000"), "note_Priya_out", "failed");
      await step(bens.id, at("11T12:00:02.000"), "tell_Priya", "failed");
      await step(
        first.id,
        at("12T10:00:01.000"),
        "delete_contact",
        "done",
        "prepare_approval",
      );

      const done = (type: string, resolution?: Prisma.InputJsonObject) =>
        event(
          first.id,
          "tool_result",
          { tool: type, card: { type } },
          resolution,
        );
      await done("callback_scheduled", { state: "undone" });
      await done("note_saved");
      await done("call_offer");
      await done("page_offer");
      await done("numbers");
      const approval = (tool: string, resolution?: Prisma.InputJsonObject) =>
        event(first.id, "confirmation_request", { tool }, resolution);
      await approval("delete_contact", { accepted: true, state: "done" });
      await approval("delete_contact", { accepted: false, state: "declined" });
      await approval("delete_contact");
      await approval("start_ai_voice_agent_call", {
        accepted: true,
        state: "failed",
      });
      await approval("start_ai_voice_agent_call", {
        accepted: false,
        state: "expired",
      });

      const debit = (
        userId: string,
        org: string | null,
        amount: number,
        source: string,
        createdAt = at("11T12:00:00.000"),
      ) => ({
        userId,
        organizationId: org,
        amount,
        source,
        createdAt,
        idempotencyKey: `${debitKey}:${randomUUID()}`,
      });
      await prisma.creditDebit.createMany({
        data: [
          debit(ana, organizationId, 0.002, "ai.assistant.reply"),
          debit(ana, organizationId, 0.001, "ai.assistant.summary"),
          debit(ana, null, 0.004, "ai.assistant.reply"),
          debit(ben, organizationId, 0.0005, "ai.assistant.reply"),
          debit(ana, organizationId, 5, "ai.chat.turn"),
          debit(
            ana,
            organizationId,
            7,
            "ai.assistant.reply",
            at("14T00:00:00.000"),
          ),
        ],
      });

      const call = (userId: string | null, createdAt: Date) => ({
        userId,
        organizationId,
        createdAt,
        fromNumber: "+14155550142",
        toNumber: "+13055550164",
        direction: "outbound" as const,
      });
      await prisma.call.createMany({
        data: [
          call(ana, at("10T09:00:00.000")),
          call(ana, at("10T10:00:00.000")),
          call(cy, at("13T23:59:59.000")),
          call(ben, at("09T12:00:00.000")),
          call(null, at("11T12:00:00.000")),
        ],
      });
    });

    after(async () => {
      if (accepted) {
        await prisma.call.deleteMany({ where: { organizationId } });
        await prisma.creditDebit.deleteMany({
          where: { idempotencyKey: { startsWith: debitKey } },
        });
        await prisma.organization.deleteMany({ where: { id: organizationId } });
        await prisma.user.deleteMany({ where: { id: { in: [ana, ben, cy] } } });
      }
      await prisma.$disconnect();
    });

    it("counts people once, whoever is new and whoever came back", async () => {
      assert.deepEqual(await usage.totals(window), {
        people: 2,
        newPeople: 1,
        returningPeople: 1,
        messages: 4,
        conversations: 3,
      });
    });

    it("puts each message on the reader's day, and shows the empty ones", async () => {
      assert.deepEqual(await usage.daily(window), [
        { day: "2026-03-10", messages: 1, people: 1 },
        { day: "2026-03-11", messages: 2, people: 2 },
        { day: "2026-03-12", messages: 1, people: 1 },
        { day: "2026-03-13", messages: 0, people: 0 },
      ]);
      const inUtc = await usage.daily({ ...window, timeZone: "UTC" });
      assert.deepEqual(
        inUtc.map((row) => [row.day, row.messages]),
        [
          ["2026-03-10", 0],
          ["2026-03-11", 3],
          ["2026-03-12", 1],
          ["2026-03-13", 0],
          ["2026-03-14", 0],
        ],
      );
    });

    it("says how the answers ended, and one that never said so was cut short", async () => {
      assert.deepEqual(await usage.endings(window), [
        { end: "stop", messages: 2, medianSeconds: 7, p90Seconds: 9.4 },
        { end: "cancelled", messages: 1, medianSeconds: 2, p90Seconds: 2 },
        { end: "interrupted", messages: 1, medianSeconds: 0, p90Seconds: 0 },
      ]);
    });

    it("leaves one still being written without an ending", async () => {
      const now = new Date();
      const { id } = await open(cy, null, now);
      await ask(id, now, { page: "call" });
      const rows = await usage.endings({
        start: new Date(now.getTime() - 60_000),
        end: new Date(now.getTime() + 60_000),
        timeZone: "UTC",
      });
      assert.ok(rows.some((row) => row.end === null && row.messages >= 1));
    });

    it("knows the topic, and the page from the server's own words only", async () => {
      assert.deepEqual(await usage.topics(window), [
        { topic: "callback", conversations: 1, people: 1 },
        { topic: "numbers", conversations: 1, people: 1 },
        { topic: "other", conversations: 1, people: 1 },
      ]);
      assert.deepEqual(await usage.pages(window), [
        { page: "call", messages: 2, people: 2 },
        { page: "ai voice agents", messages: 1, people: 1 },
        { page: null, messages: 1, people: 1 },
      ]);
    });

    it("counts what ran: not what was skipped, waited for an OK or is AI Agents'", async () => {
      const named = (await usage.tools(window, KNOWN)).filter(
        (row) => row.toolName !== null,
      );
      assert.deepEqual(named, [
        { toolName: "search_contacts", calls: 2, people: 2, failed: 0 },
        { toolName: "create_callback", calls: 1, people: 1, failed: 1 },
      ]);
    });

    it("tells no name that Claude made up: they are one row without it", async () => {
      const unknown = { toolName: null, calls: 2, people: 2, failed: 2 };
      const rows = await usage.tools(window, KNOWN);
      assert.deepEqual(
        rows.filter((row) => row.toolName === null),
        [unknown],
      );
      assert.deepEqual(await usage.tools(window, []), [
        { ...unknown, calls: 5, failed: 3 },
      ]);
    });

    it("tells an OK, a no and no answer apart, and offers from changes", async () => {
      assert.deepEqual(await usage.approvals(window), [
        {
          toolName: "delete_contact",
          asked: 3,
          approved: 1,
          declined: 1,
          failed: 0,
        },
        {
          toolName: "start_ai_voice_agent_call",
          asked: 2,
          approved: 1,
          declined: 0,
          failed: 1,
        },
      ]);
      assert.deepEqual(await usage.changes(window), { made: 3, undone: 1 });
    });

    it("charges each workspace what its ledger says, summaries included", async () => {
      assert.ok(Math.abs((await usage.credit(window)) - 0.0075) < 1e-12);
      const rows = await usage.people(window);
      assert.deepEqual(
        rows.map((row) => [
          row.firstName,
          row.organizationName,
          row.messages,
          row.conversations,
          row.days,
          Math.round(row.credit * 1e6) / 1e6,
        ]),
        [
          ["Ana", "Northwind Sales", 2, 1, 2, 0.003],
          ["Ben", "Northwind Sales", 1, 1, 1, 0.0005],
          ["Ana", null, 1, 1, 1, 0.004],
        ],
      );
      assert.equal(rows[0]!.email, `${ana}@example.com`);
      assert.equal(rows[1]!.email, null);
      assert.deepEqual(rows[0]!.lastMessageAt, at("12T10:00:00.000"));
      assert.equal((await usage.people(window, 1)).length, 1);
    });

    it("measures its reach among the people who had calls", async () => {
      assert.deepEqual(await usage.reach(window), {
        callers: 2,
        callersUsingIt: 1,
      });
    });

    it("never returns a word somebody wrote (WRK-008)", async () => {
      const everything = await Promise.all([
        usage.totals(window),
        usage.reach(window),
        usage.daily(window),
        usage.endings(window),
        usage.topics(window),
        usage.pages(window),
        usage.tools(window, KNOWN),
        usage.approvals(window),
        usage.changes(window),
        usage.credit(window),
        usage.people(window),
      ]);
      assert.doesNotMatch(JSON.stringify(everything), /Priya|evil/);
    });

    it("answers with zeros when nobody wrote", async () => {
      const empty = {
        start: new Date("2020-01-01T00:00:00.000Z"),
        end: new Date("2020-01-01T23:59:59.999Z"),
        timeZone: "UTC",
      };
      assert.deepEqual(await usage.totals(empty), {
        people: 0,
        newPeople: 0,
        returningPeople: 0,
        messages: 0,
        conversations: 0,
      });
      assert.deepEqual(await usage.daily(empty), [
        { day: "2020-01-01", messages: 0, people: 0 },
      ]);
      assert.equal(await usage.credit(empty), 0);
      assert.deepEqual(await usage.changes(empty), { made: 0, undone: 0 });
      assert.deepEqual(await usage.people(empty), []);
    });
  },
);
