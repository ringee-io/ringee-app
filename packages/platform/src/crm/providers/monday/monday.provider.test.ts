import { afterEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { crmActivityReference } from "../../activity-reference";
import type { CrmCredentials } from "../../types";
import { MondayProvider } from "./monday.provider";
import { verifyMondayWebhook } from "./monday.webhook";

const redis = () => ({
  ttlSeconds: async () => -2,
  incrementWithExpiry: async () => 1,
  set: vi.fn(async () => undefined),
  getOrSet: async <T>(_key: string, factory: () => Promise<T>) => factory(),
});
const adapter = (cache = redis()) =>
  new MondayProvider(
    { clientId: "test-client", clientSecret: "test-secret" },
    cache,
  );
const config = {
  contactBoardId: "10",
  companyBoardId: "20",
  taskBoardId: "30",
};
const creds: CrmCredentials = {
  accessToken: "test-token",
  connectionId: "test-connection",
  accountId: "1",
  providerMetadata: {
    ...config,
    columns: {
      person: { phone: "phone", email: "email" },
      task: { date: "date" },
    },
  },
};
const json = (data: unknown) => new Response(JSON.stringify(data));
const graph = (data: unknown) => json({ data });
const item = {
  id: "42",
  name: "Example",
  board: { id: "10" },
  column_values: [],
};

afterEach(() => vi.unstubAllGlobals());

describe("MondayProvider", () => {
  it("requires PKCE and the monday issuer and exchanges the saved board selection", async () => {
    const provider = adapter();
    const redirectUri = "https://ringee.test/callback";
    const url = new URL(
      provider.getAuthorizationUrl({
        state: "browser-state",
        redirectUri,
        codeChallenge: "s256",
        providerMetadata: config,
      }),
    );
    expect(url.href).toContain("https://auth.monday.com/oauth2/authorize?");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    const fetch = vi.fn().mockResolvedValueOnce(
      json({
        access_token: "new",
        refresh_token: "rotation",
        expires_in: 3600,
      }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(
      provider.exchangeCode({
        redirectUri,
        code: "x",
        providerMetadata: { ...config, issuer: "https://other.test" },
        codeVerifier: "saved",
      }),
    ).rejects.toMatchObject({ code: "AUTH_REVOKED" });
    await expect(
      provider.exchangeCode({
        redirectUri,
        code: "x",
        providerMetadata: { ...config, issuer: "https://auth.monday.com" },
        codeVerifier: "saved",
      }),
    ).resolves.toMatchObject({
      refreshToken: "rotation",
      providerMetadata: config,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      code_verifier: "saved",
    });
  });

  it("blocks records from boards outside the connection before making a mutation", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        graph({ items: [{ ...item, board: { id: "99" } }] }),
      );
    vi.stubGlobal("fetch", fetch);
    await expect(
      adapter().addNote(creds, {
        recordType: "person",
        recordId: "42",
        body: "a note",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1].headers).toMatchObject({
      "API-Version": "2026-10",
    });
  });

  it("reconciles the item and repairs a task whose description write failed", async () => {
    const key = "follow-up-1";
    const taskName = "Follow up " + crmActivityReference(key);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(graph({ items: [item] }))
      .mockResolvedValueOnce(
        graph({
          boards: [
            {
              items_page: {
                cursor: null,
                items: [
                  {
                    id: "80",
                    name: taskName,
                    board: { id: "30" },
                    column_values: [],
                  },
                ],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(graph({ items: [{ updates: [] }] }))
      .mockResolvedValueOnce(graph({ create_update: { id: "81" } }));
    vi.stubGlobal("fetch", fetch);
    await expect(
      adapter().createTask(creds, {
        title: "Follow up",
        body: "Tomorrow",
        linkedRecords: [{ externalId: "42", externalType: "person" }],
        idempotencyKey: key,
      }),
    ).resolves.toMatchObject({ externalId: "80" });
    expect(
      fetch.mock.calls
        .map((call) => JSON.parse(call[1].body).query)
        .some((query) => query.includes("create_item")),
    ).toBe(false);
    expect(fetch.mock.calls[3][1].headers).toHaveProperty("Idempotency-Key");
  });

  it("sets the phone country on a new person and when updating a company", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        graph({ items_page_by_column_values: { cursor: null, items: [] } }),
      )
      .mockResolvedValueOnce(graph({ create_item: { id: "42" } }))
      .mockResolvedValueOnce(
        graph({
          boards: [
            {
              items_page: {
                cursor: null,
                items: [{ ...item, name: "Example", board: { id: "20" } }],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        graph({ change_multiple_column_values: { id: "42" } }),
      );
    vi.stubGlobal("fetch", fetch);
    const provider = adapter();
    await provider.upsertPerson(creds, { phoneE164: "+12025550169" });
    await provider.upsertCompany(
      {
        ...creds,
        providerMetadata: {
          ...creds.providerMetadata,
          columns: { company: { phone: "phone" } },
        },
      },
      { name: "Example", phoneE164: "+33612345678" },
    );
    for (const [index, phone, countryShortName] of [
      [1, "+12025550169", "US"],
      [3, "+33612345678", "FR"],
    ] as const) {
      const request = fetch.mock.calls[index][1];
      expect(request.headers["API-Version"]).toBe("2026-10");
      expect(JSON.parse(JSON.parse(request.body).variables.values)).toEqual({
        phone: { phone, countryShortName },
      });
    }
  });

  it("uses a GraphQL retry hint even when the HTTP status is 200", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        json({ errors: [{ extensions: { retry_in_seconds: 53 } }] }),
      );
    vi.stubGlobal("fetch", fetch);
    const cache = redis();
    await expect(adapter(cache).fetchPerson(creds, "42")).rejects.toMatchObject(
      { code: "RATE_LIMITED", retryAfterMs: 53_000 },
    );
    expect(cache.set).toHaveBeenCalledWith(
      "crm:monday:rate-limit:1",
      "1",
      53_000,
    );
  });
});

describe("monday signed board webhooks", () => {
  const url = "https://ringee.test/api/crm/monday/webhook";
  const secret = "test-signing-secret";
  const event = {
    event: {
      type: "update_column_value",
      boardId: 10,
      pulseId: 42,
      triggerUuid: "event-id",
    },
  };
  const sign = (audience: string, expires: string | number = "2m") =>
    new SignJWT({ accountId: 5 })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime(expires)
      .setAudience(audience)
      .sign(new TextEncoder().encode(secret));
  it("authenticates the account and callback and rejects missing, expired or invalid proof", async () => {
    const jwt = await sign(url);
    await expect(verifyMondayWebhook(event, jwt, secret, url)).resolves.toEqual(
      {
        externalAccountId: "5",
        externalId: "42",
        boardId: "10",
        eventId: "event-id",
      },
    );
    await expect(
      verifyMondayWebhook(event, jwt, "wrong-key", url),
    ).resolves.toBeNull();
    await expect(
      verifyMondayWebhook(event, await sign("https://other.test"), secret, url),
    ).resolves.toBeNull();
    await expect(
      verifyMondayWebhook(event, await sign(url, 1), secret, url),
    ).resolves.toBeNull();
    await expect(
      verifyMondayWebhook(
        { challenge: "challenge-token" },
        undefined,
        secret,
        url,
      ),
    ).resolves.toBeNull();
    await expect(
      verifyMondayWebhook({ challenge: "challenge-token" }, jwt, secret, url),
    ).resolves.toEqual({ challenge: "challenge-token" });
  });
});
