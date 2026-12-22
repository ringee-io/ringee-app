import { afterEach, describe, expect, it, vi } from "vitest";
import { requestPublic } from "../../../net/public-network";
import { crmActivityReference } from "../../activity-reference";
import type { CrmCallLogInput, CrmCredentials } from "../../types";
import { NoCrmProvider } from "./nocrm.provider";

vi.mock("../../../net/public-network", () => ({ requestPublic: vi.fn() }));
const network = vi.mocked(requestPublic);
const credentials: CrmCredentials = {
  accessToken: "test-key",
  accountId: "sales.nocrm.io",
  connectionId: "connection-1",
  providerMetadata: { accountHost: "sales.nocrm.io" },
};
const adapter = (partnerKey?: string) =>
  new NoCrmProvider(
    {
      ttlSeconds: async () => -2,
      incrementWithExpiry: async () => 1,
      set: async () => undefined,
    },
    partnerKey,
  );
const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), init);

afterEach(() => network.mockReset());

describe("NoCrmProvider", () => {
  it("verifies the key on the canonical tenant and keeps foreign hosts out of the transport", async () => {
    network.mockResolvedValueOnce(json([{ id: 1, name: "Pipeline" }]));
    await expect(
      adapter().getWorkspaceInfo({
        ...credentials,
        accountId: "",
        providerMetadata: { accountHost: "sales" },
      }),
    ).resolves.toMatchObject({ accountId: "sales.nocrm.io" });
    expect(network.mock.calls[0][0].href).toBe(
      "https://sales.nocrm.io/api/v2/pipelines",
    );
    expect(network.mock.calls[0][1].headers).toMatchObject({
      "X-API-KEY": "test-key",
    });
    await expect(
      adapter().fetchPerson(
        {
          ...credentials,
          providerMetadata: { accountHost: "sales.nocrm.io.example.test" },
        },
        "42",
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("normalizes lead fields and follows a provider rate limit", async () => {
    network.mockResolvedValueOnce(
      json([
        {
          id: 12,
          title: "Ada",
          client_folder_id: 8,
          extended_info: {
            fields: { phone: "+14155552671", email: "a@example.test" },
            fields_by_name: { Campaign: "test" },
          },
        },
      ]),
    );
    await expect(adapter().listPersons(credentials)).resolves.toMatchObject({
      data: [
        {
          contact: { externalId: "12" },
          company: { externalId: "8" },
          phones: ["+14155552671"],
          customFields: { Campaign: "test" },
        },
      ],
      nextPageToken: null,
    });
    network.mockResolvedValueOnce(
      json({}, { status: 429, headers: { "Retry-After": "3600" } }),
    );
    await expect(adapter().listCompanies(credentials)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      retryAfterMs: 3_600_000,
    });
  });

  it("reads lead details from shallow list results before matching or importing", async () => {
    network.mockImplementation(async (url, init) => {
      expect(init.method).toBe("GET");
      if (url.pathname.endsWith("/fields"))
        return json([{ name: "Phone", type: "phone", is_key: true }]);
      if (url.pathname.endsWith("/leads"))
        return json([{ id: 12, title: "Ada" }]);
      expect(url.pathname).toBe("/api/v2/leads/12");
      return json({
        id: 12,
        title: "Ada",
        extended_info: {
          fields: { phone: "+14155552671", email: "ada@example.test" },
        },
      });
    });
    const provider = adapter();
    await expect(
      provider.searchByPhone(credentials, "+14155552671"),
    ).resolves.toMatchObject([{ externalId: "12", matchedOn: "phone_exact" }]);
    expect(
      network.mock.calls
        .filter(([url]) => url.pathname.endsWith("/leads"))
        .map(([url]) => url.searchParams.get("field_value")),
    ).toEqual(["+14155552671", "14155552671", "4155552671"]);
    expect(
      network.mock.calls.filter(([url]) => url.pathname.endsWith("/leads/12")),
    ).toHaveLength(1);
    await expect(
      provider.searchByEmail(credentials, "ada@example.test"),
    ).resolves.toMatchObject([{ externalId: "12" }]);
    await expect(provider.listPersons(credentials)).resolves.toMatchObject({
      data: [{ contact: { externalId: "12" }, emails: ["ada@example.test"] }],
    });
  });

  it("checks exact phone matches across the account's keyed phone and mobile fields", async () => {
    const item = (id: number, phone: string) => ({
      id,
      extended_info: { fields: { phone } },
    });
    network.mockImplementation(async (url) => {
      if (url.pathname.endsWith("/fields"))
        return json([
          { name: "Office", type: "phone", is_key: true },
          { name: "Cell", type: "mobile", is_key: true },
        ]);
      expect(url.pathname).toBe("/api/v2/leads");
      expect(url.searchParams.get("include_unassigned")).toBe("true");
      if (url.searchParams.get("field_key") === "Office")
        return json([item(12, "415 555 2671"), item(14, "+12025552671")]);
      expect(url.searchParams.get("field_key")).toBe("Cell");
      return json([item(12, "415 555 2671"), item(13, "+14155552671")]);
    });
    await expect(
      adapter().searchByPhone(credentials, "+14155552671"),
    ).resolves.toMatchObject([
      { externalId: "12", matchedOn: "phone_exact" },
      { externalId: "13", matchedOn: "phone_exact" },
    ]);
  });

  it("returns completed lead details when the page runs out of quota", async () => {
    network
      .mockResolvedValueOnce(json([{ id: 12 }, { id: 13 }]))
      .mockResolvedValueOnce(
        json({ id: 12, extended_info: { fields: { phone: "+14155552671" } } }),
      )
      .mockResolvedValueOnce(
        json({}, { status: 429, headers: { "Retry-After": "3600" } }),
      )
      .mockResolvedValueOnce(
        json([
          { id: 13, extended_info: { fields: { phone: "+14155552672" } } },
        ]),
      );
    const provider = adapter();
    const first = await provider.listPersons(credentials, "20", 2);
    expect(first).toMatchObject({
      data: [{ contact: { externalId: "12" } }],
      nextPageToken: "21",
    });
    await expect(
      provider.listPersons(credentials, first.nextPageToken, 2),
    ).resolves.toMatchObject({
      data: [{ contact: { externalId: "13" } }],
      nextPageToken: null,
    });
    expect(network.mock.calls[3][0].searchParams.get("offset")).toBe("21");
  });

  const call: CrmCallLogInput = {
    idempotencyKey: "call-key",
    ringeeCallId: "call",
    direction: "outbound",
    from: "+14155550111",
    to: "+14155552671",
    startedAt: new Date("2026-12-20T10:00:00Z"),
    recordingUrl: "https://recordings.example.test/call.mp3",
    linkedRecords: [{ externalType: "person", externalId: "12" }],
  };

  it("creates a lead comment without a partner key and reconciles against nullable comments", async () => {
    const activity = {
      id: 18,
      content: crmActivityReference(call.idempotencyKey),
    };
    network
      .mockResolvedValueOnce(json([{ id: 17, content: null }]))
      .mockResolvedValueOnce(json({ id: 18 }))
      .mockResolvedValueOnce(json([{ id: 17, content: null }, activity]));
    const provider = adapter();
    expect(provider.capabilities.supportsCallObject).toBe(false);
    await expect(provider.logCall(credentials, call)).resolves.toMatchObject({
      activityId: "18",
    });
    await expect(provider.logCall(credentials, call)).resolves.toMatchObject({
      activityId: "18",
    });
    expect(
      network.mock.calls.map(([url, request]) => [
        request.method,
        url.pathname,
      ]),
    ).toEqual([
      ["GET", "/api/v2/leads/12/comments"],
      ["POST", "/api/v2/leads/12/comments"],
      ["GET", "/api/v2/leads/12/comments"],
    ]);
    expect(String(network.mock.calls[1][1].body)).toContain(call.recordingUrl);
  });

  it("sends the partner key only with the native call", async () => {
    network
      .mockResolvedValueOnce(json({ id: 18 }))
      .mockResolvedValueOnce(json([]));
    const provider = adapter("test-partner-key");
    expect(provider.capabilities.supportsCallObject).toBe(true);
    await expect(provider.logCall(credentials, call)).resolves.toMatchObject({
      activityId: "18",
    });
    expect(network.mock.calls[0][0].pathname).toBe("/api/v2/leads/12/call");
    expect(network.mock.calls[0][1].headers).toMatchObject({
      "X-API-KEY": "test-key",
      "X-API-PARTNER-KEY": "test-partner-key",
    });
    await provider.listMembers(credentials);
    expect(network.mock.calls[1][1].headers).not.toHaveProperty(
      "X-API-PARTNER-KEY",
    );
  });
});
