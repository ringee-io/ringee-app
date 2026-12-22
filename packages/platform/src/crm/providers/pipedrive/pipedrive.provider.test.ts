import { afterEach, describe, expect, it, vi } from "vitest";
import type { CrmCallLogInput, CrmCredentials } from "../../types";
import { PipedriveProvider } from "./pipedrive.provider";

const API = "https://acme.pipedrive.com";
const credentials: CrmCredentials = {
  accessToken: "test-token",
  refreshToken: "test-refresh",
  accountId: "528",
  connectionId: "test-connection",
  providerMetadata: { apiOrigin: API },
};

function provider() {
  return new PipedriveProvider(
    { clientId: "test-app", clientSecret: "test-secret" },
    {
      getOrSet: async (_key, load) => load(),
      incrementWithExpiry: async () => 1,
      ttlSeconds: async () => -2,
      set: async () => undefined,
    },
  );
}

function envelope(data: unknown, additional_data?: object) {
  return new Response(JSON.stringify({ success: true, data, additional_data }));
}

function stubFetch(handler: (url: URL, init: RequestInit) => Response) {
  const fetch = vi.fn(async (url: string, init: RequestInit) =>
    handler(new URL(url), init),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe("PipedriveProvider", () => {
  it.each([
    [{ firstName: "Ada", lastName: "Lovelace" }, "Ada Lovelace"],
    [{}, "+14155552671"],
  ])(
    "creates a person with one name representation (%j)",
    async (names, name) => {
      const fetch = stubFetch((url, init) => {
        if (init.method === "GET") {
          expect(url.pathname).toBe("/api/v2/persons/search");
          return envelope({ items: [] });
        }
        expect(url.pathname).toBe("/api/v2/persons");
        expect(JSON.parse(String(init.body))).toEqual({
          name,
          phones: [{ value: "+14155552671", primary: true }],
        });
        return envelope({ id: 41 });
      });
      await expect(
        provider().upsertPerson(credentials, {
          phoneE164: "+14155552671",
          ...names,
        }),
      ).resolves.toEqual({ externalId: "41", externalType: "person" });
      expect(
        fetch.mock.calls.filter(([, init]) => init.method === "POST"),
      ).toHaveLength(1);
    },
  );

  it("exchanges an OAuth code using Basic auth and binds data requests to the returned company domain", async () => {
    const drive = provider();
    const redirectUri =
      "https://api.ringee.test/api/crm/pipedrive/oauth/callback";
    const url = new URL(
      drive.getAuthorizationUrl({ state: "browser-state", redirectUri }),
    );
    expect(url.origin).toBe("https://oauth.pipedrive.com");
    expect(url.searchParams.get("state")).toBe("browser-state");
    expect(url.searchParams.get("redirect_uri")).toBe(redirectUri);

    stubFetch((request, options) => {
      expect(options.redirect).toBe("error");
      if (request.pathname === "/oauth/token") {
        expect(request.origin).toBe("https://oauth.pipedrive.com");
        expect(new Headers(options.headers).get("authorization")).toBe(
          `Basic ${Buffer.from("test-app:test-secret").toString("base64")}`,
        );
        expect(
          new URLSearchParams(String(options.body)).get("grant_type"),
        ).toBe("authorization_code");
        return new Response(
          JSON.stringify({
            access_token: "test-token",
            refresh_token: "test-refresh",
            expires_in: 3600,
            api_domain: API,
            scope: "base contacts:full",
          }),
        );
      }
      expect(request.href).toBe(`${API}/api/v1/users/me`);
      expect(new Headers(options.headers).get("authorization")).toBe(
        "Bearer test-token",
      );
      return envelope({ id: 3, company_id: 528, company_name: "Acme" });
    });
    const tokens = await drive.exchangeCode({ code: "test-code", redirectUri });
    expect(tokens.scopes).toEqual(["base", "contacts:full"]);
    await expect(
      drive.getWorkspaceInfo({
        ...credentials,
        accountId: "",
        providerMetadata: tokens.providerMetadata,
      }),
    ).resolves.toMatchObject({ accountId: "528", accountName: "Acme" });
  });

  it("rejects an unexpected API origin before sending credentials", async () => {
    const fetch = stubFetch(() => envelope({}));
    for (const origin of [
      "https://acme.pipedrive.com.example.test",
      "https://acme.pipedrive.com@local.test",
      "http://acme.pipedrive.com",
      "https://acme.pipedrive.com/other",
    ]) {
      await expect(
        provider().listPersons({
          ...credentials,
          providerMetadata: { apiOrigin: origin },
        }),
      ).rejects.toMatchObject({ code: "AUTH_REVOKED" });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refreshes on OAuth invalid grants only and keeps permission and rate-limit errors actionable", async () => {
    const drive = provider();
    stubFetch((url) => {
      if (url.pathname === "/oauth/token")
        return new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: 400,
        });
      if (url.pathname.endsWith("organizations"))
        return new Response("{}", {
          status: 429,
          headers: { "Retry-After": "660" },
        });
      return new Response(JSON.stringify({ message: "redacted test value" }), {
        status: 403,
      });
    });
    await expect(drive.refreshToken("test-refresh")).rejects.toMatchObject({
      code: "AUTH_REVOKED",
    });
    await expect(drive.listCompanies(credentials)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      retryAfterMs: 660_000,
    });
    await expect(drive.listMembers(credentials)).rejects.toMatchObject({
      code: "VALIDATION",
      providerDetails: undefined,
    });
  });

  it("passes v2 cursors unchanged and exposes the configured campaign field by name", async () => {
    stubFetch((request) => {
      if (request.pathname.endsWith("personFields"))
        return envelope([
          { field_code: "account-field", field_name: "Ringee Campaign" },
        ]);
      expect(request.searchParams.get("cursor")).toBe("opaque+/=");
      return envelope(
        [
          {
            id: 1,
            name: "Test Person",
            org_id: 2,
            owner_id: 3,
            phones: [{ value: "+14155552671" }],
            custom_fields: { "account-field": "campaign-value" },
          },
        ],
        { next_cursor: "page-3" },
      );
    });
    await expect(
      provider().listPersons(credentials, "opaque+/="),
    ).resolves.toMatchObject({
      data: [
        {
          contact: { externalId: "1" },
          company: { externalId: "2" },
          phones: ["+14155552671"],
          customFields: { campaign: "campaign-value" },
        },
      ],
      nextPageToken: "page-3",
    });
  });

  it("filters phone results and preserves the owner and nonempty fields of existing people", async () => {
    const fetch = stubFetch((request, options) => {
      if (request.pathname.endsWith("/search"))
        return envelope({
          items: [
            { item: { id: 2, name: "Other Person", phones: ["+33155555555"] } },
            {
              item: {
                id: 1,
                name: "Existing Person",
                phones: ["+14155552671"],
              },
            },
          ],
        });
      expect(request.pathname).toBe("/api/v2/persons/1");
      if (options.method === "PATCH") {
        expect(JSON.parse(String(options.body))).toEqual({
          emails: [{ value: "test@example.test", primary: true }],
        });
      }
      return envelope({
        id: 1,
        name: "Existing Person",
        phones: [{ value: "+14155552671" }],
        owner_id: 3,
      });
    });
    await expect(
      provider().upsertPerson(credentials, {
        phoneE164: "+14155552671",
        email: "test@example.test",
        displayName: "New Name",
        ownerExternalId: "4",
      }),
    ).resolves.toEqual({ externalId: "1", externalType: "person" });
    expect(fetch.mock.calls.some(([, init]) => init.method === "PATCH")).toBe(
      true,
    );
  });

  it("maps missed calls and reconciles a replay against the activity note", async () => {
    let note: string | undefined;
    const fetch = stubFetch((request, options) => {
      if (request.pathname === "/api/v2/activities") {
        expect(request.searchParams.get("person_id")).toBe("10");
        return envelope(note ? [{ id: 27, note }] : []);
      }
      expect(request.pathname).toBe("/api/v1/callLogs");
      expect(options.method).toBe("POST");
      const body = JSON.parse(String(options.body));
      expect(body).toMatchObject({
        person_id: 10,
        duration: "12",
        outcome: "no_answer",
        to_phone_number: "+14155552671",
        start_time: "2026-12-20 15:00:00",
      });
      expect(body.note).toContain("&lt;script&gt;");
      expect(body.note).not.toContain("javascript:");
      note = body.note;
      return envelope({ id: "crm-call-abc", activity_id: 27 });
    });
    const call: CrmCallLogInput = {
      idempotencyKey: "call-key",
      ringeeCallId: "call",
      direction: "outbound",
      from: null,
      to: "+14155552671",
      startedAt: new Date("2026-12-20T15:00:00.000Z"),
      durationSeconds: 12,
      answered: false,
      notes: "<script>",
      recordingUrl: "javascript:invalid",
      linkedRecords: [{ externalId: "10", externalType: "person" }],
    };
    const drive = provider();
    const first = await drive.logCall(credentials, call);
    expect(first.dispositionApplied).toBe(true);
    await expect(drive.logCall(credentials, call)).resolves.toEqual(first);
    await expect(
      drive.logCall(credentials, { ...call, dispositionName: "Updated" }),
    ).resolves.toEqual({ ...first, dispositionApplied: false });
    expect(
      fetch.mock.calls.filter(([, init]) => init.method === "POST"),
    ).toHaveLength(1);
  });
});
