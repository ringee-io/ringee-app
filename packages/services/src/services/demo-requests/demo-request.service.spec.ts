/// <reference types="node" />

import "reflect-metadata";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpException, Logger } from "@nestjs/common";
import type { CreateDemoRequestData, DemoRequest } from "@ringee/database";
import { DEMO_REQUEST_TEAM_EMAIL } from "./demo-request-emails";
import {
  DemoRequestService,
  type CreateDemoRequestInput,
} from "./demo-request.service";

const FORM: CreateDemoRequestInput = {
  firstName: "Mordechai",
  lastName: "Luria",
  email: "MLuria@molusupply.com",
  phoneNumber: "+12125550142",
  companyWebsite: "molusupply.com",
  numberOfUsers: "2–5",
  referralSource: "LinkedIn",
};

const ISSUE = {
  field: "company_website" as const,
  problem: "We couldn't open molusupply.com.",
  request: "A working link to your company's website.",
};

const APPROVED: Partial<DemoRequest> = {
  status: "account_created",
  clerkUserId: "user_clerk_1",
  notifiedAt: new Date(),
};
const NEEDS_INFO: Partial<DemoRequest> = {
  status: "needs_info",
  review: { summary: "", issues: [ISSUE] },
  notifiedAt: new Date(),
};

/** How one review ends: the state it leaves the request in, or a failure. */
type Ending = Partial<DemoRequest> & { fails?: string };

/**
 * The request store, the review, the worker and the inbox in memory. Each
 * review takes the next ending; `hold` keeps them running until released.
 */
function build(
  over: {
    endings?: Ending[];
    workerDown?: boolean;
    /** Temporal takes the call and never answers it. */
    revisitStalls?: boolean;
    emailAccepted?: boolean;
    hold?: Promise<void>;
    analytics?: boolean;
  } = {},
) {
  const rows: DemoRequest[] = [];
  const stored: CreateDemoRequestData[] = [];
  const reviews: Array<{ id: string; emailDetails?: boolean }> = [];
  const worker: string[] = [];
  const revisits: Array<{ id: string; delayMs: number }> = [];
  const emails: Array<{ to: string; subject: string; html: string }> = [];
  const submissions: Array<{ id: string; visitorId: unknown }> = [];
  const endings = [...(over.endings ?? [])];
  const patch = (id: string, data: Partial<DemoRequest>) =>
    Object.assign(rows.find((row) => row.id === id)!, data);

  const repository = {
    createIfAdmitted: async (
      data: CreateDemoRequestData,
      since: Date,
      admit: (recent: DemoRequest[]) => boolean,
    ) => {
      const recent = rows
        .filter((row) => row.email === data.email && row.createdAt >= since)
        .reverse();
      if (!admit(recent)) return { created: null, recent };
      stored.push(data);
      const created = {
        status: "received",
        review: null,
        notifiedAt: null,
        teamNotifiedAt: null,
        ...data,
        id: `request-${rows.length + 1}`,
        createdAt: new Date(),
      } as DemoRequest;
      rows.push(created);
      return { created: { ...created }, recent };
    },
    findById: async (id: string) => rows.find((row) => row.id === id) ?? null,
    markManualReview: async (id: string, reason: string) => {
      patch(id, { status: "manual_review", statusReason: reason });
      return true;
    },
    markTeamNotified: async (id: string) => {
      patch(id, { teamNotifiedAt: new Date() });
      return true;
    },
  };
  const orchestrator = {
    reviewDemoRequest: async (id: string) => {
      if (over.workerDown) throw new Error("no Temporal");
      worker.push(id);
      return id;
    },
    revisitDemoRequest: async (id: string, delayMs: number) => {
      if (over.workerDown) throw new Error("no Temporal");
      revisits.push({ id, delayMs });
      if (over.revisitStalls) await new Promise(() => {});
      return id;
    },
  };
  const review = {
    review: async (id: string, options?: { emailDetails?: boolean }) => {
      reviews.push({ id, emailDetails: options?.emailDetails });
      await over.hold;
      const ending: Ending = endings.shift() ?? APPROVED;
      const { fails, ...state } = ending;
      patch(id, state);
      if (fails) throw new Error(fails);
    },
  };

  const service = new DemoRequestService(
    repository as never,
    orchestrator as never,
    {
      enabled: over.analytics ?? false,
      accessRequestSubmitted: async (
        request: DemoRequest,
        visitorId: unknown,
      ) => {
        submissions.push({ id: request.id, visitorId });
      },
    } as never,
    review as never,
  );
  Object.assign(service, {
    logger: Object.assign(new Logger("spec"), {
      log: () => {},
      warn: () => {},
      error: () => {},
    }),
    email: {
      sendEmail: async (to: string, subject: string, html: string) => {
        emails.push({ to, subject, html });
        return over.emailAccepted === false
          ? { data: null, error: { message: "rate limited" } }
          : { data: { id: "email-1" }, error: null };
      },
    },
  });

  const to = (address: string) => emails.filter((sent) => sent.to === address);
  return { service, rows, stored, submissions, reviews, worker, revisits, to };
}

const REQUESTER = "mluria@molusupply.com";

describe("DemoRequestService.createRequest", () => {
  it("answers an approved request with its account, without the worker", async () => {
    const { service, reviews, worker, to } = build();

    const answer = await service.createRequest(FORM);

    assert.deepEqual(answer, { ok: true, outcome: "account_created" });
    assert.deepEqual(reviews, [{ id: "request-1", emailDetails: true }]);
    assert.deepEqual(worker, []);
    // The review sent the credentials: "we are reviewing it" would be false.
    assert.deepEqual(to(REQUESTER), []);
    const [team] = to(DEMO_REQUEST_TEAM_EMAIL);
    assert.match(team.subject, /New demo request — Mordechai Luria/);
    assert.match(team.html, /the account is created/);
  });

  it("answers with what to correct, and reviews the correction at once", async () => {
    const { service, rows, reviews, worker, to } = build({
      endings: [NEEDS_INFO, APPROVED],
    });

    const first = await service.createRequest(FORM);
    const second = await service.createRequest({
      ...FORM,
      companyWebsite: "www.molusupply.com",
    });

    assert.deepEqual(first, {
      ok: true,
      outcome: "needs_info",
      issues: [ISSUE],
    });
    assert.deepEqual(second, { ok: true, outcome: "account_created" });
    assert.equal(rows.length, 2);
    // The details are emailed once, not on every correction.
    assert.deepEqual(reviews, [
      { id: "request-1", emailDetails: true },
      { id: "request-2", emailDetails: false },
    ]);
    assert.deepEqual(worker, []);
    assert.deepEqual(to(REQUESTER), []);
    assert.match(
      to(DEMO_REQUEST_TEAM_EMAIL)[0].html,
      /couldn't open molusupply\.com/,
    );
  });

  it("stops taking corrections of the same email after five requests", async () => {
    const { service, rows } = build({
      endings: Array.from({ length: 6 }, () => NEEDS_INFO),
    });
    for (let i = 0; i < 5; i++) await service.createRequest(FORM);

    await assert.rejects(service.createRequest(FORM), (error) => {
      assert.ok(error instanceof HttpException);
      assert.equal(error.getStatus(), 429);
      return true;
    });
    assert.equal(rows.length, 5);
  });

  it("leaves a review that cannot finish to the worker, and says it comes by email", async () => {
    const { service, worker, to } = build({
      endings: [{ fails: "The AI review is unavailable" }],
    });

    const answer = await service.createRequest(FORM);

    assert.deepEqual(answer, { ok: true, outcome: "pending" });
    assert.deepEqual(worker, ["request-1"]);
    assert.match(to(REQUESTER)[0].subject, /We got your demo request/);
    assert.match(to(DEMO_REQUEST_TEAM_EMAIL)[0].html, /is being retried/);
  });

  it("does not open an account whose credentials were not delivered", async () => {
    const { service, worker } = build({
      endings: [
        {
          status: "account_created",
          clerkUserId: "user_clerk_1",
          fails: "The credentials email was not accepted",
        },
      ],
    });

    // The worker is about to replace that password and end its sessions.
    assert.deepEqual(await service.createRequest(FORM), {
      ok: true,
      outcome: "pending",
    });
    assert.equal(worker.length, 1);
  });

  it("still shows what to correct when only its email failed", async () => {
    const { service, worker } = build({
      endings: [
        { ...NEEDS_INFO, notifiedAt: null, fails: "email not accepted" },
      ],
    });

    const answer = await service.createRequest(FORM);

    assert.equal(answer.outcome, "needs_info");
    assert.equal(worker.length, 1);
  });

  it("gives the request to the team when not even the worker can take it", async () => {
    const { service, rows, to } = build({
      endings: [{ fails: "The AI review is unavailable" }],
      workerDown: true,
    });

    const answer = await service.createRequest(FORM);

    assert.deepEqual(answer, { ok: true, outcome: "pending" });
    assert.equal(rows[0].status, "manual_review");
    assert.ok(rows[0].teamNotifiedAt);
    assert.match(
      to(DEMO_REQUEST_TEAM_EMAIL)[0].html,
      /could not run\. Vet the profile/,
    );
  });

  it("does not tell the team to create a login that already exists", async () => {
    const { service, to } = build({
      endings: [
        {
          status: "account_created",
          clerkUserId: "user_clerk_1",
          fails: "The credentials email was not accepted",
        },
      ],
      workerDown: true,
    });

    await service.createRequest(FORM);

    const { html } = to(DEMO_REQUEST_TEAM_EMAIL)[0];
    assert.match(html, /user_clerk_1/);
    assert.match(html, /Set a new password for it/);
    assert.doesNotMatch(html, /create their account/);
  });

  it("does not count the team as told when their email was refused", async () => {
    const { service, rows } = build({
      endings: [{ fails: "The AI review is unavailable" }],
      workerDown: true,
      emailAccepted: false,
    });

    await service.createRequest(FORM);

    assert.equal(rows[0].teamNotifiedAt, null);
  });

  it("has every request looked at again, set up before its review can be cut short", async () => {
    let release = () => {};
    const hold = new Promise<void>((resolve) => (release = resolve));
    const { service, revisits, worker } = build({ hold });

    const answer = service.createRequest(FORM);
    await new Promise((resolve) => setImmediate(resolve));

    // The review is still running: a crash now would find the way back ready.
    assert.equal(revisits.length, 1);
    assert.equal(revisits[0].id, "request-1");
    // Past ten calls of ten minutes each, the most a review could take.
    assert.ok(revisits[0].delayMs > 10 * 10 * 60 * 1000);
    release();
    await answer;
    assert.deepEqual(worker, []);
  });

  it("answers on the spot even when that second look cannot be set up, or stalls", async () => {
    for (const trouble of [{ workerDown: true }, { revisitStalls: true }]) {
      const { service } = build(trouble);

      assert.deepEqual(await service.createRequest(FORM), {
        ok: true,
        outcome: "account_created",
      });
    }
  });

  it("sets up the second look again when an unfinished request is sent again", async () => {
    const { service, rows, revisits, worker } = build();
    await service.createRequest(FORM);
    // As a crash in the middle of the review would have left it.
    Object.assign(rows[0], { status: "received", notifiedAt: null });

    const again = await service.createRequest(FORM);

    assert.deepEqual(again, { ok: true, outcome: "pending" });
    assert.deepEqual(
      revisits.map(({ id }) => id),
      ["request-1", "request-1"],
    );
    assert.deepEqual(worker, []);
  });

  it("reviews a request sent twice once", async () => {
    let release = () => {};
    const hold = new Promise<void>((resolve) => (release = resolve));
    const { service, rows, reviews, worker, revisits } = build({ hold });

    const first = service.createRequest(FORM);
    const second = await service.createRequest(FORM);
    release();

    assert.deepEqual(second, { ok: true, outcome: "pending" });
    assert.deepEqual(await first, { ok: true, outcome: "account_created" });
    assert.equal(rows.length, 1);
    assert.equal(reviews.length, 1);
    // The worker stays out of it: the two would reach for the same login.
    assert.deepEqual(worker, []);
    assert.ok(revisits.every(({ delayMs }) => delayMs > 10 * 10 * 60 * 1000));
  });

  it("lets somebody who already has their account go on to the code", async () => {
    const { service, reviews, worker, revisits, to } = build();

    await service.createRequest(FORM);
    const again = await service.createRequest(FORM);

    assert.deepEqual(again, { ok: true, outcome: "account_created" });
    assert.equal(reviews.length, 1);
    assert.deepEqual(worker, []);
    // It is finished: there is nothing to come back for.
    assert.equal(revisits.length, 1);
    assert.equal(to(DEMO_REQUEST_TEAM_EMAIL).length, 1);
  });

  it("hands the fourth review at a time to the worker", async () => {
    let release = () => {};
    const hold = new Promise<void>((resolve) => (release = resolve));
    const { service, reviews, worker } = build({ hold });
    const from = (n: number) => ({ ...FORM, email: `person${n}@molu.com` });

    const running = [1, 2, 3].map((n) => service.createRequest(from(n)));
    const fourth = await service.createRequest(from(4));
    release();
    await Promise.all(running);
    const fifth = await service.createRequest(from(5));

    assert.deepEqual(fourth, { ok: true, outcome: "pending" });
    assert.deepEqual(worker, ["request-4"]);
    // The places are free again once the reviews end.
    assert.deepEqual(fifth, { ok: true, outcome: "account_created" });
    assert.equal(reviews.length, 4);
  });

  it("drops a bot without telling it", async () => {
    const { service, rows, reviews } = build();

    const answer = await service.createRequest({ ...FORM, fax: "555" });

    assert.deepEqual(answer, { ok: true, outcome: "pending" });
    assert.deepEqual(rows, []);
    assert.deepEqual(reviews, []);
  });

  it("stores bounded acquisition with the request", async () => {
    const { service, stored } = build({ analytics: true });

    await service.createRequest({
      ...FORM,
      landingPath: "/guides/internal-customer-label",
      acquisitionChannel: "organic_search",
    });

    assert.equal(stored[0].email, REQUESTER);
    assert.equal(stored[0].landingPath, null);
    assert.equal(stored[0].acquisitionChannel, "organic_search");
  });

  it("tells analytics which visitor each stored request is from", async () => {
    const { service, stored, submissions } = build({
      analytics: true,
      endings: [NEEDS_INFO, APPROVED],
    });
    const visitorId = "01990000-1111-7222-8333-444444444444";

    await service.createRequest({ ...FORM, visitorId });
    await service.createRequest({ ...FORM, visitorId });
    // A repeat of an approved request is not another one, and a bot is nobody.
    await service.createRequest({ ...FORM, visitorId });
    await service.createRequest({ ...FORM, visitorId, fax: "555" });

    assert.deepEqual(submissions, [
      { id: "request-1", visitorId },
      { id: "request-2", visitorId },
    ]);
    // Correlation for analytics, not a fact about the request.
    assert.equal("visitorId" in stored[0], false);
  });
});
