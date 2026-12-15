/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ForbiddenException } from "@nestjs/common";
import { CallSessionService } from "./call-session.service";

const organizationId = "org-1";
const teammateSession = {
  id: "session-1",
  userId: "teammate",
  organizationId,
  deletedAt: null,
};

function serviceWith(session: typeof teammateSession) {
  const itemReads: string[] = [];
  const service: CallSessionService = Object.assign(
    Object.create(CallSessionService.prototype),
    {
      repo: {
        findById: async () => session,
        findItemsBySession: async (id: string) => {
          itemReads.push(id);
          return [];
        },
        hasActiveAccessToken: async () => false,
      },
    },
  );
  return { service, itemReads };
}

describe("CallSessionService.getOwnedSessionWithItems member scope", () => {
  it("refuses a member a teammate's session, as the list leaves it out", async () => {
    const { service, itemReads } = serviceWith(teammateSession);
    await assert.rejects(
      service.getOwnedSessionWithItems(
        { userId: "member", organizationId, memberScopeUserId: "member" },
        teammateSession.id,
      ),
      ForbiddenException,
    );
    assert.deepEqual(itemReads, []);
  });

  it("opens the member's own session and any session for an admin", async () => {
    const own = serviceWith({ ...teammateSession, userId: "member" });
    const mine = await own.service.getOwnedSessionWithItems(
      { userId: "member", organizationId, memberScopeUserId: "member" },
      teammateSession.id,
    );
    assert.equal(mine.session.userId, "member");

    const { service } = serviceWith(teammateSession);
    const admin = await service.getOwnedSessionWithItems(
      { userId: "admin", organizationId },
      teammateSession.id,
    );
    assert.equal(admin.session.userId, "teammate");
  });

  it("still refuses another organization's session", async () => {
    const { service } = serviceWith(teammateSession);
    await assert.rejects(
      service.getOwnedSessionWithItems(
        { userId: "admin", organizationId: "org-2" },
        teammateSession.id,
      ),
      ForbiddenException,
    );
  });
});
