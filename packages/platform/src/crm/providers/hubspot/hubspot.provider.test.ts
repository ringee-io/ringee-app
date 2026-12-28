import { afterEach, describe, expect, it, vi } from "vitest";
import { CrmError } from "../../errors";
import type { CrmCallLogInput, CrmCredentials } from "../../types";
import { HUBSPOT_CALL_DISPOSITION } from "./hubspot.api";
import {
  classifyHubSpotHttpError,
  isHubSpotPropertyRejection,
} from "./hubspot.errors";
import {
  HubSpotProvider,
  type HubSpotProviderConfig,
} from "./hubspot.provider";

const API = "https://api.hubapi.test";

const credentials: CrmCredentials = {
  accessToken: "access-token",
  refreshToken: "refresh-token",
  accountId: "123",
  connectionId: "connection-1",
};

function provider(overrides: Partial<HubSpotProviderConfig> = {}) {
  return new HubSpotProvider({
    clientId: "client-id",
    clientSecret: "client-secret",
    apiBaseUrl: API,
    authorizeUrl: "https://app.hubspot.test/oauth/authorize",
    scopes: ["oauth", "crm.objects.contacts.read"],
    optionalScopes: ["files.write"],
    ...overrides,
  });
}

type Recorded = { method: string; url: URL; body: unknown };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Routes every fetch through `handler` and records what was sent. */
function stubFetch(handler: (request: Recorded) => Response): Recorded[] {
  const requests: Recorded[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = init?.body;
      let body: unknown = raw;
      if (typeof raw === "string") {
        try {
          body = JSON.parse(raw);
        } catch {
          body = Object.fromEntries(new URLSearchParams(raw));
        }
      }
      const request = {
        method: init?.method ?? "GET",
        url: new URL(String(input)),
        body,
      };
      requests.push(request);
      return handler(request);
    }),
  );
  return requests;
}

function unexpected(request: Recorded): never {
  throw new Error(`Unexpected request: ${request.method} ${request.url}`);
}

function callInput(overrides: Partial<CrmCallLogInput> = {}): CrmCallLogInput {
  return {
    idempotencyKey: "key-1",
    ringeeCallId: "call-1",
    direction: "outbound",
    from: "+14155550000",
    to: "+14155552671",
    startedAt: new Date("2026-09-01T10:00:00.000Z"),
    durationSeconds: 90,
    outcome: "interested",
    outcomeLabel: "Interested",
    linkedRecords: [{ externalId: "101", externalType: "person" }],
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HubSpotProvider OAuth", () => {
  it("builds the install URL with space-separated scopes", () => {
    const url = new URL(
      provider().getAuthorizationUrl({
        state: "state-1",
        redirectUri: "https://api.ringee.test/api/crm/hubspot/oauth/callback",
      }),
    );

    expect(url.origin + url.pathname).toBe(
      "https://app.hubspot.test/oauth/authorize",
    );
    expect(url.searchParams.get("client_id")).toBe("client-id");
    expect(url.searchParams.get("scope")).toBe(
      "oauth crm.objects.contacts.read",
    );
    expect(url.searchParams.get("optional_scope")).toBe("files.write");
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(url.search).toContain("scope=oauth%20crm.objects.contacts.read");
  });

  it("refuses to start OAuth without a configured client", () => {
    let failure: unknown;
    try {
      provider({ clientId: "" }).getAuthorizationUrl({
        state: "s",
        redirectUri: "https://x.test/cb",
      });
    } catch (err) {
      failure = err;
    }

    expect(failure).toBeInstanceOf(CrmError);
    expect((failure as CrmError).code).toBe("PROVIDER_UNAVAILABLE");
  });

  it("exchanges the code on the versioned endpoint with credentials in the body", async () => {
    const requests = stubFetch((request) =>
      request.url.pathname === "/oauth/2026-09/token"
        ? json({
            access_token: "new-access",
            refresh_token: "new-refresh",
            expires_in: 1800,
            hub_id: 123,
            scopes: ["oauth", "crm.objects.contacts.read"],
          })
        : unexpected(request),
    );

    const tokens = await provider().exchangeCode({
      code: "auth-code",
      redirectUri: "https://x.test/cb",
    });

    expect(tokens).toMatchObject({
      accessToken: "new-access",
      refreshToken: "new-refresh",
      scopes: ["oauth", "crm.objects.contacts.read"],
    });
    expect(tokens.expiresAt).toBeInstanceOf(Date);
    expect(requests[0].url.search).toBe("");
    expect(requests[0].body).toEqual({
      client_id: "client-id",
      client_secret: "client-secret",
      grant_type: "authorization_code",
      code: "auth-code",
      redirect_uri: "https://x.test/cb",
    });
  });

  it("treats a rejected refresh token as a revocation", async () => {
    stubFetch(() =>
      json(
        {
          error: "invalid_grant",
          error_description: "refresh token is invalid, expired or revoked",
          status: "BAD_REFRESH_TOKEN",
        },
        400,
      ),
    );
    const hubspot = provider();

    const failure = await hubspot.refreshToken("dead").catch((err) => err);

    expect(failure).toBeInstanceOf(CrmError);
    expect(failure.code).toBe("AUTH_REVOKED");
    expect(hubspot.isRefreshFailureTerminal(failure)).toBe(true);
  });

  it("identifies the portal and the optional scopes it granted", async () => {
    const requests = stubFetch((request) =>
      request.url.pathname === "/oauth/2026-09/token/introspect"
        ? json({
            active: true,
            hub_id: 123,
            hub_domain: "acme.com",
            app_id: 9,
            scopes: ["oauth", "crm.objects.contacts.read", "crm.lists.read"],
          })
        : unexpected(request),
    );

    const info = await provider().getWorkspaceInfo(credentials);

    expect(info).toEqual({
      accountId: "123",
      accountName: "acme.com",
      capabilities: { supportsLists: true, supportsRecordingUpload: false },
      metadata: { hubId: 123, hubDomain: "acme.com", appId: 9 },
    });
    expect(requests[0].body).toMatchObject({
      token: "access-token",
      token_type_hint: "access_token",
    });
  });
});

describe("classifyHubSpotHttpError", () => {
  it("never reads a missing scope as a revoked connection", () => {
    const err = classifyHubSpotHttpError(403, {
      status: "error",
      category: "MISSING_SCOPES",
      message: "This app hasn't been granted all required scopes",
    });
    expect(err.code).toBe("VALIDATION");
    expect(err.retryable).toBe(false);
  });

  it("asks for a refresh on 401", () => {
    const err = classifyHubSpotHttpError(401, {
      category: "EXPIRED_AUTHENTICATION",
    });
    expect(err.code).toBe("AUTH_EXPIRED");
    expect(err.retryable).toBe(true);
  });

  it("waits out the rate-limit window HubSpot names", () => {
    const err = classifyHubSpotHttpError(429, {
      errorType: "RATE_LIMIT",
      policyName: "TEN_SECONDLY_ROLLING",
    });
    expect(err.code).toBe("RATE_LIMITED");
    expect(err.retryAfterMs).toBe(10_000);
    expect(classifyHubSpotHttpError(429, {}, "3").retryAfterMs).toBe(3_000);
  });

  it("only reads a property as rejected when the error names it", () => {
    const rejection = classifyHubSpotHttpError(400, {
      status: "error",
      category: "VALIDATION_ERROR",
      message:
        'Property values were not valid: [{"error":"INVALID_PHONE_NUMBER","name":"mobilephone"}]',
    });
    expect(isHubSpotPropertyRejection(rejection, "mobilephone")).toBe(true);
    expect(isHubSpotPropertyRejection(rejection, "phone")).toBe(false);
  });

  it("retries a locked record after HubSpot's two-second lock", () => {
    const err = classifyHubSpotHttpError(423, {});
    expect(err.code).toBe("TRANSIENT");
    expect(err.retryAfterMs).toBe(2_000);
  });
});

describe("HubSpotProvider.searchByPhone", () => {
  it("keeps only contacts whose numbers really match", async () => {
    const requests = stubFetch((request) =>
      request.url.pathname === "/crm/objects/2026-09/contacts/search"
        ? json({
            results: [
              { id: "1", properties: { phone: "(415) 555-2671" } },
              { id: "2", properties: { phone: "+14155559999" } },
            ],
          })
        : unexpected(request),
    );

    const matches = await provider().searchByPhone(credentials, "+14155552671");

    expect(matches.map((match) => match.externalId)).toEqual(["1"]);
    expect(matches[0].matchedOn).toBe("phone_exact");
    const search = requests[0].body as {
      filterGroups: Array<{ filters: Array<{ value: string }> }>;
    };
    expect(search.filterGroups[0].filters[0].value).toBe("4155552671");
  });

  it("falls back to the typed phone properties when a filter is rejected", async () => {
    let call = 0;
    const requests = stubFetch(() =>
      call++ === 0
        ? json({ status: "error", category: "VALIDATION_ERROR" }, 400)
        : json({
            results: [{ id: "1", properties: { phone: "+14155552671" } }],
          }),
    );

    const matches = await provider().searchByPhone(credentials, "+14155552671");

    expect(matches).toHaveLength(1);
    const retry = requests[1].body as { filterGroups: unknown[] };
    expect(retry.filterGroups).toHaveLength(2);
  });
});

describe("HubSpotProvider.upsertPerson", () => {
  it("creates a contact when neither the e-mail nor the phone is known", async () => {
    const requests = stubFetch((request) => {
      const path = request.url.pathname;
      if (path === "/crm/objects/2026-09/contacts/ada%40example.com") {
        return json({ status: "error", category: "OBJECT_NOT_FOUND" }, 404);
      }
      if (path === "/crm/objects/2026-09/contacts/search") {
        return json({ results: [] });
      }
      if (
        path === "/crm/objects/2026-09/contacts" &&
        request.method === "POST"
      ) {
        return json({ id: "501", properties: {} }, 201);
      }
      return unexpected(request);
    });

    const ref = await provider().upsertPerson(credentials, {
      displayName: "Ada Lovelace",
      email: "ada@example.com",
      phoneE164: "+14155552671",
    });

    expect(ref).toEqual({ externalId: "501", externalType: "person" });
    expect(requests[0].url.searchParams.get("idProperty")).toBe("email");
    expect(requests.at(-1)?.body).toEqual({
      properties: {
        phone: "+14155552671",
        firstname: "Ada",
        lastname: "Lovelace",
        email: "ada@example.com",
      },
    });
  });

  it("only fills the gaps of the contact that owns the e-mail", async () => {
    const requests = stubFetch((request) => {
      if (request.method === "GET") {
        return json({
          id: "77",
          properties: {
            email: "ada@example.com",
            firstname: "Ada",
            lastname: null,
            phone: "+14155550000",
          },
        });
      }
      if (request.method === "PATCH") return json({ id: "77", properties: {} });
      return unexpected(request);
    });

    const ref = await provider().upsertPerson(credentials, {
      displayName: "Augusta Byron",
      email: "ada@example.com",
      phoneE164: "+14155552671",
    });

    expect(ref.externalId).toBe("77");
    const patch = requests.find((request) => request.method === "PATCH");
    expect(patch?.url.pathname).toBe("/crm/objects/2026-09/contacts/77");
    expect(patch?.body).toEqual({ properties: { lastname: "Byron" } });
  });

  it("adopts the contact that won a concurrent create and fills its gaps", async () => {
    const requests = stubFetch((request) => {
      const path = request.url.pathname;
      // Not found by e-mail yet: the winner's create is still being indexed.
      if (path === "/crm/objects/2026-09/contacts/ada%40example.com") {
        return json({}, 404);
      }
      if (path.endsWith("/search")) return json({ results: [] });
      if (
        path === "/crm/objects/2026-09/contacts" &&
        request.method === "POST"
      ) {
        return json(
          {
            status: "error",
            category: "CONFLICT",
            message: "Contact already exists. Existing ID: 9001",
          },
          409,
        );
      }
      if (path === "/crm/objects/2026-09/contacts/9001") {
        return request.method === "GET"
          ? json({
              id: "9001",
              properties: { email: "ada@example.com", firstname: "Ada" },
            })
          : json({ id: "9001", properties: {} });
      }
      return unexpected(request);
    });

    const ref = await provider().upsertPerson(credentials, {
      displayName: "Ada Lovelace",
      email: "ada@example.com",
      phoneE164: "+14155552671",
    });

    expect(ref).toEqual({ externalId: "9001", externalType: "person" });
    // The winner keeps its first name; it gains what only this sync had.
    const patch = requests.find((request) => request.method === "PATCH");
    expect(patch?.body).toEqual({
      properties: { phone: "+14155552671", lastname: "Lovelace" },
    });
  });
});

describe("HubSpotProvider contact owner", () => {
  /** A portal where nobody has the e-mail or the number yet. */
  function newContactPortal(
    onCreate: (properties: Record<string, string>) => Response,
  ) {
    const created: Array<Record<string, string>> = [];
    const requests = stubFetch((request) => {
      const path = request.url.pathname;
      if (path === "/crm/objects/2026-09/contacts/ada%40example.com") {
        return json({ status: "error", category: "OBJECT_NOT_FOUND" }, 404);
      }
      if (path.endsWith("/search")) return json({ results: [] });
      if (
        path === "/crm/objects/2026-09/contacts" &&
        request.method === "POST"
      ) {
        const { properties } = request.body as {
          properties: Record<string, string>;
        };
        created.push(properties);
        return onCreate(properties);
      }
      if (path === "/crm/objects/2026-09/calls" && request.method === "POST") {
        return json({ id: "call-20", properties: {} }, 201);
      }
      return unexpected(request);
    });
    return { requests, created };
  }

  const ada = {
    displayName: "Ada Lovelace",
    email: "ada@example.com",
    phoneE164: "+14155552671",
    company: "Analytical Engines",
    jobTitle: "Head of Research",
    linkedinUrl: "https://www.linkedin.com/in/ada",
    city: "London",
    country: "United Kingdom",
  };

  it("creates a new contact with every detail, owned by the member's HubSpot user", async () => {
    const { created } = newContactPortal(() =>
      json({ id: "501", properties: {} }, 201),
    );

    const ref = await provider().upsertPerson(credentials, {
      ...ada,
      ownerExternalId: "owner-7",
    });

    expect(ref).toEqual({ externalId: "501", externalType: "person" });
    expect(created).toEqual([
      {
        phone: "+14155552671",
        firstname: "Ada",
        lastname: "Lovelace",
        email: "ada@example.com",
        company: "Analytical Engines",
        jobtitle: "Head of Research",
        hs_linkedin_url: "https://www.linkedin.com/in/ada",
        city: "London",
        country: "United Kingdom",
        hubspot_owner_id: "owner-7",
      },
    ]);
  });

  it("leaves the owner of a contact that already exists alone", async () => {
    const requests = stubFetch((request) => {
      if (request.method === "GET") {
        return json({
          id: "77",
          properties: {
            email: "ada@example.com",
            firstname: "Ada",
            lastname: "Lovelace",
            phone: "+14155552671",
            hubspot_owner_id: "owner-1",
            jobtitle: null,
          },
        });
      }
      if (request.method === "PATCH") return json({ id: "77", properties: {} });
      return unexpected(request);
    });

    await provider().upsertPerson(credentials, {
      ...ada,
      ownerExternalId: "owner-7",
    });

    const patch = requests.find((request) => request.method === "PATCH");
    expect(patch?.body).toEqual({
      properties: {
        company: "Analytical Engines",
        jobtitle: "Head of Research",
        hs_linkedin_url: "https://www.linkedin.com/in/ada",
        city: "London",
        country: "United Kingdom",
      },
    });
  });

  it("creates the contact without a property the portal does not define", async () => {
    const { created } = newContactPortal((properties) =>
      "hs_linkedin_url" in properties
        ? json(
            {
              status: "error",
              category: "VALIDATION_ERROR",
              message:
                'Property values were not valid: [{"isValid":false,"message":"Property \\"hs_linkedin_url\\" does not exist","error":"PROPERTY_DOESNT_EXIST","name":"hs_linkedin_url"}]',
            },
            400,
          )
        : json({ id: "502", properties: {} }, 201),
    );

    const ref = await provider().upsertPerson(credentials, {
      ...ada,
      ownerExternalId: "owner-7",
    });

    expect(ref.externalId).toBe("502");
    expect(created).toHaveLength(2);
    expect(created[1]).not.toHaveProperty("hs_linkedin_url");
    // Nothing else is given up for it.
    expect(created[1]).toMatchObject({
      email: "ada@example.com",
      company: "Analytical Engines",
      hubspot_owner_id: "owner-7",
    });
  });

  it("creates the contact without an owner who left the portal", async () => {
    const { created } = newContactPortal((properties) =>
      properties.hubspot_owner_id
        ? json(
            {
              status: "error",
              category: "VALIDATION_ERROR",
              message:
                'Property values were not valid: [{"isValid":false,"message":"owner-7 is not a valid owner id","error":"INVALID_OWNER_ID","name":"hubspot_owner_id"}]',
            },
            400,
          )
        : json({ id: "503", properties: {} }, 201),
    );

    const ref = await provider().upsertPerson(credentials, {
      ...ada,
      ownerExternalId: "owner-7",
    });

    expect(ref.externalId).toBe("503");
    expect(created[1]).not.toHaveProperty("hubspot_owner_id");
    expect(created[1].email).toBe("ada@example.com");
  });

  it("never gives up the number a contact is created for", async () => {
    const { created } = newContactPortal(() =>
      json(
        {
          status: "error",
          category: "VALIDATION_ERROR",
          message: "Property values were not valid: phone",
        },
        400,
      ),
    );

    await expect(
      provider().upsertPerson(credentials, { phoneE164: "+14155552671" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(created).toHaveLength(1);
  });

  it("creates the person a first call is for and logs the call as the member's", async () => {
    const { requests, created } = newContactPortal(() =>
      json({ id: "504", properties: {} }, 201),
    );

    const result = await provider().logCall(
      credentials,
      callInput({
        linkedRecords: [],
        needsPersonCreation: ada,
        ownerExternalId: "owner-7",
        notes: "Wants pricing",
        recordingUrl: "https://cdn.example.com/rec/public-1.mp3",
        transcript: "Agent: Hello",
      }),
    );

    expect(result).toEqual({
      record: { externalId: "504", externalType: "person" },
      activityId: "call-20",
      dispositionApplied: true,
    });
    expect(created[0]).toMatchObject({
      company: "Analytical Engines",
      hubspot_owner_id: "owner-7",
    });
    const call = requests.find(
      (request) =>
        request.method === "POST" &&
        request.url.pathname === "/crm/objects/2026-09/calls",
    )?.body as {
      properties: Record<string, string>;
      associations: Array<{ to: { id: string } }>;
    };
    expect(call.associations[0].to.id).toBe("504");
    expect(call.properties).toMatchObject({
      hubspot_owner_id: "owner-7",
      hs_call_recording_url: "https://cdn.example.com/rec/public-1.mp3",
    });
    expect(call.properties.hs_call_body).toContain("Wants pricing");
    expect(call.properties.hs_call_body).toContain("Agent: Hello");
  });

  it("logs the call without an owner HubSpot rejects", async () => {
    const creates: Array<Record<string, string>> = [];
    stubFetch((request) => {
      if (request.url.pathname.endsWith("/search")) {
        return json({ results: [] });
      }
      const body = request.body as { properties: Record<string, string> };
      creates.push(body.properties);
      return body.properties.hubspot_owner_id
        ? json(
            {
              status: "error",
              category: "VALIDATION_ERROR",
              message:
                'Property values were not valid: [{"error":"INVALID_OWNER_ID","name":"hubspot_owner_id"}]',
            },
            400,
          )
        : json({ id: "call-21", properties: {} }, 201);
    });

    const result = await provider().logCall(
      credentials,
      callInput({ ownerExternalId: "owner-gone" }),
    );

    expect(result.activityId).toBe("call-21");
    expect(creates).toHaveLength(2);
    expect(creates[1]).not.toHaveProperty("hubspot_owner_id");
    // The outcome is not dropped along with it.
    expect(creates[1].hs_call_disposition).toBe(
      HUBSPOT_CALL_DISPOSITION.connected,
    );
  });
});

describe("HubSpotProvider.logCall", () => {
  it("logs a native call associated with the contact", async () => {
    const requests = stubFetch((request) => {
      if (request.url.pathname === "/crm/objects/2026-09/calls/search") {
        return json({ results: [] });
      }
      if (request.url.pathname === "/crm/objects/2026-09/calls") {
        return json({ id: "call-9", properties: {} }, 201);
      }
      return unexpected(request);
    });

    const result = await provider().logCall(credentials, callInput());

    expect(result).toEqual({
      record: { externalId: "101", externalType: "person" },
      activityId: "call-9",
      dispositionApplied: true,
    });
    const dedupe = requests[0].body as {
      filterGroups: Array<{ filters: Array<Record<string, string>> }>;
    };
    expect(dedupe.filterGroups[0].filters).toEqual([
      { propertyName: "associations.contact", operator: "EQ", value: "101" },
      {
        propertyName: "hs_timestamp",
        operator: "EQ",
        value: String(new Date("2026-09-01T10:00:00.000Z").getTime()),
      },
      { propertyName: "hs_call_direction", operator: "EQ", value: "OUTBOUND" },
    ]);
    const create = requests[1].body as {
      properties: Record<string, string>;
      associations: unknown;
    };
    expect(create.properties.hs_call_disposition).toBe(
      HUBSPOT_CALL_DISPOSITION.connected,
    );
    expect(create.associations).toEqual([
      {
        to: { id: "101" },
        types: [
          { associationCategory: "HUBSPOT_DEFINED", associationTypeId: 194 },
        ],
      },
    ]);
  });

  it("does not log a call twice when a retry finds it already there", async () => {
    const requests = stubFetch((request) =>
      request.url.pathname === "/crm/objects/2026-09/calls/search"
        ? json({ results: [{ id: "call-1", properties: {} }] })
        : unexpected(request),
    );

    const result = await provider().logCall(credentials, callInput());

    expect(result.activityId).toBe("call-1");
    expect(result.dispositionApplied).toBe(false);
    expect(requests).toHaveLength(1);
  });

  it("logs the call without an outcome the portal deleted", async () => {
    const creates: Array<Record<string, string>> = [];
    stubFetch((request) => {
      if (request.url.pathname.endsWith("/search"))
        return json({ results: [] });
      const body = request.body as { properties: Record<string, string> };
      creates.push(body.properties);
      return creates.length === 1
        ? json(
            {
              status: "error",
              category: "VALIDATION_ERROR",
              message: "Property values were not valid: hs_call_disposition",
            },
            400,
          )
        : json({ id: "call-10", properties: {} }, 201);
    });

    const result = await provider().logCall(credentials, callInput());

    expect(result.activityId).toBe("call-10");
    expect(creates[0]).toHaveProperty("hs_call_disposition");
    expect(creates[1]).not.toHaveProperty("hs_call_disposition");
  });

  it("logs against a company with the company association type", async () => {
    const requests = stubFetch((request) =>
      request.url.pathname.endsWith("/search")
        ? json({ results: [] })
        : json({ id: "call-11", properties: {} }, 201),
    );

    await provider().logCall(
      credentials,
      callInput({
        linkedRecords: [{ externalId: "900", externalType: "company" }],
      }),
    );

    const create = requests[1].body as {
      associations: Array<{ types: Array<{ associationTypeId: number }> }>;
    };
    expect(create.associations[0].types[0].associationTypeId).toBe(182);
  });
});

describe("HubSpotProvider.addNote", () => {
  it("renders the markdown body as HTML on a note", async () => {
    const requests = stubFetch(() =>
      json({ id: "note-1", properties: {} }, 201),
    );

    const ref = await provider().addNote(credentials, {
      recordId: "101",
      recordType: "person",
      title: "Call Transcript",
      body: "[View transcript](https://ringee.test/t/1)",
    });

    expect(ref).toEqual({ externalId: "note-1", externalType: "person" });
    const create = requests[0].body as {
      properties: Record<string, string>;
      associations: Array<{ types: Array<{ associationTypeId: number }> }>;
    };
    expect(requests[0].url.pathname).toBe("/crm/objects/2026-09/notes");
    expect(create.properties.hs_note_body).toContain(
      "<p><strong>Call Transcript</strong></p>",
    );
    expect(create.properties.hs_note_body).toContain(
      'href="https://ringee.test/t/1"',
    );
    expect(create.associations[0].types[0].associationTypeId).toBe(202);
  });
});

describe("HubSpotProvider.uploadRecording", () => {
  it("uploads a private file once and attaches it to a note", async () => {
    const requests = stubFetch((request) => {
      if (request.url.pathname === "/files/2026-09/files") {
        return json({ id: "file-1", name: "rec" }, 201);
      }
      if (request.url.pathname === "/crm/objects/2026-09/notes/search") {
        return json({ results: [] });
      }
      if (request.url.pathname === "/crm/objects/2026-09/notes") {
        return json({ id: "note-2", properties: {} }, 201);
      }
      return unexpected(request);
    });

    const result = await provider().uploadRecording(credentials, {
      idempotencyKey: "rec-key",
      recordingId: "rec-1",
      callId: "call-1",
      fileName: "ana-interested-rec-1.mp3",
      fileBuffer: Buffer.from("mp3"),
      fileMimeType: "audio/mpeg",
      fileSizeBytes: 3,
      linkedRecords: [{ externalId: "101", externalType: "person" }],
    });

    expect(result).toEqual({
      ref: { externalId: "note-2", externalType: "person" },
      externalFileId: "file-1",
      syncMode: "hubspot_note_attachment",
    });
    const upload = requests[0].body as FormData;
    expect(upload.get("folderPath")).toBe("/ringee/recordings");
    expect(JSON.parse(String(upload.get("options")))).toMatchObject({
      access: "PRIVATE",
      duplicateValidationStrategy: "RETURN_EXISTING",
      duplicateValidationScope: "EXACT_FOLDER",
    });
    const note = requests[2].body as { properties: Record<string, string> };
    expect(note.properties.hs_attachment_ids).toBe("file-1");
  });
});

describe("HubSpotProvider bulk sync", () => {
  it("pages contacts with HubSpot's cursor", async () => {
    const requests = stubFetch(() =>
      json({
        results: [{ id: "1", properties: { phone: "+14155552671" } }],
        paging: { next: { after: "cursor-2" } },
      }),
    );

    const page = await provider().listPersons(credentials, "cursor-1", 50);

    expect(page.nextPageToken).toBe("cursor-2");
    expect(page.data[0].phones).toEqual(["+14155552671"]);
    expect(requests[0].url.pathname).toBe("/crm/objects/2026-09/contacts");
    expect(requests[0].url.searchParams.get("after")).toBe("cursor-1");
    expect(requests[0].url.searchParams.get("properties")).toContain(
      "hs_calculated_phone_number",
    );
  });

  it("lists contact segments only", async () => {
    stubFetch(() =>
      json({
        lists: [
          {
            listId: 1,
            name: "Prospects",
            objectTypeId: "0-1",
            additionalProperties: { hs_list_size: "42" },
          },
          { listId: 2, name: "Target accounts", objectTypeId: "0-2" },
        ],
        hasMore: false,
      }),
    );

    await expect(provider().listLists(credentials)).resolves.toEqual([
      { externalId: "1", name: "Prospects", memberCount: 42 },
    ]);
  });
});
