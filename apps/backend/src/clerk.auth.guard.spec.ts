import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { ClerkUserRepository } from "@ringee/platform";
import { ClerkAuthGuard } from "./clerk.auth.guard";

const CLERK_ID = "user_member";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STALE = "22222222-2222-4222-8222-222222222222";

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);
};

interface FixtureOptions {
  /** What Clerk's `privateMetadata.userId` says; omitted = not set. */
  metadataUserId?: string;
  /** The row that owns the login, as the database reads it uncached. */
  dbOwner?: { id: string } | null;
  /** Makes every metadata repair fail. */
  repairFails?: boolean;
  /** Holds every repair open until the test releases it. */
  repairGate?: Promise<void>;
}

function fixture(t: TestContext, options: FixtureOptions) {
  const privateMetadata: Record<string, unknown> = { provisionedBy: "x" };
  if (options.metadataUserId !== undefined) {
    privateMetadata.userId = options.metadataUserId;
  }
  const clerkUser = { id: CLERK_ID, privateMetadata };
  t.mock.method(ClerkUserRepository, "findById", async () => clerkUser);
  const metadataWrites = t.mock.method(
    ClerkUserRepository,
    "updateMetadata",
    async () => clerkUser,
  );
  const warnings = t.mock.method(console, "warn", () => undefined);

  const ownerReads: string[] = [];
  const repairs: Array<{ clerkUserId: string; ringeeUserId: string }> = [];
  const userRepository = {
    findByClerkId: async (clerkId: string) => {
      ownerReads.push(clerkId);
      return options.dbOwner ?? null;
    },
    syncFromClerkUser: async () => {
      throw new Error("an existing login must not create a user");
    },
  };
  const userService = {
    getCachedByClerkId: async () => options.dbOwner ?? null,
    warmUserCache: async () => undefined,
    linkRingeeIdToClerk: async (
      clerkUserId: string,
      _clerkUser: unknown,
      ringeeUserId: string,
    ) => {
      repairs.push({ clerkUserId, ringeeUserId });
      await options.repairGate;
      if (options.repairFails) throw new Error("Clerk unavailable");
    },
  };

  const guard = new ClerkAuthGuard(
    {} as never,
    {} as never,
    userService as never,
    userRepository as never,
  );
  const resolve = (cachedOwner: { id: string } | null) =>
    guard["resolveRingeeUser"](CLERK_ID, cachedOwner);

  return { resolve, ownerReads, repairs, metadataWrites, warnings };
}

describe("ClerkAuthGuard — who a Clerk login acts as (AUTH-003)", () => {
  it("acts as the id in the metadata when the row that owns the login agrees", async (t) => {
    const f = fixture(t, { metadataUserId: OWNER, dbOwner: { id: OWNER } });

    const { ringeeUserId } = await f.resolve({ id: OWNER });
    await settle();

    assert.equal(ringeeUserId, OWNER);
    assert.deepEqual(f.ownerReads, [], "no extra query on the usual path");
    assert.deepEqual(f.repairs, []);
  });

  it("keeps the metadata's id when no row owns the login", async (t) => {
    const f = fixture(t, { metadataUserId: STALE, dbOwner: null });

    const { ringeeUserId } = await f.resolve(null);
    await settle();

    assert.equal(ringeeUserId, STALE);
    assert.deepEqual(f.repairs, []);
  });

  it("acts as the row that owns the login when the metadata names another user, and repairs the metadata", async (t) => {
    const f = fixture(t, { metadataUserId: STALE, dbOwner: { id: OWNER } });

    const { ringeeUserId } = await f.resolve({ id: OWNER });
    await settle();

    // The campaign member rows, the member pickers and the block check all
    // use this row: the request must be the same user.
    assert.equal(ringeeUserId, OWNER);
    assert.deepEqual(f.ownerReads, [CLERK_ID], "confirmed uncached");
    assert.deepEqual(f.repairs, [
      { clerkUserId: CLERK_ID, ringeeUserId: OWNER },
    ]);
    const warning = String(f.warnings.mock.calls[0]?.arguments[0]);
    assert.match(warning, new RegExp(STALE));
    assert.match(warning, new RegExp(OWNER));
  });

  it("does not act on a cached owner that the database no longer confirms", async (t) => {
    const moved = fixture(t, { metadataUserId: STALE, dbOwner: { id: STALE } });
    assert.equal((await moved.resolve({ id: OWNER })).ringeeUserId, STALE);

    const gone = fixture(t, { metadataUserId: STALE, dbOwner: null });
    assert.equal((await gone.resolve({ id: OWNER })).ringeeUserId, STALE);

    await settle();
    assert.deepEqual(moved.repairs, []);
    assert.deepEqual(gone.repairs, []);
  });

  it("answers even when the repair fails, and retries it on the next request", async (t) => {
    const f = fixture(t, {
      metadataUserId: STALE,
      dbOwner: { id: OWNER },
      repairFails: true,
    });

    assert.equal((await f.resolve({ id: OWNER })).ringeeUserId, OWNER);
    await settle();
    assert.equal((await f.resolve({ id: OWNER })).ringeeUserId, OWNER);
    await settle();

    assert.equal(f.repairs.length, 2);
  });

  it("repairs a login once while a dashboard's requests arrive together", async (t) => {
    let release!: () => void;
    const repairGate = new Promise<void>((resolve) => (release = resolve));
    const f = fixture(t, {
      metadataUserId: STALE,
      dbOwner: { id: OWNER },
      repairGate,
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, () => f.resolve({ id: OWNER })),
    );
    release();
    await settle();

    assert.deepEqual(
      results.map((result) => result.ringeeUserId),
      Array(5).fill(OWNER),
    );
    assert.equal(f.repairs.length, 1);
  });

  it("still links a login whose metadata has no id yet to the row that owns it", async (t) => {
    const f = fixture(t, { dbOwner: { id: OWNER } });

    const { ringeeUserId } = await f.resolve({ id: OWNER });

    assert.equal(ringeeUserId, OWNER);
    assert.equal(f.metadataWrites.mock.callCount(), 1);
    const [clerkUserId, metadata] = f.metadataWrites.mock.calls[0]!.arguments;
    assert.equal(clerkUserId, CLERK_ID);
    assert.deepEqual(metadata, {
      privateMetadata: { provisionedBy: "x", userId: OWNER },
    });
  });
});
