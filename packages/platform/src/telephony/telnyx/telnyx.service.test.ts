import { HttpException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import type { TelnyxClient } from "./telnyx.client";
import { TelnyxService } from "./telnyx.service";

/**
 * `@ringee/configuration` validates the whole app environment on import and
 * calls `process.exit(1)` when anything is missing. Nothing under test reads
 * it, so it is replaced rather than satisfied with eighteen fake variables.
 */
vi.mock("@ringee/configuration", () => ({ apiConfiguration: {} }));

/** The module builds a real SDK client at import time; it is never called. */
vi.mock("telnyx", () => ({ default: class {} }));

/** What Telnyx answers a teardown command with once the leg is gone. */
const CALL_ENDED = {
  errors: [
    {
      code: "90018",
      title: "Call has already ended",
      detail: "This call is no longer active and can't receive commands.",
    },
  ],
};

function build(reason: unknown) {
  const post = vi.fn(() => Promise.reject(reason));
  const service = new TelnyxService({ post } as unknown as TelnyxClient);
  return { service, post };
}

describe("TelnyxService.stopStreaming", () => {
  /**
   * The shape that actually reaches the service: `TelnyxClient.handleError`
   * rethrows the provider's body as an `HttpException` under its own status.
   */
  it("treats a leg that already ended as the outcome it asked for", async () => {
    const { service, post } = build(new HttpException(CALL_ENDED, 422));

    await expect(service.stopStreaming("v3:cc-1")).resolves.toBeUndefined();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("recognises it unwrapped too, in case the client stops mapping it", async () => {
    const { service } = build({ response: { status: 422, data: CALL_ENDED } });

    await expect(service.stopStreaming("v3:cc-1")).resolves.toBeUndefined();
  });

  it("still surfaces every other provider failure", async () => {
    const rejection = new HttpException({ errors: [{ code: "10015" }] }, 422);
    const { service } = build(rejection);

    await expect(service.stopStreaming("v3:cc-1")).rejects.toBe(rejection);
  });
});

describe("TelnyxService call commands", () => {
  /**
   * A call control id is a webhook's value: encoded, a `?` or `/` in it stays
   * inside its own path segment instead of turning the command into a request
   * to another Telnyx endpoint.
   */
  it("puts the call control id in the path as one encoded segment", async () => {
    const post = vi.fn(() => Promise.resolve({}));
    const service = new TelnyxService({ post } as unknown as TelnyxClient);

    await service.hangupCall("v3:cc-1/actions/transfer?");

    expect(post).toHaveBeenCalledWith(
      "/calls/v3%3Acc-1%2Factions%2Ftransfer%3F/actions/hangup",
      expect.any(Object),
    );
  });
});

describe("TelnyxService.getNumberListPrices", () => {
  /** The shape Telnyx answers `/pricing` with: CSV, whatever you ask for. */
  const PRICE_LIST = [
    "ISO,Country,Country Code,Phone Number Type,Phone Number One-Time-Cost,Phone Number Price / month,Inbound SIP Trunking Price / min (from landline numbers),Inbound SIP Trunking Price / min (from mobile numbers),Currency",
    "MX,Mexico,484,Local,5,5,0.005,0.005,USD",
    "MX,Mexico,484,National,2,4,0.0068,0.0068,USD",
    'BO,"Bolivia, Plurinational State of",068,Toll Free,300,75,0.28,0.28,USD',
    "GB,United Kingdom,826,Local,1,1,0.005,0.005,USD",
    "BH,Bahrain,048,Mobile,,,,,USD",
  ].join("\n");

  function buildWithPriceList(csv: string) {
    const getText = vi.fn(() => Promise.resolve(csv));
    const service = new TelnyxService({ getText } as unknown as TelnyxClient);
    return { service, getText };
  }

  it("reads the price list by column, with the number margin applied", async () => {
    const { service, getText } = buildWithPriceList(PRICE_LIST);

    const prices = await service.getNumberListPrices();

    expect(getText).toHaveBeenCalledWith("/pricing");
    expect(prices).toEqual([
      {
        countryCode: "MX",
        numberType: "local",
        currency: "USD",
        monthlyCost: 10,
        upfrontCost: 10,
      },
      {
        // The quoted country name keeps its comma from splitting the row.
        countryCode: "BO",
        numberType: "toll_free",
        currency: "USD",
        monthlyCost: 150,
        upfrontCost: 600,
      },
      {
        // A $1 number is priced at the same flat $3 a searched one is.
        countryCode: "GB",
        numberType: "local",
        currency: "USD",
        monthlyCost: 3,
        upfrontCost: 3,
      },
    ]);
  });

  it("skips a row whose currency the provider left blank", async () => {
    const { service } = buildWithPriceList(
      [
        "ISO,Country,Country Code,Phone Number Type,Phone Number One-Time-Cost,Phone Number Price / month,Currency",
        "MX,Mexico,484,Local,5,5,",
        "GB,United Kingdom,826,Local,1,1,USD",
      ].join("\n"),
    );

    // A price with no currency is not a USD price: a consumer that publishes
    // only USD would otherwise quote it as one.
    const prices = await service.getNumberListPrices();

    expect(prices.map((price) => price.countryCode)).toEqual(["GB"]);
  });

  it("returns nothing when the provider renames its columns", async () => {
    const { service } = buildWithPriceList(
      ["Country,Type,Price", "MX,Local,5"].join("\n"),
    );

    await expect(service.getNumberListPrices()).resolves.toEqual([]);
  });
});

describe("TelnyxService.downloadRecording", () => {
  const audio = Uint8Array.from([1, 2, 3]).buffer as ArrayBuffer;
  /** What the storage answers a link whose ten-minute signature ran out. */
  const expired = () => new HttpException("HTTP error! status: 403", 403);
  const announced = "https://storage.example/rec.mp3?X-Amz-Expires=600";
  const fresh = "https://storage.example/rec.mp3?X-Amz-Date=now";

  function build(options: {
    download: (url: string) => Promise<ArrayBuffer>;
    get?: (path: string) => Promise<unknown>;
  }) {
    const download = vi.fn(options.download);
    const get = vi.fn(
      options.get ?? (() => Promise.reject(new Error("no lookup expected"))),
    );
    const service = new TelnyxService({
      download,
      get,
    } as unknown as TelnyxClient);
    return { service, download, get };
  }

  it("downloads the announced link while it still opens", async () => {
    const { service, download, get } = build({
      download: () => Promise.resolve(audio),
    });

    await expect(
      service.downloadRecording({
        url: announced,
        callControlId: "v3:cc-1",
        providerRecordingId: "rec-1",
      }),
    ).resolves.toBe(audio);
    expect(download).toHaveBeenCalledWith(announced);
    expect(get).not.toHaveBeenCalled();
  });

  it("asks for a fresh link by id once the announced one expired", async () => {
    const { service, download, get } = build({
      download: (url) =>
        url === fresh ? Promise.resolve(audio) : Promise.reject(expired()),
      get: () =>
        Promise.resolve({
          data: { id: "rec-1", download_urls: { mp3: fresh } },
        }),
    });

    await expect(
      service.downloadRecording({
        url: announced,
        callControlId: "v3:cc-1",
        providerRecordingId: "rec-1",
        endedAt: "2026-10-09T19:34:08.424695Z",
      }),
    ).resolves.toBe(audio);
    expect(get).toHaveBeenCalledWith("/recordings/rec-1");
    expect(download).toHaveBeenLastCalledWith(fresh);
  });

  it("without an id, takes the leg's recording that ended at the same time", async () => {
    const { service, download, get } = build({
      download: (url) =>
        url === fresh ? Promise.resolve(audio) : Promise.reject(expired()),
      get: () =>
        Promise.resolve({
          data: [
            // Another call's recording, as an ignored filter would return it.
            {
              call_control_id: "v3:someone-else",
              recording_ended_at: "2026-10-09T19:34:08Z",
              download_urls: { mp3: "https://storage.example/other.mp3" },
            },
            // An earlier recording of the same leg.
            {
              call_control_id: "v3:cc-1",
              recording_ended_at: "2026-10-09T19:20:00Z",
              download_urls: { mp3: "https://storage.example/earlier.mp3" },
            },
            {
              call_control_id: "v3:cc-1",
              recording_ended_at: "2026-10-09T19:34:08.424Z",
              download_urls: { mp3: fresh },
            },
          ],
        }),
    });

    await expect(
      service.downloadRecording({
        url: announced,
        callControlId: "v3:cc-1",
        endedAt: "2026-10-09T19:34:08.424695Z",
      }),
    ).resolves.toBe(audio);
    expect(get).toHaveBeenCalledWith(
      "/recordings?filter%5Bcall_control_id%5D=v3%3Acc-1&page%5Bnumber%5D=1&page%5Bsize%5D=250",
    );
    expect(download).toHaveBeenLastCalledWith(fresh);
  });

  it("reads the leg's recordings to the last page", async () => {
    const { service, download, get } = build({
      download: (url) =>
        url === fresh ? Promise.resolve(audio) : Promise.reject(expired()),
      get: (path) =>
        Promise.resolve(
          path.includes("page%5Bnumber%5D=1&")
            ? {
                data: [
                  {
                    call_control_id: "v3:cc-1",
                    recording_ended_at: "2026-10-09T19:20:00Z",
                    download_urls: {
                      mp3: "https://storage.example/earlier.mp3",
                    },
                  },
                ],
                meta: { page_number: 1, total_pages: 2 },
              }
            : {
                data: [
                  {
                    call_control_id: "v3:cc-1",
                    recording_ended_at: "2026-10-09T19:34:08Z",
                    download_urls: { mp3: fresh },
                  },
                ],
                meta: { page_number: 2, total_pages: 2 },
              },
        ),
    });

    await expect(
      service.downloadRecording({
        url: announced,
        callControlId: "v3:cc-1",
        endedAt: "2026-10-09T19:34:08Z",
      }),
    ).resolves.toBe(audio);
    expect(get).toHaveBeenCalledTimes(2);
    expect(download).toHaveBeenLastCalledWith(fresh);
  });

  it("stops reading pages at its bound when the listing is the whole account", async () => {
    const { service, get } = build({
      download: () => Promise.reject(expired()),
      get: () =>
        Promise.resolve({
          data: [
            {
              call_control_id: "v3:someone-else",
              recording_ended_at: "2026-10-09T19:34:08Z",
              download_urls: { mp3: fresh },
            },
          ],
          meta: { total_pages: 5_000 },
        }),
    });

    await expect(
      service.downloadRecording({
        url: announced,
        callControlId: "v3:cc-1",
        endedAt: "2026-10-09T19:34:08Z",
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(get).toHaveBeenCalledTimes(10);
  });

  it("never takes another call's recording for this one", async () => {
    const { service, download } = build({
      download: () => Promise.reject(expired()),
      get: () =>
        Promise.resolve({
          data: [
            {
              call_control_id: "v3:someone-else",
              recording_ended_at: "2026-10-09T19:34:08Z",
              download_urls: { mp3: fresh },
            },
          ],
        }),
    });

    await expect(
      service.downloadRecording({
        url: announced,
        callControlId: "v3:cc-1",
        endedAt: "2026-10-09T19:34:08Z",
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("says the recording is gone when the provider no longer holds it", async () => {
    const { service } = build({
      download: () => Promise.reject(expired()),
      get: () => Promise.reject(new HttpException({ errors: [] }, 404)),
    });

    await expect(
      service.downloadRecording({
        url: announced,
        callControlId: "v3:cc-1",
        providerRecordingId: "rec-1",
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("leaves a storage outage to the caller's retry", async () => {
    const outage = new HttpException("HTTP error! status: 503", 503);
    const { service, get } = build({
      download: () => Promise.reject(outage),
    });

    await expect(
      service.downloadRecording({
        url: announced,
        callControlId: "v3:cc-1",
        providerRecordingId: "rec-1",
      }),
    ).rejects.toBe(outage);
    expect(get).not.toHaveBeenCalled();
  });

  it("looks the recording up when it was announced without a link", async () => {
    const { service, download, get } = build({
      download: () => Promise.resolve(audio),
      get: () => Promise.resolve({ data: { download_urls: { mp3: fresh } } }),
    });

    await expect(
      service.downloadRecording({
        url: undefined,
        callControlId: "v3:cc-1",
        providerRecordingId: "rec-1",
      }),
    ).resolves.toBe(audio);
    expect(get).toHaveBeenCalledWith("/recordings/rec-1");
    expect(download).toHaveBeenCalledWith(fresh);
  });
});

describe("TelnyxService desk phones", () => {
  const decode = (value: unknown) =>
    JSON.parse(Buffer.from(String(value), "base64").toString("utf8"));

  /**
   * Telnyx sends no `call.cost` for a connection without this flag, and the
   * cost is the only thing a desk-phone call is billed from: every call on
   * the first desk phones went out unbilled.
   */
  it("creates the connection with cost webhooks and a failover on the same endpoint", async () => {
    const post = vi.fn(() =>
      Promise.resolve({ data: { id: "conn-1", connection_name: "Desk" } }),
    );
    const service = new TelnyxService({ post } as unknown as TelnyxClient);

    await service.createDeskPhoneConnection({
      connectionName: "Desk",
      userName: "rgdevabc123",
      password: "secret-password",
      webhookEventUrl:
        "https://api.example.test/api/webhooks/telnyx/desk-phone",
      outboundVoiceProfileId: "ovp-1",
    });

    const [path, body] = post.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(path).toBe("/credential_connections");
    expect(body.call_cost_in_webhooks).toBe(true);
    expect(body.webhook_event_failover_url).toBe(body.webhook_event_url);
    expect(body.call_parking_enabled).toBe(true);
  });

  /**
   * The transfer opens the PSTN leg. Only `target_leg_client_state` reaches
   * that leg's own webhooks, which is how its `call.initiated` is told apart
   * from a new dial; `command_id` keeps a redelivery from bridging twice.
   */
  it("bridges with the new leg's state and the caller's command id", async () => {
    const post = vi.fn(() => Promise.resolve({}));
    const service = new TelnyxService({ post } as unknown as TelnyxClient);

    await service.connectParkedCall("v3:leg-a", {
      to: "+15555550100",
      from: "+15555550199",
      commandId: "desk-bridge-v3:leg-a",
      clientState: { sipDeviceId: "device-1", source: "sip_device" },
      targetLegClientState: {
        sipDeviceId: "device-1",
        source: "sip_device",
        leg: "bridge",
      },
      timeLimitSecs: 300,
    });

    const [path, body] = post.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(path).toBe("/calls/v3%3Aleg-a/actions/transfer");
    expect(body.command_id).toBe("desk-bridge-v3:leg-a");
    expect(body.time_limit_secs).toBe(300);
    expect(decode(body.client_state)).toEqual({
      sipDeviceId: "device-1",
      source: "sip_device",
    });
    expect(decode(body.target_leg_client_state)).toEqual({
      sipDeviceId: "device-1",
      source: "sip_device",
      leg: "bridge",
    });
  });

  it("leaves the new leg's state out when none is given", async () => {
    const post = vi.fn(() => Promise.resolve({}));
    const service = new TelnyxService({ post } as unknown as TelnyxClient);

    await service.connectParkedCall("v3:leg-a", { to: "+1555", from: "+1555" });

    const body = (post.mock.calls[0] as unknown as [string, object])[1];
    expect(body).not.toHaveProperty("target_leg_client_state");
  });
});
