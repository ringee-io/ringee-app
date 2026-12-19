import "reflect-metadata";

import assert from "node:assert/strict";
import { it } from "node:test";
import type { StripeService } from "@ringee/platform";
import type { ProductAnalyticsService } from "@ringee/services";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request, Response } from "express";
import { StripeController } from "./stripe.controller";

it("asks Stripe to redeliver the same payment when its acquisition fact cannot be stored", async () => {
  const payment = {
    invoiceId: "in_example",
    userId: "user-1",
    paidAt: new Date("2026-12-19T10:00:00Z"),
  };
  const stripe = {
    validateWebhook: () => ({
      type: "invoice.payment_succeeded",
      data: { object: {} },
    }),
    getOrganizationSubscriptionPayment: () => payment,
  } as unknown as StripeService;
  const attempts: unknown[][] = [];
  const analytics = {
    recordOrganizationSubscriptionPaid: async (...args: unknown[]) => {
      attempts.push(args);
      if (attempts.length === 1) throw new Error("Outbox unavailable");
    },
  } as unknown as ProductAnalyticsService;
  const controller = new StripeController(
    stripe,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    analytics,
  );
  const request = {
    rawBody: Buffer.from("paid invoice fixture"),
  } as RawBodyRequest<Request>;
  const deliver = async () => {
    let status = 200;
    let body: unknown;
    const response = {
      status: (code: number) => {
        status = code;
        return response;
      },
      send: (value: unknown) => {
        body = value;
      },
    };
    await controller.handleWebhook(
      request,
      response as unknown as Response,
      "test",
    );
    return { status, body };
  };

  assert.deepEqual(await deliver(), { status: 503, body: { received: false } });
  assert.deepEqual(await deliver(), { status: 200, body: { received: true } });
  const evidence = [payment.invoiceId, payment.userId, payment.paidAt];
  assert.deepEqual(attempts, [evidence, evidence]);
});
