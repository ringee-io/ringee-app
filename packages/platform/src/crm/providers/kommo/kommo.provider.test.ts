import { afterEach, describe, expect, it, vi } from "vitest";
import { requestPublic } from "../../../net/public-network";
import type { CrmCredentials } from "../../types";
import { KommoProvider } from "./kommo.provider";

vi.mock("../../../net/public-network", () => ({ requestPublic: vi.fn() }));

const redirectUri = "https://api.ringee.test/api/crm/kommo/oauth/callback";
const credentials: CrmCredentials = {
  accessToken: "test-token",
  accountId: "123",
  connectionId: "connection-a",
  providerMetadata: { accountHost: "test.kommo.com" },
};
const network = vi.mocked(requestPublic);
const adapter = () =>
  new KommoProvider(
    { clientId: "test-app", clientSecret: "test-secret", redirectUri },
    {
      ttlSeconds: async () => -2,
      incrementWithExpiry: async () => 1,
      set: async () => undefined,
    },
  );
const json = (body: unknown) => new Response(JSON.stringify(body));

afterEach(() => network.mockReset());

describe("KommoProvider", () => {
  it("exchanges and refreshes at the verified tenant host using Ringee's public-network transport", async () => {
    network.mockImplementation(async (url, init) => {
      expect(url.origin).toBe("https://test.kommo.com");
      expect(url.pathname).toBe("/oauth2/access_token");
      expect(JSON.parse(init.body as string)).toMatchObject({
        redirect_uri: redirectUri,
        client_id: "test-app",
      });
      return json({
        access_token: "test-token",
        refresh_token: "new-refresh",
        expires_in: 3600,
      });
    });
    const provider = adapter();
    const tokens = await provider.exchangeCode({
      code: "test",
      redirectUri,
      providerMetadata: { accountHost: "test.kommo.com" },
    });
    expect(tokens.providerMetadata).toEqual({ accountHost: "test.kommo.com" });
    await expect(
      provider.refreshToken("old", credentials),
    ).resolves.toMatchObject({ refreshToken: "new-refresh" });
  });

  it("denies an unrecognized account host without sending the client secret", async () => {
    expect(() =>
      adapter().exchangeCode({
        code: "test",
        redirectUri,
        providerMetadata: { accountHost: "test.kommo.com.evil.test" },
      }),
    ).toThrow("invalid Kommo account host");
    expect(network).not.toHaveBeenCalled();
  });

  it("uses Ringee-generated page numbers and rejects an external record from another account", async () => {
    network.mockResolvedValueOnce(
      json({
        _links: { next: { href: "https://untrusted.test" } },
        _embedded: {
          contacts: [
            {
              id: 1,
              name: "Test contact",
              account_id: 123,
              custom_fields_values: [
                {
                  field_code: "PHONE",
                  field_name: "Phone",
                  values: [{ value: "+14155552671" }],
                },
              ],
            },
          ],
        },
      }),
    );
    await expect(adapter().listPersons(credentials)).resolves.toMatchObject({
      data: [{ contact: { externalId: "1" }, phones: ["+14155552671"] }],
      nextPageToken: "2",
    });
    network.mockResolvedValueOnce(
      json({ id: 1, name: "Foreign", account_id: 999 }),
    );
    await expect(adapter().fetchPerson(credentials, "1")).rejects.toMatchObject(
      { code: "NOT_FOUND" },
    );
  });

  it.each([
    ["PHONE", "+14155552671"],
    ["EMAIL", "ada@example.test"],
  ])("checks the second search page for %s", async (field, value) => {
    network.mockImplementation(async (url, init) => {
      expect(init.method).toBe("GET");
      expect(url.origin).toBe("https://test.kommo.com");
      const page = url.searchParams.get("page");
      return json({
        _links: page === "1" ? { next: {} } : {},
        _embedded: {
          contacts: [
            {
              id: page === "1" ? 10 : 11,
              name: "Ada",
              account_id: 123,
              custom_fields_values: [
                {
                  field_code: page === "1" ? "OTHER" : field,
                  values: [{ value }],
                },
              ],
            },
          ],
        },
      });
    });
    const provider = adapter();
    const matches =
      field === "PHONE"
        ? await provider.searchByPhone(credentials, value, { limit: 1 })
        : await provider.searchByEmail(credentials, value, { limit: 1 });
    expect(matches).toMatchObject([{ externalId: "11" }]);
  });

  it("rejects an unfinished lookup before creating a contact", async () => {
    network.mockImplementation(async (_url, init) => {
      expect(init.method).toBe("GET");
      return json({ _links: { next: {} }, _embedded: { contacts: [] } });
    });
    await expect(
      adapter().upsertPerson(credentials, { phoneE164: "+14155552671" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("confirms the account for ID-only contact and company creation responses", async () => {
    network.mockImplementation(async (url, init) => {
      if (
        url.pathname.endsWith("/contacts/17") ||
        url.pathname.endsWith("/companies/17")
      ) {
        expect(init.method).toBe("GET");
        return json({ id: 17, account_id: 123 });
      }
      const collection = url.pathname.split("/").at(-1)!;
      return json({
        _embedded: {
          [collection]: init.method === "POST" ? [{ id: 17 }] : [],
        },
      });
    });
    const provider = adapter();
    await expect(
      provider.upsertPerson(credentials, { phoneE164: "+14155552671" }),
    ).resolves.toEqual({ externalId: "17", externalType: "person" });
    await expect(
      provider.upsertCompany(credentials, { name: "Ada's company" }),
    ).resolves.toEqual({ externalId: "17", externalType: "company" });
    expect(
      network.mock.calls.filter(([url]) => url.pathname.endsWith("/17")),
    ).toHaveLength(2);
  });
});
