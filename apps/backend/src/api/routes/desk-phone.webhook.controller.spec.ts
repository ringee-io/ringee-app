import "reflect-metadata";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { apiConfiguration } from "@ringee/configuration";
import { DeskPhoneWebhookController } from "./desk-phone.webhook.controller";

const enabled = apiConfiguration.DESK_PHONES_ENABLED;
before(() => {
  (apiConfiguration as { DESK_PHONES_ENABLED: boolean }).DESK_PHONES_ENABLED =
    true;
});
after(() => {
  (apiConfiguration as { DESK_PHONES_ENABLED: boolean }).DESK_PHONES_ENABLED =
    enabled;
});

function setup(failure: Error) {
  const controller = new DeskPhoneWebhookController(
    {
      handleEvent: async () => {
        throw failure;
      },
    } as never,
    { verify: () => true } as never,
    { normalize: () => null } as never,
    { handleControlledEvent: async () => false } as never,
  );
  const deliver = (eventType: string) => {
    const body = {
      data: { event_type: eventType, payload: { call_control_id: "v3:a" } },
    };
    return controller.handle(
      { rawBody: Buffer.from(JSON.stringify(body)) } as never,
      {
        "telnyx-signature-ed25519": "signature",
        "telnyx-timestamp": "1796406502",
      },
      body,
    );
  };
  return { deliver };
}

describe("DeskPhoneWebhookController", () => {
  /**
   * Acknowledging a cost that did not settle loses the charge for good;
   * answering with an error makes the provider deliver it again.
   */
  it("hands a failed cost settlement back to the provider", async () => {
    const failure = new Error("database unavailable");
    const { deliver } = setup(failure);

    await assert.rejects(
      deliver("call.cost"),
      (error: unknown) => error === failure,
    );
  });

  it("acknowledges every other failure, as before", async () => {
    const { deliver } = setup(new Error("transfer refused"));

    assert.deepEqual(await deliver("call.initiated"), { received: true });
  });
});
