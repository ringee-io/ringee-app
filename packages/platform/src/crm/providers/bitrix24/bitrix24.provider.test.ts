import { afterEach, describe, expect, it, vi } from "vitest";
import { requestPublic } from "../../../net/public-network";
import type { CrmCallLogInput, CrmCredentials } from "../../types";
import { Bitrix24Provider } from "./bitrix24.provider";

vi.mock("../../../net/public-network", () => ({ requestPublic: vi.fn() }));
const network = vi.mocked(requestPublic);
const redis = () => ({
  ttlSeconds: async () => -2,
  incrementWithExpiry: async () => 1,
  set: vi.fn(async () => undefined),
  getOrSet: async <T>(_key: string, factory: () => Promise<T>) => factory(),
});
const adapter = (cache = redis()) =>
  new Bitrix24Provider(
    { clientId: "test-client", clientSecret: "test-secret" },
    cache,
  );
const json = (data: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(data), init);
const creds: CrmCredentials = {
  accessToken: "test-token",
  accountId: "1234567890123456",
  connectionId: "local-1",
  providerMetadata: {
    portal: "test.bitrix24.es",
    memberId: "1234567890123456",
    userId: "7",
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  network.mockReset();
});

describe("Bitrix24Provider", () => {
  it("routes authorization to the selected cloud portal and rejects a mismatched token endpoint", async () => {
    const provider = adapter();
    const input = {
      state: "bound",
      redirectUri: "https://ringee.test/callback",
      providerMetadata: { portal: "https://TEST.bitrix24.es/" },
    };
    expect(new URL(provider.getAuthorizationUrl(input)).origin).toBe(
      "https://test.bitrix24.es",
    );
    expect(() =>
      provider.getAuthorizationUrl({
        ...input,
        providerMetadata: { portal: "test.bitrix24.es.attacker.test" },
      }),
    ).toThrow(/cloud portal/);
    const fetch = vi.fn().mockResolvedValueOnce(
      json({
        access_token: "access",
        refresh_token: "refresh",
        expires_in: 3600,
        client_endpoint: "https://other.bitrix24.es/rest/",
        member_id: "1234567890123456",
      }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(
      provider.exchangeCode({
        code: "code",
        redirectUri: input.redirectUri,
        providerMetadata: input.providerMetadata,
      }),
    ).rejects.toMatchObject({ code: "AUTH_REVOKED" });
    expect(new URL(fetch.mock.calls[0][0]).hostname).toBe("oauth.bitrix.info");
    expect(network).not.toHaveBeenCalled();
  });

  it("routes only to the validated portal, keeps auth outside request URLs and maps rate errors", async () => {
    const cache = redis();
    network
      .mockResolvedValueOnce(json({ result: { ID: "7" } }))
      .mockResolvedValueOnce(
        json(
          { error: "QUERY_LIMIT_EXCEEDED" },
          { status: 503, headers: { "Retry-After": "3" } },
        ),
      );
    const provider = adapter(cache);
    await expect(provider.getWorkspaceInfo(creds)).resolves.toMatchObject({
      accountId: "1234567890123456",
    });
    expect(network.mock.calls[0][0].href).toBe(
      "https://test.bitrix24.es/rest/profile",
    );
    expect(JSON.parse(String(network.mock.calls[0][1].body))).toEqual({
      auth: "test-token",
    });
    await expect(provider.fetchPerson(creds, "9")).rejects.toMatchObject({
      code: "RATE_LIMITED",
      retryAfterMs: 3000,
    });
    expect(cache.set).toHaveBeenCalledWith(
      "crm:bitrix24:rate-limit:test.bitrix24.es",
      "1",
      3000,
    );
  });

  it("refreshes with the connected portal and the recorded member ID", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(
      json({
        access_token: "rotated-access",
        refresh_token: "rotated-refresh",
        expires_in: 3600,
        client_endpoint: "https://test.bitrix24.es/rest/",
        member_id: creds.accountId,
      }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(
      adapter().refreshToken("old-refresh", creds),
    ).resolves.toMatchObject({
      refreshToken: "rotated-refresh",
      providerMetadata: {
        portal: "test.bitrix24.es",
        memberId: creds.accountId,
      },
    });
    expect(new URL(fetch.mock.calls[0][0]).searchParams.get("grant_type")).toBe(
      "refresh_token",
    );
  });

  it("writes a native call once and reconciles by origin and owner on replay", async () => {
    network
      .mockResolvedValueOnce(json({ result: [] }))
      .mockResolvedValueOnce(json({ result: 12 }))
      .mockResolvedValueOnce(json({ result: [{ ID: "12" }] }));
    const call: CrmCallLogInput = {
      idempotencyKey: "call-key",
      ringeeCallId: "call",
      direction: "outbound",
      from: "+14155552671",
      to: "+12125550101",
      startedAt: new Date("2026-12-20T10:00:00Z"),
      ownerExternalId: "8",
      linkedRecords: [{ externalType: "person", externalId: "9" }],
    };
    const provider = adapter();
    await expect(provider.logCall(creds, call)).resolves.toMatchObject({
      activityId: "12",
    });
    await expect(provider.logCall(creds, call)).resolves.toMatchObject({
      activityId: "12",
    });
    const body = JSON.parse(String(network.mock.calls[1][1].body));
    expect(body.fields).toMatchObject({
      TYPE_ID: 2,
      OWNER_TYPE_ID: 3,
      OWNER_ID: "9",
      DIRECTION: 2,
      RESPONSIBLE_ID: "8",
      COMPLETED: "Y",
      COMMUNICATIONS: [
        { ENTITY_ID: "9", ENTITY_TYPE_ID: 3, VALUE: "+12125550101" },
      ],
    });
    expect(
      JSON.parse(String(network.mock.calls[2][1].body)).filter["=ORIGIN_ID"],
    ).toBe(body.fields.ORIGIN_ID);
    expect(network.mock.calls[2][0].pathname).toBe("/rest/crm.activity.list");
  });

  it("continues a multi-request operation after its short quota window fills", async () => {
    const cache = redis();
    let attempts = 0;
    cache.incrementWithExpiry = async () => [1, 2, 3, 1][attempts++];
    network
      .mockResolvedValueOnce(json({ result: [] }))
      .mockResolvedValueOnce(json({ result: [] }))
      .mockResolvedValueOnce(json({ result: 12 }));
    await expect(
      adapter(cache).upsertCompany(creds, {
        name: "Example",
        domain: "example.test",
      }),
    ).resolves.toMatchObject({ externalId: "12" });
    expect(attempts).toBe(4);
    expect(network).toHaveBeenCalledTimes(3);
  });
});
