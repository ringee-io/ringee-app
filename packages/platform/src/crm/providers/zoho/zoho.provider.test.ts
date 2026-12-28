import { afterEach, describe, expect, it, vi } from "vitest";
import type { CrmCredentials } from "../../types";
import { ZohoProvider } from "./zoho.provider";

const credentials: CrmCredentials = {
  accessToken: "test-token",
  accountId: "123",
  connectionId: "connection-a",
  providerMetadata: { region: "eu", apiOrigin: "https://sandbox.zohoapis.eu" },
};
const adapter = () =>
  new ZohoProvider(
    {
      clientId: "test-app",
      clientSecret: "common-secret",
      regionalSecrets: { eu: "test-eu-secret" },
      authorizationRegion: "us",
    },
    {
      ttlSeconds: async () => -2,
      incrementWithExpiry: async () => 1,
      set: async () => undefined,
      getOrSet: async (_key, load) => load(),
    },
  );
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

function fetchStub(fn: (url: URL, init: RequestInit) => Response) {
  const fetch = vi.fn(async (url: string, init: RequestInit) =>
    fn(new URL(url), init),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe("ZohoProvider", () => {
  it("requests the secure search scope alongside the module scopes", () => {
    const url = new URL(
      adapter().getAuthorizationUrl({
        state: "bound-state",
        redirectUri: "https://api.ringee.test/callback",
      }),
    );
    expect(url.searchParams.get("scope")?.split(",")).toContain(
      "ZohoSearch.securesearch.READ",
    );
  });

  it("exchanges code in the selected data center and retains the sandbox domain on refresh", async () => {
    fetchStub((url, init) => {
      expect(url.origin).toBe("https://accounts.zoho.eu");
      const form = new URLSearchParams(String(init.body));
      expect(form.get("client_secret")).toBe("test-eu-secret");
      return json({
        access_token: "test-token",
        expires_in: 3600,
        api_domain: "https://sandbox.zohoapis.eu",
      });
    });
    const crm = adapter();
    const tokens = await crm.exchangeCode({
      code: "test-code",
      redirectUri: "https://api.ringee.test/callback",
      providerMetadata: { location: "eu" },
    });
    expect(tokens.providerMetadata).toEqual(credentials.providerMetadata);
    await expect(
      crm.refreshToken("test-refresh", credentials),
    ).resolves.toMatchObject({
      providerMetadata: credentials.providerMetadata,
    });
  });

  it("fails closed for an unexpected API domain or a missing OAuth scope", async () => {
    const fetch = fetchStub(() =>
      json({
        access_token: "test-token",
        expires_in: 3600,
        api_domain: "https://www.zohoapis.com",
      }),
    );
    await expect(
      adapter().exchangeCode({
        code: "test-code",
        redirectUri: "https://api.ringee.test/callback",
        providerMetadata: { location: "eu" },
      }),
    ).rejects.toMatchObject({ code: "AUTH_REVOKED" });
    expect(fetch).toHaveBeenCalledTimes(1);
    fetchStub(() => json({ code: "OAUTH_SCOPE_MISMATCH" }, 401));
    await expect(adapter().listMembers(credentials)).rejects.toMatchObject({
      code: "VALIDATION",
      retryable: false,
    });
  });

  it("uses returned pagination tokens and the Zoho OAuth authorization header", async () => {
    fetchStub((url, init) => {
      expect(url.origin).toBe("https://sandbox.zohoapis.eu");
      expect(url.searchParams.get("page_token")).toBe("opaque-token");
      expect(new Headers(init.headers).get("authorization")).toBe(
        "Zoho-oauthtoken test-token",
      );
      return json({
        data: [
          {
            id: "10",
            Account_Name: "Sample Company",
            Website: "https://www.example.test",
          },
        ],
        info: { more_records: true, next_page_token: "another" },
      });
    });
    await expect(
      adapter().listCompanies(credentials, "opaque-token"),
    ).resolves.toMatchObject({
      data: [{ company: { externalId: "10" }, domain: "example.test" }],
      nextPageToken: "another",
    });
  });
});
