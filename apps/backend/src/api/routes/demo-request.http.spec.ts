/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  HttpException,
  Module,
  ValidationPipe,
  type INestApplication,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { RedisService } from "@ringee/platform";
import { DemoRequestService } from "@ringee/services";
import { DemoRequestRateLimitGuard } from "../guards/demo-request-rate-limit.guard";
import { validationExceptionFactory } from "../validation-error";
import { DemoRequestController } from "./demo-request.controller";

/**
 * The access form's one route over real HTTP, with production's validation pipe
 * and a stub service: what the form sends, and the answers it knows how to show
 * (LIFE-004).
 */
const FORM = {
  firstName: "Jane",
  lastName: "Doe",
  email: "jane@acme.com",
  phoneNumber: "+14155552671",
  companyWebsite: "acme.com",
  numberOfUsers: "2–5",
  referralSource: "LinkedIn",
};

const state = {
  requests: 1,
  received: [] as unknown[],
  answer: (): unknown => ({ ok: true, outcome: "account_created" }),
};

@Module({
  controllers: [DemoRequestController],
  providers: [
    DemoRequestRateLimitGuard,
    {
      provide: RedisService,
      useValue: {
        isReady: () => true,
        incrementWithExpiry: async () => state.requests,
      },
    },
    {
      provide: DemoRequestService,
      useValue: {
        createRequest: async (body: unknown) => {
          state.received.push(body);
          return state.answer();
        },
      },
    },
  ],
})
class DemoRequestHttpModule {}

describe("POST /api/demo-requests", () => {
  let app: INestApplication;
  let url: string;

  const post = (body: unknown) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  before(async () => {
    app = await NestFactory.create(DemoRequestHttpModule, { logger: false });
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        exceptionFactory: validationExceptionFactory,
      }),
    );
    app.setGlobalPrefix("api");
    await app.listen(0, "127.0.0.1");
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}/api/demo-requests`;
  });
  after(() => app.close());
  beforeEach(() => {
    state.requests = 1;
    state.received = [];
    state.answer = () => ({ ok: true, outcome: "account_created" });
  });

  it("answers with the outcome of the review", async () => {
    const response = await post(FORM);
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {
      ok: true,
      outcome: "account_created",
    });

    const issues = [
      {
        field: "company_website",
        problem: "We couldn't open acme.com.",
        request: "A working link to your company's website.",
      },
    ];
    state.answer = () => ({ ok: true, outcome: "needs_info", issues });
    assert.deepEqual(await (await post(FORM)).json(), {
      ok: true,
      outcome: "needs_info",
      issues,
    });
  });

  it("refuses a form without a valid email before anything is reviewed", async () => {
    const response = await post({ ...FORM, email: "jane" });
    assert.equal(response.status, 400);
    assert.deepEqual(state.received, []);
  });

  it("never refuses a request for what its browser says about the visitor", async () => {
    const visitorId = "01990000-1111-7222-8333-444444444444";
    for (const sent of [visitorId, undefined, null, 7, "x".repeat(500), {}]) {
      const response = await post({ ...FORM, visitorId: sent });
      assert.equal(response.status, 201, JSON.stringify(sent));
    }
    assert.deepEqual(
      { ...(state.received[0] as object) },
      { ...FORM, visitorId },
    );
  });

  it("answers 429 to too many requests, from an address or for an email", async () => {
    state.requests = 31;
    const paced = await post(FORM);
    assert.equal(paced.status, 429);
    assert.equal(paced.headers.get("retry-after"), "3600");
    assert.deepEqual(state.received, []);

    state.requests = 1;
    state.answer = () => {
      throw new HttpException("Too many attempts with this email.", 429);
    };
    assert.equal((await post(FORM)).status, 429);
  });
});
