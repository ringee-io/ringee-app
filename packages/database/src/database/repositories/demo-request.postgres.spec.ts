/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";
import {
  DemoRequestRepository,
  type CreateDemoRequestData,
} from "./demo-request.repository";

/**
 * Two submissions racing for the same email (LIFE-004): only a real database
 * shows that the lock settles them. Opt in with
 * RINGEE_DEMO_REQUEST_TEST_DATABASE_URL pointing at a local database whose
 * name ends in `_test`; `prisma db push` is enough to build it.
 */
const url = process.env.RINGEE_DEMO_REQUEST_TEST_DATABASE_URL;

describe(
  "demo-request intake on disposable PostgreSQL",
  { skip: !url, timeout: 60_000 },
  () => {
    const prisma = new PrismaClient({ datasourceUrl: url });
    const requests = new DemoRequestRepository(prisma as never);
    const domain = `${randomUUID()}.test`;
    const since = new Date(Date.now() - 60 * 60 * 1000);
    let accepted = false;

    const from = (email: string): CreateDemoRequestData => ({
      firstName: "Mordechai",
      lastName: "Luria",
      email,
      phoneNumber: "+12125550142",
      companyWebsite: domain,
      numberOfUsers: "2–5",
      referralSource: "LinkedIn",
    });

    before(async () => {
      const parsed = new URL(url!);
      assert.ok(
        ["localhost", "127.0.0.1"].includes(parsed.hostname),
        "refusing a database that is not local",
      );
      assert.match(parsed.pathname, /_test$/);
      accepted = true;
    });

    after(async () => {
      if (accepted) {
        await prisma.demoRequest.deleteMany({
          where: { companyWebsite: domain },
        });
      }
      await prisma.$disconnect();
    });

    it("stores one of many identical submissions sent together", async () => {
      const email = `jane@${domain}`;
      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          requests.createIfAdmitted(
            from(email),
            since,
            (recent) => recent.length === 0,
          ),
        ),
      );

      const created = results.filter((result) => result.created);
      assert.equal(created.length, 1);
      // Everyone else was judged on the row that got in.
      for (const { created: stored, recent } of results) {
        if (!stored) assert.equal(recent[0].id, created[0].created!.id);
      }
      assert.equal(await prisma.demoRequest.count({ where: { email } }), 1);
    });

    it("shows the same email's requests in the window, newest first", async () => {
      const email = `joe@${domain}`;
      const at = (minutesIn: number) =>
        prisma.demoRequest.create({
          data: {
            ...from(email),
            createdAt: new Date(since.getTime() + minutesIn * 60_000),
          },
        });
      await at(-1);
      const first = await at(1);
      const second = await at(2);

      const { created, recent } = await requests.createIfAdmitted(
        from(email),
        since,
        () => true,
      );

      assert.ok(created);
      assert.deepEqual(
        recent.map(({ id }) => id),
        [second.id, first.id],
      );
    });
  },
);
