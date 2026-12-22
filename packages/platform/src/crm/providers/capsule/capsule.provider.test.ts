import { afterEach, describe, expect, it, vi } from "vitest";
import { crmActivityReference } from "../../activity-reference";
import type { CrmCredentials } from "../../types";
import { CapsuleProvider } from "./capsule.provider";

const creds: CrmCredentials = {
  accessToken: "test-token",
  accountId: "sales",
  connectionId: "local-1",
  providerMetadata: { subdomain: "sales" },
};
const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), init);
const adapter = () =>
  new CapsuleProvider(
    { clientId: "test-app", clientSecret: "test-secret" },
    {
      ttlSeconds: async () => -2,
      incrementWithExpiry: async () => 1,
      set: async () => undefined,
      getOrSet: async (_key, factory) => factory(),
    },
  );

afterEach(() => vi.unstubAllGlobals());

describe("CapsuleProvider", () => {
  it("uses Capsule OAuth and rejects a refresh for another workspace", async () => {
    const provider = adapter();
    const auth = new URL(
      provider.getAuthorizationUrl({
        state: "session",
        redirectUri: "https://ringee.test/callback",
      }),
    );
    expect(auth.pathname).toBe("/oauth/authorise");
    expect(auth.searchParams.get("scope")).toBe("read write");
    const fetch = vi.fn().mockResolvedValueOnce(
      json({
        access_token: "new",
        refresh_token: "rotation",
        expires_in: 3600,
        subdomain: "other",
      }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(provider.refreshToken("old", creds)).rejects.toMatchObject({
      code: "AUTH_REVOKED",
    });
    expect(fetch.mock.calls[0][0]).toBe(
      "https://api.capsulecrm.com/oauth/token",
    );
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      grant_type: "refresh_token",
      refresh_token: "old",
    });
  });

  it("maps heterogeneous party pages and keeps the next token when a page has no contacts", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        json({ parties: [{ type: "organisation", id: 3, name: "Example" }] }),
      )
      .mockResolvedValueOnce(
        json({
          parties: [
            {
              type: "person",
              id: 4,
              firstName: "Ada",
              organisation: { id: 3 },
              phoneNumbers: [{ number: "+14155552671" }],
            },
          ],
        }),
      );
    vi.stubGlobal("fetch", fetch);
    const provider = adapter();
    await expect(provider.listPersons(creds, null, 1)).resolves.toEqual({
      data: [],
      nextPageToken: "2",
    });
    await expect(provider.listPersons(creds, "2", 1)).resolves.toMatchObject({
      data: [
        {
          contact: { externalId: "4" },
          company: { externalId: "3" },
          phones: ["+14155552671"],
        },
      ],
    });
  });

  it("uploads a recording as bytes and reuses the linked attachment on retry", async () => {
    const marker = crmActivityReference("recording-id");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ entries: [] }))
      .mockResolvedValueOnce(json({ upload: { token: "staged-upload" } }))
      .mockResolvedValueOnce(
        json({ entry: { id: 8, attachments: [{ id: 9 }] } }, { status: 201 }),
      )
      .mockResolvedValueOnce(
        json({
          entries: [{ id: 8, content: marker, attachments: [{ id: 9 }] }],
        }),
      );
    vi.stubGlobal("fetch", fetch);
    const input = {
      recordingId: "r",
      callId: "c",
      fileName: "test.mp3",
      fileBuffer: Buffer.from([1, 2, 3]),
      fileMimeType: "audio/mpeg",
      fileSizeBytes: 3,
      linkedRecords: [{ externalId: "7", externalType: "person" as const }],
      idempotencyKey: "recording-id",
    };
    const provider = adapter();
    await expect(provider.uploadRecording(creds, input)).resolves.toMatchObject(
      { externalFileId: "9" },
    );
    await expect(provider.uploadRecording(creds, input)).resolves.toMatchObject(
      { externalFileId: "9" },
    );
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(fetch.mock.calls[1][1].body).toEqual(new Uint8Array([1, 2, 3]));
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({
      entry: { party: { id: 7 }, attachments: [{ token: "staged-upload" }] },
    });
  });

  it("finds a recording entry on the second page of 50 entries", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          entries: Array.from({ length: 50 }, (_, i) => ({
            id: i + 1,
            content: "Other note",
          })),
        }),
      )
      .mockResolvedValueOnce(
        json({
          entries: [
            {
              id: 51,
              content: crmActivityReference("recording-id"),
              attachments: [{ id: 52 }],
            },
          ],
        }),
      );
    vi.stubGlobal("fetch", fetch);
    await expect(
      adapter().uploadRecording(creds, {
        recordingId: "r",
        callId: "c",
        fileName: "test.mp3",
        fileBuffer: Buffer.from([1, 2, 3]),
        fileMimeType: "audio/mpeg",
        fileSizeBytes: 3,
        linkedRecords: [{ externalId: "7", externalType: "person" }],
        idempotencyKey: "recording-id",
      }),
    ).resolves.toMatchObject({ externalFileId: "52" });
    expect(
      fetch.mock.calls.map(([url, init]) => [
        init.method,
        new URL(url).searchParams.get("page"),
        new URL(url).searchParams.get("perPage"),
      ]),
    ).toEqual([
      ["GET", "1", "50"],
      ["GET", "2", "50"],
    ]);
  });
});
