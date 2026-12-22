import { afterEach, describe, expect, it, vi } from "vitest";
import { requestPublic } from "../../../net/public-network";
import { crmActivityReference } from "../../activity-reference";
import type { CrmCredentials } from "../../types";
import { ActiveCampaignProvider } from "./activecampaign.provider";

vi.mock("../../../net/public-network", () => ({ requestPublic: vi.fn() }));
const network = vi.mocked(requestPublic);
const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), init);
const adapter = () =>
  new ActiveCampaignProvider({
    ttlSeconds: async () => -2,
    incrementWithExpiry: async () => 1,
    set: async () => undefined,
    getOrSet: async (_key, factory) => factory(),
  });
const creds: CrmCredentials = {
  accessToken: "test-key",
  connectionId: "local-1",
  accountId: "test.api-us1.com",
  providerMetadata: {
    accountHost: "https://test.api-us1.com",
    userId: "1",
    timeZone: "America/Chicago",
  },
};

afterEach(() => network.mockReset());

describe("ActiveCampaignProvider", () => {
  it("validates the API key and gates unavailable plan capabilities", async () => {
    network
      .mockResolvedValueOnce(
        json({ user: { id: "1", localZoneid: "America/Chicago" } }),
      )
      .mockResolvedValueOnce(json({ contacts: [] }))
      .mockResolvedValueOnce(json({}, { status: 403 }))
      .mockResolvedValueOnce(
        json({ dealTasktypes: [{ id: "8", title: "Follow-up", status: "0" }] }),
      );
    const provider = adapter();
    await expect(provider.getWorkspaceInfo(creds)).resolves.toMatchObject({
      accountId: "test.api-us1.com",
      capabilities: { supportsCompanies: false, supportsTasks: true },
    });
    expect(network.mock.calls[0][0].href).toBe(
      "https://test.api-us1.com/api/3/users/me",
    );
    expect(network.mock.calls[0][1].headers).toMatchObject({
      "Api-Token": "test-key",
    });
    await expect(
      provider.getWorkspaceInfo({
        ...creds,
        providerMetadata: {
          accountHost: "https://test.api-us1.com.other.test",
        },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(network).toHaveBeenCalledTimes(4);
  });

  it("records a completed Call task when the account exposes that activity type", async () => {
    const key = "test-call";
    network
      .mockResolvedValueOnce(json({ dealTasks: [] }))
      .mockResolvedValueOnce(json({ dealTask: { id: "9" } }, { status: 201 }))
      .mockResolvedValueOnce(
        json({
          dealTasks: [
            {
              id: "9",
              relid: "4",
              reltype: "Subscriber",
              note: crmActivityReference(key),
            },
          ],
        }),
      );
    const connected = {
      ...creds,
      providerMetadata: { ...creds.providerMetadata, callTaskType: "2" },
    };
    const input = {
      idempotencyKey: key,
      ringeeCallId: "call",
      direction: "outbound" as const,
      from: "+14155552671",
      to: "+12125550101",
      startedAt: new Date("2026-12-21T16:30:00Z"),
      linkedRecords: [{ externalId: "4", externalType: "person" as const }],
    };
    const provider = adapter();
    await expect(provider.logCall(connected, input)).resolves.toMatchObject({
      activityId: "9",
    });
    await expect(provider.logCall(connected, input)).resolves.toMatchObject({
      activityId: "9",
    });
    expect(JSON.parse(String(network.mock.calls[1][1].body))).toMatchObject({
      dealTask: {
        relid: "4",
        dealTasktype: "2",
        status: 1,
        ownerType: "contact",
      },
    });
    expect(network.mock.calls.map((call) => call[1].method)).toEqual([
      "GET",
      "POST",
      "GET",
    ]);
  });

  it("does not bind partial phone matches and honors rate-limit replies", async () => {
    network
      .mockResolvedValueOnce(
        json({
          contacts: [
            { id: "2", phone: "+14155552671" },
            { id: "3", phone: "+12025552671" },
          ],
        }),
      )
      .mockResolvedValueOnce(
        json({}, { status: 429, headers: { "Retry-After": "5" } }),
      );
    const provider = adapter();
    await expect(
      provider.searchByPhone(creds, "+14155552671"),
    ).resolves.toMatchObject([{ externalId: "2", matchedOn: "phone_exact" }]);
    await expect(provider.listCompanies(creds)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      retryAfterMs: 5000,
    });
  });

  it("reuses a contact whose stored phone has separators", async () => {
    const contact = { id: "9", phone: "+33 6 12 34 56 78" };
    network
      .mockResolvedValueOnce(json({ contacts: [contact] }))
      .mockResolvedValueOnce(json({ contact }));
    await expect(
      adapter().upsertPerson(creds, { phoneE164: "+33612345678" }),
    ).resolves.toEqual({ externalType: "person", externalId: "9" });
    expect(network.mock.calls[0][0].searchParams.has("search")).toBe(false);
    expect(network.mock.calls.map(([, request]) => request.method)).toEqual([
      "GET",
      "GET",
    ]);
  });

  it("imports a contact's custom field values under their field names", async () => {
    network
      .mockResolvedValueOnce(
        json({ contacts: [{ id: "9" }], meta: { total: "3" } }),
      )
      .mockResolvedValueOnce(
        json({
          fieldValues: [
            { field: "1", contact: "9", value: "Campaign 1" },
            { field: "2", contact: "8", value: "Unrelated contact" },
          ],
        }),
      )
      .mockResolvedValueOnce(
        json({
          fields: [
            { id: "1", title: "Campaign" },
            { id: "2", title: "Other" },
          ],
        }),
      );
    await expect(adapter().listPersons(creds, "0", 1)).resolves.toMatchObject({
      data: [
        {
          contact: { externalId: "9" },
          customFields: { Campaign: "Campaign 1" },
        },
      ],
      nextPageToken: "1",
    });
    expect(network.mock.calls[1][0].pathname).toBe(
      "/api/3/contacts/9/fieldValues",
    );
    expect(network.mock.calls[2][0].pathname).toBe("/api/3/fields");
    expect(network.mock.calls[2][0].searchParams.get("all")).toBe("1");
  });

  it("keeps colliding field values by ID and resolves names beyond the record-match limit", async () => {
    const fields = Array.from({ length: 1001 }, (_, i) => ({
      id: String(i + 1),
      title: i < 2 ? "Campaign" : `Field ${i + 1}`,
    }));
    network
      .mockResolvedValueOnce(
        json({
          contact: { id: "9" },
          fieldValues: [
            { field: "1", contact: "9", value: "first" },
            { field: "2", contact: "9", value: "second" },
            { field: "1001", contact: "9", value: "last" },
          ],
        }),
      )
      .mockResolvedValueOnce(json({ fields }));
    const result = await adapter().fetchPerson(creds, "9");
    expect(result.customFields).toEqual({
      "1": "first",
      "2": "second",
      "Field 1001": "last",
    });
    expect(network.mock.calls[1][0].searchParams.get("all")).toBe("1");
  });

  it("reconciles a native contact task and uses the time zone and type returned by the provider", async () => {
    network
      .mockResolvedValueOnce(json({ dealTasks: [] }))
      .mockResolvedValueOnce(
        json({ dealTasktypes: [{ id: "8", title: "Follow-up" }] }),
      )
      .mockResolvedValueOnce(json({ dealTask: { id: "9" } }, { status: 201 }))
      .mockResolvedValueOnce(
        json({
          dealTasks: [
            {
              id: "9",
              relid: "4",
              reltype: "Subscriber",
              note: crmActivityReference("test-task"),
            },
          ],
        }),
      );
    const provider = adapter();
    const input = {
      title: "Follow up",
      dueAt: new Date("2026-12-21T16:30:00Z"),
      idempotencyKey: "test-task",
      linkedRecords: [{ externalId: "4", externalType: "person" as const }],
    };
    await expect(provider.createTask(creds, input)).resolves.toMatchObject({
      externalId: "9",
    });
    await expect(provider.createTask(creds, input)).resolves.toMatchObject({
      externalId: "9",
    });
    expect(JSON.parse(String(network.mock.calls[2][1].body))).toMatchObject({
      dealTask: {
        relid: "4",
        ownerType: "contact",
        dealTasktype: "8",
        duedate: "2026-12-21T10:30:00.000-06:00",
      },
    });
    expect(network.mock.calls.map((call) => call[1].method)).toEqual([
      "GET",
      "GET",
      "POST",
      "GET",
    ]);
  });
});
