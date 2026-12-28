import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { verifyPipedriveIframe } from "./pipedrive-iframe";

describe("Pipedrive dialer iframe", () => {
  it("accepts a current signed company and user and rejects a different workspace", async () => {
    const secret = "test-iframe-secret";
    const token = await new SignJWT({ companyId: 1234, userId: 5678 })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode(secret));
    await expect(
      verifyPipedriveIframe(
        token,
        { companyId: "1234", userId: "5678" },
        secret,
      ),
    ).resolves.toBe(true);
    await expect(
      verifyPipedriveIframe(
        token,
        { companyId: "321", userId: "5678" },
        secret,
      ),
    ).resolves.toBe(false);
    await expect(
      verifyPipedriveIframe(
        token,
        { companyId: "1234", userId: "5678" },
        "different-secret",
      ),
    ).resolves.toBe(false);
  });
});
