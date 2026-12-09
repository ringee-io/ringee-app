import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";
import { CallRepository } from "./call.repository";
import { CallShareLinkRepository } from "./call-share-link.repository";

/**
 * Shared-call links on a real PostgreSQL (CALL-017): the one-live-link
 * partial unique index exists only in the migration's SQL, so what it settles
 * — two creations racing — can only be shown on a database built from that
 * migration. Opt in with RINGEE_CALL_SHARE_TEST_DATABASE_URL pointing at a
 * local database whose name ends in `_test`, with
 * `migrations-pending/20261209120000_call_share_links` applied.
 */
const url = process.env.RINGEE_CALL_SHARE_TEST_DATABASE_URL;

describe(
  "shared-call links on disposable PostgreSQL",
  { skip: !url, timeout: 60_000 },
  () => {
    const prisma = new PrismaClient({ datasourceUrl: url });
    const links = new CallShareLinkRepository(prisma as never);
    const calls = new CallRepository(prisma as never);
    const userId = randomUUID();
    const memberId = randomUUID();
    const organizationId = randomUUID();
    const otherOrganizationId = randomUUID();
    let accepted = false;

    const settings = {
      showRecording: true,
      showTranscript: true,
      showOutcome: true,
      showContact: true,
      showAgent: true,
      showNotes: false,
      showPhones: false,
      allowDownload: false,
      expiresInDays: null,
      expiresAt: null,
    };

    async function newCall(
      owner = userId,
      org: string | null = organizationId,
    ) {
      return prisma.call.create({
        data: {
          userId: owner,
          organizationId: org,
          fromNumber: "+14155550142",
          toNumber: "+16175550133",
          direction: "outbound",
        },
      });
    }

    const input = (
      callId: string,
      overrides: Record<string, unknown> = {},
    ) => ({
      callId,
      userId,
      organizationId,
      tokenHash: randomUUID(),
      tokenEncrypted: "enc",
      createdByUserId: userId,
      ...settings,
      ...overrides,
    });

    before(async () => {
      const parsed = new URL(url!);
      assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname));
      assert.match(parsed.pathname, /_test$/);
      accepted = true;
      await prisma.user.createMany({
        data: [
          { id: userId, firstName: "Alex" },
          { id: memberId, firstName: "Sam" },
        ],
      });
      await prisma.organization.createMany({
        data: [
          {
            id: organizationId,
            clerkId: `org_${organizationId}`,
            name: "Northwind Sales",
          },
          {
            id: otherOrganizationId,
            clerkId: `org_${otherOrganizationId}`,
            name: "Other",
          },
        ],
      });
    });

    after(async () => {
      if (accepted) {
        await prisma.call.deleteMany({
          where: { userId: { in: [userId, memberId] } },
        });
        await prisma.organization.deleteMany({
          where: { id: { in: [organizationId, otherOrganizationId] } },
        });
        await prisma.user.deleteMany({
          where: { id: { in: [userId, memberId] } },
        });
      }
      await prisma.$disconnect();
    });

    it("keeps one live link per call: a second creation gets the first back", async () => {
      const call = await newCall();
      const first = await links.createUnlessLive(input(call.id));
      const second = await links.createUnlessLive(input(call.id));
      assert.equal(first.created, true);
      assert.equal(second.created, false);
      assert.equal(second.link.id, first.link.id);
    });

    it("settles creations racing for the same call on the partial unique index", async () => {
      const call = await newCall();
      const results = await Promise.all(
        Array.from({ length: 6 }, () => links.createUnlessLive(input(call.id))),
      );
      const ids = new Set(results.map((r) => r.link.id));
      assert.equal(ids.size, 1);
      assert.equal(results.filter((r) => r.created).length, 1);
      assert.equal(
        await prisma.callShareLink.count({
          where: { callId: call.id, revokedAt: null },
        }),
        1,
      );
    });

    it("replaces an expired live link, revoking it", async () => {
      const call = await newCall();
      const expired = await links.createUnlessLive(
        input(call.id, {
          expiresInDays: 7,
          expiresAt: new Date(Date.now() - 60_000),
        }),
      );
      const fresh = await links.createUnlessLive(input(call.id));
      assert.equal(fresh.created, true);
      assert.notEqual(fresh.link.id, expired.link.id);
      const old = await prisma.callShareLink.findUnique({
        where: { id: expired.link.id },
      });
      assert.ok(old?.revokedAt);
    });

    it("revokes once, and a revoked link takes no more changes", async () => {
      const call = await newCall();
      const { link } = await links.createUnlessLive(input(call.id));
      assert.equal(await links.revoke(link.id, userId), true);
      assert.equal(await links.revoke(link.id, userId), false);
      assert.equal(
        await links.updateLive(link.id, link, { showNotes: true }),
        null,
      );
      const again = await links.createUnlessLive(input(call.id));
      assert.equal(again.created, true);
      assert.equal(
        await prisma.callShareLink.count({ where: { callId: call.id } }),
        2,
      );
    });

    it("changes a link only while it still shows what the change was based on", async () => {
      const call = await newCall();
      const { link } = await links.createUnlessLive(input(call.id));
      const first = await links.updateLive(link.id, link, { showNotes: true });
      assert.equal(first?.showNotes, true);
      // A second change still based on the original settings is refused.
      assert.equal(
        await links.updateLive(link.id, link, { showPhones: true }),
        null,
      );
      const second = await links.updateLive(link.id, first!, {
        showPhones: true,
      });
      assert.equal(second?.showNotes, true);
      assert.equal(second?.showPhones, true);
    });

    it("reads whether a link still opens without its call's page", async () => {
      const call = await newCall();
      const { link } = await links.createUnlessLive(input(call.id));
      const access = await links.findAccessByTokenHash(link.tokenHash);
      assert.equal(access?.revokedAt, null);
      assert.equal(access?.showRecording, true);
      assert.equal(access?.call.organizationId, organizationId);
      assert.equal("callTranscriptions" in (access?.call ?? {}), false);
    });

    it("counts concurrent opens without losing one", async () => {
      const call = await newCall();
      const { link } = await links.createUnlessLive(input(call.id));
      await Promise.all(
        Array.from({ length: 10 }, () => links.recordView(link.id)),
      );
      const found = await links.findByTokenHash(link.tokenHash);
      assert.equal(found?.viewCount, 10);
      assert.equal(found?.call.id, call.id);
    });

    it("reads a call to share only inside its workspace, and a member only their own", async () => {
      const call = await newCall(userId, organizationId);
      assert.ok(
        await calls.findShareDetailForOwner(
          { userId, organizationId },
          call.id,
        ),
      );
      assert.equal(
        await calls.findShareDetailForOwner(
          { userId, organizationId: otherOrganizationId },
          call.id,
        ),
        null,
      );
      assert.equal(
        await calls.findShareDetailForOwner(
          { userId: memberId, organizationId },
          call.id,
          { filterUserId: memberId },
        ),
        null,
      );
      // The same person's personal workspace does not reach an org call.
      assert.equal(
        await calls.findShareDetailForOwner(
          { userId, organizationId: null },
          call.id,
        ),
        null,
      );
    });
  },
);
