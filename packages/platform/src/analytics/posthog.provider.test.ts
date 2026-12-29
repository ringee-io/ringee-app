import { describe, expect, it, vi } from "vitest";

vi.mock("@ringee/configuration", () => ({ apiConfiguration: {} }));

import { accessRequestIdentity } from "./event-contract";
import { PostHogProductAnalyticsProvider } from "./posthog.provider";
import type { AnalyticsWireEvent } from "./product-analytics.provider";

const USER = "11111111-1111-4111-8111-111111111111";
const VISITOR = "01990000-1111-7222-8333-444444444444";
const REQUEST = "55555555-5555-4555-8555-555555555555";

function fact(overrides: Partial<AnalyticsWireEvent> = {}): AnalyticsWireEvent {
  return {
    uuid: "44444444-4444-5444-8444-444444444444",
    event: "human_call_connected",
    distinctId: USER,
    timestamp: new Date("2026-12-28T10:00:00Z"),
    properties: { direction: "outbound" },
    ...overrides,
  };
}

/** What PostHog's batch endpoint receives for these facts. */
async function sent(...facts: AnalyticsWireEvent[]) {
  const bodies: string[] = [];
  const provider = new PostHogProductAnalyticsProvider(
    { token: "phc_test", host: "https://ph.test", errorTracking: false },
    (async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch,
  );
  expect(await provider.sendBatch(facts)).toEqual({ ok: true });
  return JSON.parse(bodies[0]!).batch as Array<{
    event: string;
    distinct_id: string;
    uuid: string;
    timestamp: string;
    properties: Record<string, unknown>;
  }>;
}

describe("PostHogProductAnalyticsProvider.sendBatch", () => {
  it("keeps the fact's identity and time, and never places it by Ringee's address", async () => {
    const [event] = await sent(fact());
    expect(event).toEqual({
      event: "human_call_connected",
      distinct_id: USER,
      uuid: "44444444-4444-5444-8444-444444444444",
      timestamp: "2026-12-28T10:00:00.000Z",
      properties: {
        direction: "outbound",
        $lib: "ringee-backend",
        $geoip_disable: true,
      },
    });
  });

  it("opens no profile for a visitor, whichever identity they go by", async () => {
    const events = await sent(
      fact({ event: "access_request_submitted", distinctId: VISITOR }),
      fact({
        event: "access_request_submitted",
        distinctId: accessRequestIdentity(REQUEST),
      }),
      fact({ event: "signup_completed" }),
      fact({ event: "credit_grant_recorded", distinctId: "system:global" }),
    );
    expect(
      events.map(({ properties }) => properties.$process_person_profile),
    ).toEqual([false, false, undefined, undefined]);
  });

  it("merges a visitor into the user they became", async () => {
    const [event] = await sent(
      fact({
        event: "visitor_identified",
        properties: { visitor_id: VISITOR, environment: "production" },
      }),
    );
    expect(event).toMatchObject({ event: "$create_alias", distinct_id: USER });
    expect(event!.properties).toEqual({
      environment: "production",
      distinct_id: USER,
      alias: VISITOR,
      $lib: "ringee-backend",
      $geoip_disable: true,
    });
  });
});
