import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { it } from "node:test";
import type { CrmCredentials } from "@ringee/platform";
import { CrmConnectionService } from "./crm-connection.service";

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
