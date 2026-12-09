/// <reference types="node" />

import "reflect-metadata";

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { CallShareDetail, CallShareLink } from "@ringee/database";
import { CallShareService } from "./call-share.service";
import { hashShareToken, isShareTokenShape } from "./call-share-token";
import {
  DEFAULT_SHARE_SETTINGS,
  buildSharedCallView,
  sharedPhone,
  sharedTranscript,
  speakerRole,
} from "./call-share-view";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const CALL = "33333333-3333-4333-8333-333333333333";
const TOKEN = "A".repeat(43);
const AT = new Date("2026-11-03T20:02:00.000Z");

function call(overrides: Partial<CallShareDetail> = {}): CallShareDetail {
  return {
    id: CALL,
    userId: USER,
    organizationId: ORG,
    direction: "outbound",
    fromNumber: "+14155550142",
    toNumber: "+16175550133",
    durationSeconds: 298,
    startedAt: AT,
    answeredAt: AT,
    createdAt: AT,
    outcome: "meeting_booked",
    dispositionName: null,
    outcomeNote: "Wants pricing for 25 seats.",
    contact: {
      name: "David Park",
      fullName: null,
      firstName: null,
      lastName: null,
      company: "Meridian Shipping",
    },
    user: { firstName: "Alex", lastName: "Rivera", blockedAt: null },
    organization: { name: "Northwind Sales" },
    aiVoiceAgentCall: null,
    meetings: [
      {
        title: "Pricing walkthrough",
        scheduledAt: new Date("2026-11-06T21:00:00.000Z"),
        status: "scheduled",
      },
    ],
    callbacks: [],
    recordings: [{ status: "completed", url: "enc", durationSec: 298 }],
    publicRecordings: [
      { url: "https://storage.example/organizations/x/public-1.mp3" },
    ],
    callTranscriptions: [
      {
        source: "recording",
        status: "completed",
        provider: "deepgram",
        language: "en",
        startedAt: AT,
        segments: [
          { text: "Hello?", speaker: 0, track: "channel_0", startMs: 900 },
          {
            text: "Hi David, it's Alex.",
            speaker: 1,
            track: "channel_0",
            startMs: 2100,
          },
        ],
      },
    ],
    ...overrides,
  } as unknown as CallShareDetail;
}

function link(overrides: Partial<CallShareLink> = {}): CallShareLink {
  return {
    id: "link-1",
    callId: CALL,
    userId: USER,
    organizationId: ORG,
    tokenHash: hashShareToken(TOKEN),
    tokenEncrypted: "enc:token",
    ...DEFAULT_SHARE_SETTINGS,
    expiresAt: null,
    viewCount: 3,
    lastViewedAt: null,
    reportCount: 0,
    lastReportedAt: null,
    createdByUserId: USER,
    revokedAt: null,
    revokedByUserId: null,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  } as CallShareLink;
}

const crypto = {
  encrypt: (data: { token: string }) => `enc:${data.token}`,
  decrypt: (value: string) => ({
    token: value === "enc:token" ? TOKEN : value.slice(4),
  }),
};

function service(parts: {
  calls?: Record<string, unknown>;
  links?: Record<string, unknown>;
  redis?: Record<string, unknown>;
}) {
  return new CallShareService(
    (parts.calls ?? {}) as never,
    (parts.links ?? {}) as never,
    crypto as never,
    (parts.redis ?? {
      isReady: () => true,
      setIfAbsent: async () => true,
      del: async () => undefined,
    }) as never,
    { send: async () => ({ accepted: true, providerEmailId: null }) } as never,
  );
}

describe("speakerRole", () => {
  const outbound = { inbound: false, providerTranscript: false };
  const inbound = { inbound: true, providerTranscript: false };
  const provider = { inbound: true, providerTranscript: true };

  it("reads a live stream's inbound track as the leg's own party", () => {
    assert.equal(
      speakerRole({ track: "inbound", speaker: 1 }, outbound),
      "agent",
    );
    assert.equal(
      speakerRole({ track: "outbound", speaker: 0 }, outbound),
      "contact",
    );
    assert.equal(
      speakerRole({ track: "inbound", speaker: 1 }, inbound),
      "contact",
    );
    assert.equal(
      speakerRole({ track: "outbound", speaker: 0 }, inbound),
      "agent",
    );
  });

  it("reads a voice provider's transcript by construction, whatever the direction", () => {
    assert.equal(
      speakerRole({ track: "outbound", speaker: 0 }, provider),
      "agent",
    );
    assert.equal(
      speakerRole({ track: "inbound", speaker: 1 }, provider),
      "contact",
    );
  });

  it("reads diarization by who spoke first", () => {
    assert.equal(
      speakerRole({ track: "channel_0", speaker: 0 }, outbound),
      "contact",
    );
    assert.equal(
      speakerRole({ track: "channel_0", speaker: 1 }, outbound),
      "agent",
    );
    assert.equal(speakerRole({ track: null, speaker: 0 }, inbound), "agent");
    assert.equal(
      speakerRole({ track: null, speaker: null }, inbound),
      "unknown",
    );
  });
});

describe("buildSharedCallView", () => {
  it("shows the defaults: names, outcome with its meeting, recording and transcript — no notes, no numbers", () => {
    const view = buildSharedCallView(call(), DEFAULT_SHARE_SETTINGS);
    assert.deepEqual(view.agent, { name: "Alex Rivera", ai: false });
    assert.deepEqual(view.contact, {
      name: "David Park",
      company: "Meridian Shipping",
    });
    assert.equal(view.workspaceName, "Northwind Sales");
    assert.equal(view.outcome?.code, "meeting_booked");
    assert.equal(view.outcome?.nextStep?.kind, "meeting");
    assert.equal(view.outcome?.nextStep?.title, "Pricing walkthrough");
    assert.equal(view.notes, null);
    assert.equal(view.phones, null);
    assert.deepEqual(view.recording, {
      durationSeconds: 298,
      downloadable: false,
    });
    assert.equal(view.transcript?.timed, true);
    assert.deepEqual(
      view.transcript?.lines.map((l) => [l.at, l.speaker]),
      [
        [0.9, "contact"],
        [2.1, "agent"],
      ],
    );
  });

  it("never carries an id, a cost or the storage URL", () => {
    const text = JSON.stringify(
      buildSharedCallView(call(), {
        ...DEFAULT_SHARE_SETTINGS,
        showNotes: true,
        showPhones: true,
        allowDownload: true,
      }),
    );
    for (const secret of [CALL, USER, ORG, "storage.example", "totalCost"]) {
      assert.equal(text.includes(secret), false, secret);
    }
  });

  it("drops what a link turns off", () => {
    const view = buildSharedCallView(call(), {
      ...DEFAULT_SHARE_SETTINGS,
      showContact: false,
      showAgent: false,
      showOutcome: false,
      showRecording: false,
      showTranscript: false,
    });
    assert.equal(view.contact, null);
    assert.equal(view.agent, null);
    assert.equal(view.outcome, null);
    assert.equal(view.recording, null);
    assert.equal(view.transcript, null);
  });

  it("shares only international numbers — a SIP address is routing", () => {
    const view = buildSharedCallView(
      call({ fromNumber: "sip:desk-7@acme.sip.telnyx.com" } as never),
      { ...DEFAULT_SHARE_SETTINGS, showPhones: true },
    );
    assert.deepEqual(view.phones, { from: null, to: "+16175550133" });
    assert.equal(sharedPhone("gencred123@sip.telnyx.com"), null);
  });

  it("names an AI voice agent call by its agent", () => {
    const view = buildSharedCallView(
      call({ aiVoiceAgentCall: { agent: { name: "Sofia" } } } as never),
      DEFAULT_SHARE_SETTINGS,
    );
    assert.deepEqual(view.agent, { name: "Sofia", ai: true });
  });

  it("falls back to the callback when the call booked no live meeting", () => {
    const view = buildSharedCallView(
      call({
        meetings: [{ title: "Old", scheduledAt: AT, status: "cancelled" }],
        callbacks: [{ scheduledAt: AT, status: "scheduled" }],
      } as never),
      DEFAULT_SHARE_SETTINGS,
    );
    assert.deepEqual(view.outcome?.nextStep, {
      kind: "callback",
      title: null,
      at: AT,
    });
  });
});

describe("sharedTranscript", () => {
  it("prefers a finished post-call transcript and ignores unfinished ones", () => {
    const transcript = sharedTranscript(
      call({
        callTranscriptions: [
          {
            source: "recording",
            status: "processing",
            provider: "deepgram",
            language: null,
            startedAt: AT,
            segments: [],
          },
          {
            source: "realtime",
            status: "completed",
            provider: "deepgram",
            language: "en",
            // Started 4 s after the answer: moved onto the recording's clock.
            startedAt: new Date(AT.getTime() + 4_000),
            segments: [
              {
                text: "Hi David",
                speaker: 1,
                track: "inbound",
                startMs: 1_000,
              },
              { text: "Hello", speaker: 0, track: "outbound", startMs: 2_500 },
            ],
          },
        ],
      } as never),
    );
    assert.deepEqual(transcript?.lines, [
      { at: 5, speaker: "agent", text: "Hi David" },
      { at: 6.5, speaker: "contact", text: "Hello" },
    ]);
  });

  it("keeps a voice provider's transcript untimed", () => {
    const transcript = sharedTranscript(
      call({
        callTranscriptions: [
          {
            source: "realtime",
            status: "completed",
            provider: "telnyx",
            language: null,
            startedAt: AT,
            segments: [
              {
                text: "Hi, it's Sofia",
                speaker: 0,
                track: "outbound",
                startMs: null,
              },
              { text: "Hello", speaker: 1, track: "inbound", startMs: null },
            ],
          },
        ],
      } as never),
    );
    assert.equal(transcript?.timed, false);
    assert.deepEqual(
      transcript?.lines.map((l) => [l.at, l.speaker]),
      [
        [null, "agent"],
        [null, "contact"],
      ],
    );
  });
});

describe("CallShareService — managing a link", () => {
  const ctx = { userId: USER, organizationId: ORG };

  it("scopes the call like the call detail, and a foreign call is a 404", async () => {
    const seen: unknown[] = [];
    const s = service({
      calls: {
        findShareDetailForOwner: async (...args: unknown[]) => {
          seen.push(args);
          return null;
        },
      },
    });
    await assert.rejects(
      s.getForCall(ctx, CALL, { filterUserId: USER }),
      NotFoundException,
    );
    assert.deepEqual(seen, [[ctx, CALL, { filterUserId: USER }]]);
  });

  it("creates a link from the defaults plus what was asked, storing only the hash and the encrypted token", async () => {
    let stored: Record<string, unknown> | undefined;
    const s = service({
      calls: { findShareDetailForOwner: async () => call() },
      links: {
        findLiveForCall: async () => null,
        createUnlessLive: async (input: Record<string, unknown>) => {
          stored = input;
          return {
            link: link({
              ...(input as object),
              tokenEncrypted: input.tokenEncrypted as string,
            }),
            created: true,
          };
        },
      },
    });
    const state = await s.create(
      ctx,
      CALL,
      { showNotes: true, expiresInDays: 7 },
      USER,
    );
    assert.ok(stored);
    const token = String(stored.tokenEncrypted).slice(4);
    assert.ok(isShareTokenShape(token));
    assert.equal(stored.tokenHash, hashShareToken(token));
    assert.equal(stored.showNotes, true);
    assert.equal(stored.showRecording, true);
    assert.equal(stored.showPhones, false);
    assert.equal(stored.expiresInDays, 7);
    assert.ok(stored.expiresAt instanceof Date);
    assert.equal(stored.organizationId, ORG);
    assert.ok(state.link?.url?.endsWith(`/c/${token}`));
    assert.equal(state.preview.transcript?.lines.length, 1);
  });

  it("refuses a link with nothing to play or read", async () => {
    const s = service({
      calls: {
        findShareDetailForOwner: async () =>
          call({ publicRecordings: [], callTranscriptions: [] } as never),
      },
      links: {
        findLiveForCall: async () => null,
        createUnlessLive: async () => assert.fail("must not create"),
      },
    });
    await assert.rejects(s.create(ctx, CALL, {}, USER), BadRequestException);
  });

  it("answers a second creation with the live link, whatever it chose", async () => {
    const live = link({ showNotes: true });
    const s = service({
      calls: { findShareDetailForOwner: async () => call() },
      links: {
        findLiveForCall: async () => live,
        createUnlessLive: async () => assert.fail("must not create"),
      },
    });
    // A stale tab asking for nothing to share still gets the link back.
    const state = await s.create(
      ctx,
      CALL,
      { showRecording: false, showTranscript: false },
      USER,
    );
    assert.equal(state.link?.settings.showNotes, true);
    assert.equal(state.link?.settings.showRecording, true);
  });

  it("changes only what an update names, and keeps the expiry unless it is named", async () => {
    let changes: Record<string, unknown> | undefined;
    const expiresAt = new Date(Date.now() + 86_400_000);
    const live = link({ expiresInDays: 7, expiresAt });
    const s = service({
      calls: { findShareDetailForOwner: async () => call() },
      links: {
        findLiveForCall: async () => live,
        updateLive: async (
          _id: string,
          _expected: unknown,
          data: Record<string, unknown>,
        ) => {
          changes = data;
          return { ...live, ...data };
        },
      },
    });
    await s.update(ctx, CALL, { showPhones: true });
    assert.equal(changes?.showPhones, true);
    assert.equal(changes?.showContact, true);
    assert.equal(changes?.expiresInDays, 7);
    assert.equal("expiresAt" in (changes ?? {}), false);

    await s.update(ctx, CALL, { expiresInDays: null });
    assert.equal(changes?.expiresInDays, null);
    assert.equal(changes?.expiresAt, null);
  });

  it("keeps a change made at the same time, applying its own over it", async () => {
    const before = link();
    // Someone else turned the phone numbers on while this request ran.
    const meanwhile = link({ showPhones: true, updatedAt: new Date() });
    const reads = [before, meanwhile];
    const writes: { expected: unknown; data: Record<string, unknown> }[] = [];
    const s = service({
      calls: { findShareDetailForOwner: async () => call() },
      links: {
        findLiveForCall: async () => reads.shift() ?? meanwhile,
        updateLive: async (
          _id: string,
          expected: unknown,
          data: Record<string, unknown>,
        ) => {
          writes.push({ expected, data });
          // The first write expected the old settings: it no longer matches.
          return writes.length === 1 ? null : { ...meanwhile, ...data };
        },
      },
    });
    const state = await s.update(ctx, CALL, { showNotes: true });
    assert.equal(writes.length, 2);
    assert.equal(writes[1]?.expected, meanwhile);
    assert.equal(writes[1]?.data.showPhones, true);
    assert.equal(writes[1]?.data.showNotes, true);
    assert.equal(state.link?.settings.showPhones, true);
    assert.equal(state.link?.settings.showNotes, true);
  });

  it("gives up with a conflict when the link keeps changing under it", async () => {
    const s = service({
      calls: { findShareDetailForOwner: async () => call() },
      links: {
        findLiveForCall: async () => link(),
        updateLive: async () => null,
      },
    });
    await assert.rejects(
      s.update(ctx, CALL, { showNotes: true }),
      ConflictException,
    );
  });

  it("will not turn off both the recording and the transcript", async () => {
    const s = service({
      calls: { findShareDetailForOwner: async () => call() },
      links: {
        findLiveForCall: async () => link({ showTranscript: false }),
        updateLive: async () => assert.fail("must not update"),
      },
    });
    await assert.rejects(
      s.update(ctx, CALL, { showRecording: false }),
      BadRequestException,
    );
  });

  it("revokes the live link, and revoking again is fine", async () => {
    const revoked: string[] = [];
    let latest: CallShareLink | null = link();
    const s = service({
      calls: { findShareDetailForOwner: async () => call() },
      links: {
        findLiveForCall: async () => (latest?.revokedAt ? null : latest),
        revoke: async (id: string) => {
          revoked.push(id);
          latest = link({ revokedAt: new Date() });
          return true;
        },
        findLatestForCall: async () => latest,
      },
    });
    const first = await s.revoke(ctx, CALL, USER);
    const second = await s.revoke(ctx, CALL, USER);
    assert.deepEqual(revoked, ["link-1"]);
    assert.equal(first.link, null);
    assert.equal(second.link, null);
    assert.equal(second.lastSettings?.showRecording, true);
  });
});

describe("CallShareService — the public page", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function publicService(found: unknown, extra: Record<string, unknown> = {}) {
    const lookups: string[] = [];
    const s = service({
      links: {
        findByTokenHash: async (hash: string) => {
          lookups.push(hash);
          return found;
        },
        ...extra,
      },
    });
    return { s, lookups };
  }

  it("refuses a malformed token without looking it up", async () => {
    const { s, lookups } = publicService(null);
    await assert.rejects(s.openShared("short"), NotFoundException);
    await assert.rejects(s.openShared(`${"a".repeat(42)}/`), NotFoundException);
    assert.deepEqual(lookups, []);
  });

  it("answers every dead link the same", async () => {
    const dead = [
      null,
      { ...link({ revokedAt: AT }), call: call() },
      { ...link({ expiresAt: new Date(Date.now() - 1000) }), call: call() },
      // The call left the workspace the link was made in.
      { ...link(), call: call({ organizationId: null } as never) },
      // A personal workspace whose owner was blocked.
      {
        ...link({ organizationId: null }),
        call: call({
          organizationId: null,
          user: { firstName: "A", lastName: "R", blockedAt: AT },
        } as never),
      },
    ];
    for (const found of dead) {
      const { s } = publicService(found);
      await assert.rejects(s.openShared(TOKEN), (error: unknown) => {
        assert.ok(error instanceof NotFoundException);
        assert.equal(
          (error as NotFoundException).message,
          "This link is no longer available",
        );
        return true;
      });
    }
  });

  it("opens a live link with what it allows", async () => {
    const { s, lookups } = publicService({
      ...link({ showContact: false }),
      call: call(),
    });
    const view = await s.openShared(TOKEN);
    assert.deepEqual(lookups, [hashShareToken(TOKEN)]);
    assert.equal(view.contact, null);
    assert.equal(view.agent?.name, "Alex Rivera");
  });

  it("streams the recording through the API, forwarding one byte range", async () => {
    const requests: { url: string; range: string | null }[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      requests.push({
        url,
        range: new Headers(init?.headers).get("range"),
      });
      return new Response("mp3", {
        status: 206,
        headers: { "content-length": "3", "content-range": "bytes 0-2/10" },
      });
    }) as typeof fetch;
    const { s } = publicService({ ...link(), call: call() });

    const audio = await s.openAudio(TOKEN, { range: "bytes=0-2" });
    assert.equal(audio.status, 206);
    assert.equal(audio.contentRange, "bytes 0-2/10");
    assert.equal(audio.fileName, null);
    assert.deepEqual(requests, [
      {
        url: "https://storage.example/organizations/x/public-1.mp3",
        range: "bytes=0-2",
      },
    ]);

    await s.openAudio(TOKEN, { range: "bytes=0-2,5-9" });
    assert.equal(requests[1]?.range, null);
  });

  it("downloads only when the link allows it", async () => {
    globalThis.fetch = (async () => new Response("mp3")) as typeof fetch;
    const { s: closed } = publicService({ ...link(), call: call() });
    await assert.rejects(
      closed.openAudio(TOKEN, { download: true }),
      NotFoundException,
    );

    const { s: open } = publicService({
      ...link({ allowDownload: true }),
      call: call(),
    });
    const audio = await open.openAudio(TOKEN, { download: true });
    assert.equal(audio.fileName, "call-david-park-2026-11-03.mp3");
  });

  it("says the storage failed, not that the link is gone", async () => {
    globalThis.fetch = (async () =>
      new Response("no", { status: 500 })) as typeof fetch;
    const { s } = publicService({ ...link(), call: call() });
    await assert.rejects(s.openAudio(TOKEN, {}), BadGatewayException);
  });

  it("counts an open once per viewer in the window", async () => {
    const counted: string[] = [];
    const claims = new Set<string>();
    const s = service({
      links: {
        findByTokenHash: async () => ({ ...link(), call: call() }),
        recordView: async (id: string) => counted.push(id),
      },
      redis: {
        isReady: () => true,
        setIfAbsent: async (key: string) => {
          if (claims.has(key)) return false;
          claims.add(key);
          return true;
        },
      },
    });
    await s.recordView(TOKEN, "203.0.113.7");
    await s.recordView(TOKEN, "203.0.113.7");
    await s.recordView(TOKEN, "198.51.100.2");
    assert.deepEqual(counted, ["link-1", "link-1"]);
  });

  it("counts nothing without Redis: the open is refused and can be retried", async () => {
    const counted: string[] = [];
    let asked = false;
    const offline = service({
      links: {
        findByTokenHash: async () => ({ ...link(), call: call() }),
        recordView: async (id: string) => counted.push(id),
        recordReport: async (id: string) => counted.push(id),
      },
      // Disconnected: a command would wait for the reconnect.
      redis: {
        isReady: () => false,
        setIfAbsent: async () => {
          asked = true;
          return true;
        },
      },
    });
    await assert.rejects(
      offline.recordView(TOKEN, "203.0.113.7"),
      ServiceUnavailableException,
    );
    await assert.rejects(
      offline.report(TOKEN, "203.0.113.7"),
      ServiceUnavailableException,
    );
    assert.equal(asked, false);

    const failing = service({
      links: {
        findByTokenHash: async () => ({ ...link(), call: call() }),
        recordView: async (id: string) => counted.push(id),
      },
      redis: {
        isReady: () => true,
        setIfAbsent: async () => {
          throw new Error("redis down");
        },
      },
    });
    await assert.rejects(
      failing.recordView(TOKEN, "203.0.113.7"),
      ServiceUnavailableException,
    );
    assert.deepEqual(counted, []);
  });

  it("hands the claim back when a count could not be saved", async () => {
    const released: string[] = [];
    const s = service({
      links: {
        findByTokenHash: async () => ({ ...link(), call: call() }),
        recordView: async () => {
          throw new Error("database down");
        },
        recordReport: async () => {
          throw new Error("database down");
        },
      },
      redis: {
        isReady: () => true,
        setIfAbsent: async () => true,
        del: async (key: string) => {
          released.push(key);
        },
      },
    });
    await assert.rejects(s.recordView(TOKEN, "203.0.113.7"), /database down/);
    await assert.rejects(s.report(TOKEN, "203.0.113.7"), /database down/);
    assert.equal(released.length, 2);
    assert.ok(released[0]?.startsWith("ringee:call-share:view:link-1:"));
    assert.ok(released[1]?.startsWith("ringee:call-share:report:link-1:"));
  });

  it("does not fetch the recording for a viewer who already left", async () => {
    let signal: AbortSignal | undefined;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      if (signal?.aborted) throw new DOMException("aborted", "AbortError");
      return new Response("mp3");
    }) as typeof fetch;
    const { s } = publicService({ ...link(), call: call() });
    const gone = new AbortController();
    gone.abort();
    await assert.rejects(
      s.openAudio(TOKEN, { signal: gone.signal }),
      BadGatewayException,
    );
    assert.equal(signal?.aborted, true);
  });

  it("lets an open audio stream go on only while the link still shares it", async () => {
    const access = (overrides: Partial<CallShareLink> = {}) => ({
      revokedAt: null,
      expiresAt: null,
      showRecording: true,
      allowDownload: false,
      userId: USER,
      organizationId: ORG,
      ...overrides,
      call: {
        userId: USER,
        organizationId: ORG,
        user: { blockedAt: null },
      },
    });
    const ask = async (found: unknown, download = false, token = TOKEN) =>
      service({
        links: {
          findAccessByTokenHash: async () => {
            if (found instanceof Error) throw found;
            return found;
          },
        },
      }).canStillStream(token, download);

    assert.equal(await ask(access()), true);
    assert.equal(await ask(access({ revokedAt: AT })), false);
    assert.equal(
      await ask(access({ expiresAt: new Date(Date.now() - 1000) })),
      false,
    );
    assert.equal(await ask(access({ showRecording: false })), false);
    assert.equal(await ask(access(), true), false);
    assert.equal(await ask(access({ allowDownload: true }), true), true);
    assert.equal(await ask(null), false);
    assert.equal(await ask(new Error("database down")), false);
    assert.equal(await ask(access(), false, "short"), false);
  });
});
