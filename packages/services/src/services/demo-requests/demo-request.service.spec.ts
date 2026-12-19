import "reflect-metadata";

import assert from "node:assert/strict";
import { it } from "node:test";
import type {
  CreateDemoRequestData,
  DemoRequestRepository,
} from "@ringee/database";
import type { OrchestratorService } from "@ringee/platform";
import type { ProductAnalyticsService } from "../analytics/product-analytics.service";
import { DemoRequestService } from "./demo-request.service";

it("stores bounded acquisition with the request and hands off review without an analytics insert", async (t) => {
  const stored: CreateDemoRequestData[] = [];
  const handoff: string[] = [];
  const repo = {
    findRecentByEmail: async () => null,
    create: async (data: CreateDemoRequestData) => {
      stored.push(data);
      return { id: "request-1" };
    },
  } as unknown as DemoRequestRepository;
  const orchestrator = {
    reviewDemoRequest: async (id: string) => {
      handoff.push(id);
    },
  } as unknown as OrchestratorService;
  const analytics = { enabled: true } as ProductAnalyticsService;
  const service = new DemoRequestService(repo, orchestrator, analytics);
  const emails = service as unknown as {
    confirmRequester: () => Promise<void>;
    notifyTeam: () => Promise<boolean>;
  };
  t.mock.method(emails, "confirmRequester", async () => {
    handoff.push("confirmation");
  });
  t.mock.method(emails, "notifyTeam", async () => {
    handoff.push("team");
    return true;
  });

  const result = await service.createRequest({
    firstName: "Test",
    lastName: "Contact",
    email: "test@example.invalid",
    phoneNumber: "+12025550123",
    companyWebsite: "https://example.invalid",
    numberOfUsers: "2",
    referralSource: "Search",
    landingPath: "/guides/internal-customer-label",
    acquisitionChannel: "organic_search",
  });

  assert.deepEqual(result, { ok: true });
  assert.equal(stored[0]?.landingPath, null);
  assert.equal(stored[0]?.acquisitionChannel, "organic_search");
  assert.deepEqual(handoff, ["confirmation", "request-1", "team"]);
});
