/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
  DemoRequestRepository,
  FollowUpActivationRepository,
  PrismaClient,
  ProductAnalyticsRepository,
  type Prisma,
} from "@ringee/database";
import {
  PostHogProductAnalyticsProvider,
  accessRequestIdentity,
} from "@ringee/platform";
import { ProductAnalyticsService } from "./product-analytics.service";

/**
 * One person's way from a visit to a payment, over the real outbox, its
 * projectors and the PostHog adapter: every step has to reach the provider
 * under the same person, or a funnel cannot count it. Opt in with
 * RINGEE_ANALYTICS_TEST_DATABASE_URL pointing at a local database whose name
 * ends in `_test`; `prisma db push` is enough to build it.
 */
const url = process.env.RINGEE_ANALYTICS_TEST_DATABASE_URL;
const MINUTE = 60_000;

describe(
  "the acquisition funnel on disposable PostgreSQL",
  { skip: !url, timeout: 60_000 },
  () => {
    const prisma = new PrismaClient({ datasourceUrl: url });
    const db = prisma as never;
    const requests = new DemoRequestRepository(db);
    const sent: Array<{
      event: string;
      distinct_id: string;
      timestamp: string;
      properties: Record<string, unknown>;
    }> = [];
    const service = new ProductAnalyticsService(
      new ProductAnalyticsRepository(db),
      new FollowUpActivationRepository(db),
      new PostHogProductAnalyticsProvider(
        { token: "phc_test", host: "https://ph.test", errorTracking: false },
        (async (_url: string, init: RequestInit) => {
          sent.push(...JSON.parse(String(init.body)).batch);
          return new Response("{}", { status: 200 });
        }) as unknown as typeof fetch,
      ),
    );
    const domain = `${randomUUID()}.test`;
    const users: string[] = [];
    const visitor = "01990000-1111-7222-8333-444444444444";
    let accepted = false;

    /** What reached PostHog under this name since the last look. */
    const take = (event: string) => {
      const found = sent.filter((item) => item.event === event);
      for (const item of found) sent.splice(sent.indexOf(item), 1);
      return found;
    };
    /** The worker's tick, as if this many minutes had passed. */
    const tickIn = (minutes: number) =>
      service.tick(new Date(Date.now() + minutes * MINUTE));

    async function askForAccess(visitorId?: string) {
      const { created } = await requests.createIfAdmitted(
        {
          firstName: "Jane",
          lastName: "Doe",
          email: `${randomUUID()}@${domain}`,
          phoneNumber: "+12125550142",
          companyWebsite: domain,
          numberOfUsers: "2–5",
          referralSource: "LinkedIn",
          landingPath: "/pricing",
          acquisitionChannel: "organic_search",
        },
        new Date(),
        () => true,
      );
      await service.accessRequestSubmitted(created!, visitorId);
      return created!.id;
    }
    /** The login Clerk created, and the user row its webhook writes. */
    async function openAccount(requestId?: string) {
      const clerkId = `user_${randomUUID()}`;
      if (requestId) await requests.recordAccount(requestId, clerkId);
      const { id } = await prisma.user.create({
        data: { clerkId, canCall: true },
      });
      users.push(id);
      return id;
    }

    before(async () => {
      const parsed = new URL(url!);
      assert.ok(
        ["localhost", "127.0.0.1"].includes(parsed.hostname),
        "refusing a database that is not local",
      );
      assert.match(parsed.pathname, /_test$/);
      accepted = true;
      // The projectors start reading where they first run.
      await tickIn(0);
    });

    after(async () => {
      if (accepted) {
        await prisma.productAnalyticsEvent.deleteMany({});
        await prisma.productAnalyticsCursor.deleteMany({});
        await prisma.demoRequest.deleteMany({
          where: { companyWebsite: domain },
        });
        await prisma.call.deleteMany({ where: { userId: { in: users } } });
        await prisma.user.deleteMany({ where: { id: { in: users } } });
      }
      await prisma.$disconnect();
    });

    it("carries a visitor into the account their request opened, once", async () => {
      const requestId = await askForAccess(visitor);
      const userId = await openAccount(requestId);
      await tickIn(5);
      await tickIn(25);

      const [submitted, ...repeated] = take("access_request_submitted");
      assert.deepEqual(repeated, []);
      assert.equal(submitted!.distinct_id, visitor);
      assert.equal(submitted!.properties.acquisition_channel, "organic_search");
      assert.equal(submitted!.properties.$process_person_profile, false);
      const [approved] = take("access_request_approved");
      assert.equal(approved!.distinct_id, visitor);
      assert.equal(approved!.properties.access_request_id, requestId);
      assert.equal(take("signup_completed")[0]!.distinct_id, userId);
      const merges = take("$create_alias");
      assert.equal(merges.length, 1);
      assert.equal(merges[0]!.distinct_id, userId);
      assert.equal(merges[0]!.properties.alias, visitor);
      assert.deepEqual(sent, []);
    });

    it("keeps a request whose browser said nothing apart from every other", async () => {
      const [first, second] = [await askForAccess(), await askForAccess()];
      const userId = await openAccount(first);
      await openAccount();
      await tickIn(5);

      assert.deepEqual(
        take("access_request_submitted")
          .map((event) => event.distinct_id)
          .sort(),
        [first, second].map(accessRequestIdentity).sort(),
      );
      assert.deepEqual(
        take("$create_alias").map(({ distinct_id, properties }) => [
          distinct_id,
          properties.alias,
        ]),
        [[userId, accessRequestIdentity(first)]],
      );
      sent.length = 0;
    });

    it("counts a call once its outcome is in, and never a voicemail", async () => {
      const userId = await openAccount();
      const endedCall = async (minutesAgo: number) => {
        const answeredAt = new Date(Date.now() - minutesAgo * MINUTE);
        const call = await prisma.call.create({
          data: {
            userId,
            fromNumber: "+13055550190",
            toNumber: "+17865550193",
            direction: "outbound",
            answeredAt,
            durationSeconds: 40,
          },
        });
        await service.callEnded(call);
        return call.id;
      };
      const mailbox = await endedCall(9);
      const person = await endedCall(6);
      await tickIn(5);
      assert.deepEqual(take("human_call_connected"), []);

      await prisma.call.update({
        where: { id: mailbox },
        data: { outcome: "voicemail" },
      });
      await tickIn(31);
      const [connected, ...others] = take("human_call_connected");
      assert.deepEqual(others, []);
      assert.equal(connected!.distinct_id, userId);
      // The mailbox was there first, and it was nobody.
      assert.equal(connected!.properties.is_first_for_workspace, true);
      const stored = async (id: string) =>
        prisma.productAnalyticsEvent.findUniqueOrThrow({
          where: { eventKey: `human_call_connected:${id}` },
        });
      const kept = await stored(person);
      assert.equal(kept.status, "sent");
      assert.equal(connected!.timestamp, kept.occurredAt.toISOString());
      assert.equal((await stored(mailbox)).status, "skipped");
      await tickIn(90);
      assert.deepEqual(take("human_call_connected"), []);
      sent.length = 0;
    });

    it("ends in the payer, whether or not they came through a request", async () => {
      const requestId = await askForAccess(visitor);
      const [customer, invited] = [
        await openAccount(requestId),
        await openAccount(),
      ];
      const invoice = `in_${randomUUID()}`;
      for (const [id, payer] of [
        [`${invoice}_1`, customer],
        [`${invoice}_1`, customer],
        [`${invoice}_2`, invited],
      ] as const) {
        await service.recordOrganizationSubscriptionPaid(id, payer, new Date());
      }
      await tickIn(1);
      const paid = new Map(
        take("organization_subscription_paid").map((event) => [
          event.distinct_id,
          event.properties.access_request_id,
        ]),
      );
      assert.deepEqual(
        paid,
        new Map<string, string | undefined>([
          [customer, requestId],
          [invited, undefined],
        ]),
      );
    });

    it("sends no contact detail of a request or a call", async () => {
      const rows = await prisma.productAnalyticsEvent.findMany();
      assert.ok(rows.length > 0);
      const everything = JSON.stringify(rows as unknown as Prisma.JsonArray);
      assert.doesNotMatch(everything, /5550142|5550190|5550193|Jane|Doe/);
      assert.ok(!everything.includes(domain));
    });
  },
);
