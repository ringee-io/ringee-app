/// <reference types="node" />

import "reflect-metadata";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { apiConfiguration } from "@ringee/configuration";
import type { OwnershipContext } from "@ringee/platform";
import type { ProductAnalyticsService } from "@ringee/services";
import { ProductAnalyticsController } from "./product-analytics.controller";

const config = apiConfiguration as { BACKOFFICE_SUPER_ADMIN_EMAILS?: string };

function identityOf(emails?: Array<{ email: string; status: string }>) {
  const controller = new ProductAnalyticsController({
    identity: (ctx: OwnershipContext) => ({ distinctId: ctx.userId }),
  } as unknown as ProductAnalyticsService);
  return controller.identity({ id: "user-1", activeOrgId: "org-1", emails });
}

describe("GET /analytics/identity", () => {
  it("marks Ringee's staff by a verified address of the allowlist, and nobody else", () => {
    const before = config.BACKOFFICE_SUPER_ADMIN_EMAILS;
    config.BACKOFFICE_SUPER_ADMIN_EMAILS =
      "staff@example.test, Boss@example.test";
    try {
      const verified = (email: string) => [{ email, status: "verified" }];
      assert.deepEqual(identityOf(verified("boss@example.test")), {
        distinctId: "user-1",
        internal: true,
      });
      assert.equal(identityOf(verified("Staff@Example.test")).internal, true);
      assert.equal(identityOf(verified("buyer@acme.test")).internal, false);
      assert.equal(
        identityOf([{ email: "staff@example.test", status: "unverified" }])
          .internal,
        false,
      );
      assert.equal(identityOf().internal, false);

      config.BACKOFFICE_SUPER_ADMIN_EMAILS = undefined;
      assert.equal(identityOf(verified("staff@example.test")).internal, false);
    } finally {
      config.BACKOFFICE_SUPER_ADMIN_EMAILS = before;
    }
  });
});
