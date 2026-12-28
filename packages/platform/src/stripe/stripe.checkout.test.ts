import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("stripe", () => ({
  default: class {
    checkout = { sessions: { create } };
  },
}));
vi.mock("@ringee/configuration", () => ({
  apiConfiguration: { STRIPE_SECRET_KEY: "test" },
}));
import { StripeService } from "./stripe.service";

beforeEach(() => {
  vi.stubEnv("FRONTEND_URL", "https://app.example.com");
  create.mockReset().mockResolvedValue({ id: "cs_1", url: "https://stripe" });
});
afterEach(() => vi.unstubAllEnvs());

// The dashboard opens the "create your organization" dialog on these exact
// parameters (`useOrganizationPurchaseReturn`): losing one loses the step.
it("sends the buyer of an organization back to where it is created", async () => {
  await new StripeService().createOrganizationSubscriptionSession(
    "cus_1",
    "user-1",
  );

  const { success_url, cancel_url } = create.mock.calls[0]![0];
  const back = new URL(success_url);
  expect(back.origin + back.pathname).toBe(
    "https://app.example.com/dashboard/overview",
  );
  expect(back.searchParams.get("payment")).toBe("success");
  expect(back.searchParams.get("purchase")).toBe("organization");
  // Stripe replaces this literal; encoded, it would arrive as it is.
  expect(success_url).toContain("session_id={CHECKOUT_SESSION_ID}");

  const cancelled = new URL(cancel_url);
  expect(cancelled.searchParams.get("payment")).toBe("cancel");
  expect(cancelled.searchParams.has("purchase")).toBe(false);
});
