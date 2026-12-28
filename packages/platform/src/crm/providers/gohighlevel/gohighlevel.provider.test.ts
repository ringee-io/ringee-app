import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CrmCredentials } from "../../types";
import { GoHighLevelProvider } from "./gohighlevel.provider";
import { verifyGoHighLevelWebhook } from "./gohighlevel.webhook";

const creds: CrmCredentials = {
  accessToken: "token",
  accountId: "location-a",
  connectionId: "connection-a",
  providerMetadata: { locationId: "location-a", companyId: "company-a" },
};

function provider() {
  return new GoHighLevelProvider(
    {
      clientId: "app",
      clientSecret: "test-secret",
      scopes: ["contacts.readonly", "contacts.write"],
    },
    {
      getOrSet: async (_key, load) => load(),
      incrementWithExpiry: async () => 1,
      ttlSeconds: async () => -2,
      set: async () => undefined,
    },
  );
}

function json(data: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(data), init);
}

function stubFetch(handler: (url: URL, init: RequestInit) => Response) {
  const fetch = vi.fn(async (url: string, init: RequestInit) =>
    handler(new URL(url), init),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe("GoHighLevelProvider", () => {
  it("uses the sub-account OAuth exchange and the current API version", async () => {
    const drive = provider();
    const redirectUri =
      "https://api.ringee.test/api/crm/gohighlevel/oauth/callback";
    const start = new URL(
      drive.getAuthorizationUrl({ state: "bound-state", redirectUri }),
    );
    expect(start.hostname).toBe("marketplace.gohighlevel.com");
    expect(start.searchParams.get("state")).toBe("bound-state");
    stubFetch((url, init) => {
      expect(new Headers(init.headers).get("version")).toBe("v3");
      if (url.pathname === "/oauth/token") {
        const form = new URLSearchParams(String(init.body));
        expect(form.get("user_type")).toBe("Location");
        return json({
          access_token: "token",
          refresh_token: "rotated",
          expires_in: 3600,
          locationId: "location-a",
          userType: "Location",
        });
      }
      expect(url.pathname).toBe("/locations/location-a");
      return json({
        location: {
          id: "location-a",
          name: "Test location",
          companyId: "company-a",
        },
      });
    });
    const tokens = await drive.exchangeCode({ code: "test-code", redirectUri });
    await expect(
      drive.getWorkspaceInfo({
        ...creds,
        accountId: "",
        providerMetadata: tokens.providerMetadata,
      }),
    ).resolves.toMatchObject({
      accountId: "location-a",
      metadata: { companyId: "company-a", locationId: "location-a" },
    });
    await expect(drive.refreshToken("old")).resolves.toMatchObject({
      refreshToken: "rotated",
    });
  });

  it("rejects legacy or wrong-location credentials without reaching HighLevel", async () => {
    const fetch = stubFetch(() => json({}));
    await expect(
      provider().listPersons({ ...creds, providerMetadata: undefined }),
    ).rejects.toMatchObject({ code: "AUTH_REVOKED" });
    await expect(
      provider().listPersons({ ...creds, accountId: "another-location" }),
    ).rejects.toMatchObject({ code: "AUTH_REVOKED" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("imports advanced-search cursors and associates normalized custom fields with their names", async () => {
    stubFetch((url, init) => {
      if (url.pathname.endsWith("/customFields"))
        return json({ customFields: [{ name: "Ringee Campaign", id: "key" }] });
      expect(JSON.parse(String(init.body))).toMatchObject({
        locationId: "location-a",
        searchAfter: [7, "record-prev"],
        pageLimit: 1,
      });
      return json({
        contacts: [
          {
            id: "record-1",
            locationId: "location-a",
            phone: "+14155552671",
            customFields: [{ id: "key", value: "campaign-a" }],
            searchAfter: [8, "record-1"],
          },
        ],
      });
    });
    await expect(
      provider().listPersons(creds, '[7,"record-prev"]', 1),
    ).resolves.toMatchObject({
      data: [
        {
          contact: { externalId: "record-1" },
          customFields: { "Ringee Campaign": "campaign-a" },
        },
      ],
      nextPageToken: '[8,"record-1"]',
    });
  });

  it("refuses to send a note if the returned contact belongs to another location", async () => {
    const fetch = stubFetch(() =>
      json({ contact: { id: "contact-a", locationId: "location-b" } }),
    );
    await expect(
      provider().addNote(creds, {
        recordId: "contact-a",
        recordType: "person",
        body: "note",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(["GET"]);
  });

  it("uses additional phone and email objects for import and matching", async () => {
    const contact = {
      id: "record-1",
      locationId: "location-a",
      additionalPhones: [null, { phone: "+14155552671", phoneLabel: "Work" }],
      additionalEmails: [{ email: "ada@example.test" }],
    };
    stubFetch((url) =>
      url.pathname.endsWith("/record-1")
        ? json({ contact })
        : json({ contacts: [contact] }),
    );
    const adapter = provider();
    await expect(adapter.fetchPerson(creds, "record-1")).resolves.toMatchObject(
      {
        phones: ["+14155552671"],
        emails: ["ada@example.test"],
      },
    );
    await expect(
      adapter.searchByPhone(creds, "+14155552671"),
    ).resolves.toMatchObject([
      { externalId: "record-1", matchedOn: "phone_exact" },
    ]);
    await expect(
      adapter.searchByEmail(creds, "ADA@example.test"),
    ).resolves.toMatchObject([
      { externalId: "record-1", emails: ["ada@example.test"] },
    ]);
  });

  it("reconciles an already written note by its stable key", async () => {
    let body: string | undefined;
    const fetch = stubFetch((url, init) => {
      if (!url.pathname.endsWith("/notes"))
        return json({ contact: { id: "contact-a", locationId: "location-a" } });
      if (init.method === "GET")
        return json({ notes: body ? [{ id: "note-a", body }] : [] });
      body = JSON.parse(String(init.body)).body;
      expect(body).toContain("&lt;script&gt;");
      return json({ note: { id: "note-a" } });
    });
    const crm = provider();
    const note = {
      recordId: "contact-a",
      recordType: "person" as const,
      body: "<script>",
      idempotencyKey: "note-1",
    };
    expect(await crm.addNote(creds, note)).toEqual(
      await crm.addNote(creds, note),
    );
    expect(
      fetch.mock.calls.filter(([, init]) => init.method === "POST"),
    ).toHaveLength(1);
  });

  it("honors the daily reset returned on 429", async () => {
    stubFetch(() =>
      json(
        {},
        {
          status: 429,
          headers: {
            "X-RateLimit-Daily-Remaining": "0",
            "X-RateLimit-Daily-Reset": "52341000",
          },
        },
      ),
    );
    await expect(provider().listCompanies(creds)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      retryAfterMs: 52_341_000,
    });
  });
});

describe("HighLevel webhook verification", () => {
  it("verifies raw Ed25519 deliveries and rejects altered bodies", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const body = Buffer.from(
      '{"type":"ContactUpdate","locationId":"location-a","id":"person-a","webhookId":"delivery-a"}',
    );
    const signature = sign(null, body, privateKey).toString("base64");
    expect(verifyGoHighLevelWebhook(body, signature, [publicKey])).toEqual({
      externalAccountId: "location-a",
      externalId: "person-a",
      recordType: "person",
      eventId: "delivery-a",
    });
    expect(() =>
      verifyGoHighLevelWebhook(
        Buffer.concat([body, Buffer.from(" ")]),
        signature,
        [publicKey],
      ),
    ).toThrow("invalid HighLevel webhook signature");
    expect(() =>
      verifyGoHighLevelWebhook(body, undefined, [publicKey]),
    ).toThrow("invalid HighLevel webhook signature");
  });
});
