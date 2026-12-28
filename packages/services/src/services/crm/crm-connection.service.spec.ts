import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { it } from "node:test";
import { apiConfiguration } from "@ringee/configuration";
import type { CrmCredentials } from "@ringee/platform";
import { CrmConnectionService } from "./crm-connection.service";

it("sends no API key to a CRM that is not open to new connections", async (t) => {
  const opened = apiConfiguration.CRM_API_KEY_PROVIDERS;
  t.after(() => {
    apiConfiguration.CRM_API_KEY_PROVIDERS = opened;
  });
  let checked = 0;
  const service = new CrmConnectionService(
    {
      upsertConnection: async () => ({
        id: "connection-1",
        externalAccountName: "acme",
      }),
    } as never,
    { encrypt: () => "ciphertext" } as never,
    {
      tryGet: () => ({
        acceptsApiKey: true,
        getWorkspaceInfo: async () => {
          checked++;
          return { accountId: "acme", accountName: "acme" };
        },
      }),
    } as never,
    {} as never,
  );
  const connect = () =>
    service.connectApiKey(
      { userId: "user-1", organizationId: "org-1" },
      "activecampaign",
      "acme.api-us1.com",
      "test-key",
    );

  apiConfiguration.CRM_API_KEY_PROVIDERS = ["nocrm"];
  await assert.rejects(connect(), /not open to new connections/);
  assert.equal(checked, 0);

  apiConfiguration.CRM_API_KEY_PROVIDERS = ["nocrm", "activecampaign"];
  assert.deepEqual(await connect(), {
    id: "connection-1",
    accountName: "acme",
  });
});

it("keeps one rotating token exchange through provider latency and delayed persistence", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 1000 });
  const original = {
    id: "connection-1",
    provider: "bitrix24",
    status: "active",
    externalAccountId: "member-1",
    providerMetadata: { portal: "test.bitrix24.es", memberId: "member-1" },
    accessTokenCiphertext: "old-access",
    refreshTokenCiphertext: "old-refresh",
    tokenExpiresAt: new Date(0),
  };
  let current = original;
  let finishProvider!: () => void;
  const providerReady = new Promise<void>((resolve) => {
    finishProvider = resolve;
  });
  let finishStore!: () => void;
  const storeReady = new Promise<void>((resolve) => {
    finishStore = resolve;
  });
  let startedStore = false;
  let exchanges = 0;
  let owner: string | null = null;
  let leaseExpires = 0;
  const service = new CrmConnectionService(
    {
      findById: async () => current,
      updateTokens: async (
        _id: string,
        expected: string,
        data: Partial<typeof original>,
      ) => {
        assert.equal(expected, original.accessTokenCiphertext);
        startedStore = true;
        await storeReady;
        current = { ...current, ...data };
        return current;
      },
    } as never,
    {
      decrypt: (token: string) => ({ t: token }),
      encrypt: ({ t }: { t: string }) => t,
    } as never,
    {
      get: () => ({
        refreshToken: async (token: string, credentials: CrmCredentials) => {
          assert.equal(token, "old-refresh");
          assert.equal(credentials.accountId, "member-1");
          assert.deepEqual(
            credentials.providerMetadata,
            original.providerMetadata,
          );
          exchanges++;
          await providerReady;
          return { accessToken: "new-access", refreshToken: "new-refresh" };
        },
      }),
    } as never,
    {
      isReady: () => true,
      setIfAbsent: async (_key: string, value: string, ttl: number) => {
        if (owner && Date.now() < leaseExpires) return false;
        owner = value;
        leaseExpires = Date.now() + ttl * 1000;
        return true;
      },
      renewLease: async (_key: string, value: string, ttl: number) => {
        if (owner !== value || Date.now() >= leaseExpires) return false;
        leaseExpires = Date.now() + ttl * 1000;
        return true;
      },
      compareAndSwap: async (_key: string, expected: string) => {
        if (owner !== expected) return false;
        owner = null;
        return true;
      },
    } as never,
  );

  const refreshed = service.getValidCredentials(original as never);
  await setImmediate();
  for (let step = 0; step < 4; step++) {
    t.mock.timers.tick(15_000);
    await setImmediate();
  }
  await assert.rejects(service.getValidCredentials(original as never), {
    code: "TRANSIENT",
    retryable: true,
  });
  finishProvider();
  await setImmediate();
  assert.equal(startedStore, true);
  for (let step = 0; step < 4; step++) {
    t.mock.timers.tick(15_000);
    await setImmediate();
  }
  await assert.rejects(service.getValidCredentials(original as never), {
    code: "TRANSIENT",
  });
  finishStore();
  assert.equal((await refreshed).refreshToken, "new-refresh");
  assert.equal(owner, null);
  assert.equal(
    (await service.getValidCredentials(original as never)).accessToken,
    "new-access",
  );
  assert.equal(exchanges, 1);
});

for (const stalled of [
  "acquisition",
  "renewal",
  "heartbeat",
  "release",
] as const) {
  it(`bounds Redis lease ${stalled} during token refresh`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const original = {
      id: "connection-1",
      provider: "hubspot",
      status: "active",
      externalAccountId: "account-1",
      accessTokenCiphertext: "old-access",
      refreshTokenCiphertext: "old-refresh",
      tokenExpiresAt: new Date(0),
    };
    const hangs = new Promise<boolean>(() => {});
    let finishExchange!: () => void;
    const exchanging = new Promise<void>((resolve) => {
      finishExchange = resolve;
    });
    let writes = 0;
    let acquiredToken: string | undefined;
    let releaseToken: string | undefined;
    let renewals = 0;
    const service = new CrmConnectionService(
      {
        findById: async () => original,
        updateTokens: async (
          _id: string,
          previous: string,
          tokens: Partial<typeof original>,
        ) => {
          assert.equal(previous, original.accessTokenCiphertext);
          writes++;
          return { ...original, ...tokens };
        },
      } as never,
      {
        decrypt: (t: string) => ({ t }),
        encrypt: ({ t }: { t: string }) => t,
      } as never,
      {
        get: () => ({
          refreshToken: async () => {
            if (stalled === "heartbeat") await exchanging;
            return { accessToken: "new-access", refreshToken: "new-refresh" };
          },
          isRefreshFailureTerminal: () => false,
        }),
      } as never,
      {
        isReady: () => true,
        setIfAbsent: async (_key: string, token: string) => {
          acquiredToken = token;
          return stalled === "acquisition" ? hangs : true;
        },
        renewLease: async () => {
          renewals++;
          return stalled === "renewal" ||
            (stalled === "heartbeat" && renewals === 2)
            ? hangs
            : true;
        },
        compareAndSwap: async (_key: string, token: string, next: unknown) => {
          assert.equal(next, null);
          releaseToken = token;
          return stalled === "release" ? hangs : true;
        },
      } as never,
    );
    const refresh = service.getValidCredentials(original as never);
    const writesReplacement = stalled === "release" || stalled === "heartbeat";
    const settled = writesReplacement
      ? refresh.then((credentials) => {
          assert.equal(credentials.accessToken, "new-access");
        })
      : assert.rejects(refresh, { code: "TRANSIENT", retryable: true });

    await setImmediate();
    if (stalled === "heartbeat") {
      t.mock.timers.tick(15_000);
      await setImmediate();
      assert.equal(renewals, 2);
    }
    t.mock.timers.tick(1000);
    finishExchange();
    await settled;
    assert.equal(writes, writesReplacement ? 1 : 0);
    assert.equal(
      releaseToken,
      stalled === "acquisition" ? undefined : acquiredToken,
    );
  });
}
