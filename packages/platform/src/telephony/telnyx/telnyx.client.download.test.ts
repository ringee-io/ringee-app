import { HttpException, Logger } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@ringee/configuration", () => ({
  apiConfiguration: { TELNYX_API_KEY: "test-key-not-real" },
}));

import { TelnyxClient } from "./telnyx.client";

/**
 * `download` fetches a signed link, not an API path. `fetch` is replaced: no
 * request leaves the test.
 */
describe("TelnyxClient.download", () => {
  const signed =
    "https://storage.example/rec.mp3?X-Amz-Credential=AKIA-test&X-Amz-Signature=deadbeef";

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps the storage's status on a refusal, so an expired link is recognisable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Request has expired", { status: 403 })),
    );
    vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);

    const failure = await new TelnyxClient()
      .download(signed)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(HttpException);
    expect((failure as HttpException).getStatus()).toBe(403);
  });

  it("never logs the link's signature", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Request has expired", { status: 403 })),
    );
    const warn = vi
      .spyOn(Logger.prototype, "warn")
      .mockImplementation(() => undefined);

    await new TelnyxClient().download(signed).catch(() => undefined);

    const logged = warn.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("https://storage.example/rec.mp3");
    expect(logged).not.toContain("X-Amz-Signature");
    expect(logged).not.toContain("AKIA-test");
  });

  it("returns the bytes of a link that opens", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(Uint8Array.from([1, 2, 3]))),
    );

    const bytes = await new TelnyxClient().download(signed);

    expect(Array.from(new Uint8Array(bytes))).toEqual([1, 2, 3]);
  });
});
