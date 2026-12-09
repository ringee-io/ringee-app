import { Injectable } from "@nestjs/common";
import { CallShareLink, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { CALL_SHARE_INCLUDE } from "./call.repository";

/** What a link lets the page show, and for how long. */
export type CallShareLinkSettings = Pick<
  CallShareLink,
  | "showRecording"
  | "showTranscript"
  | "showOutcome"
  | "showContact"
  | "showAgent"
  | "showNotes"
  | "showPhones"
  | "allowDownload"
  | "expiresInDays"
  | "expiresAt"
>;

/** A link with the call it opens, as the public page reads it. */
export type CallShareLinkWithCall = Prisma.CallShareLinkGetPayload<{
  include: { call: { include: typeof CALL_SHARE_INCLUDE } };
}>;

/** Only what deciding whether a link still opens needs. */
const CALL_SHARE_ACCESS_SELECT = {
  revokedAt: true,
  expiresAt: true,
  showRecording: true,
  allowDownload: true,
  userId: true,
  organizationId: true,
  call: {
    select: {
      userId: true,
      organizationId: true,
      user: { select: { blockedAt: true } },
    },
  },
} satisfies Prisma.CallShareLinkSelect;

export type CallShareLinkAccess = Prisma.CallShareLinkGetPayload<{
  select: typeof CALL_SHARE_ACCESS_SELECT;
}>;

/**
 * The live link of a call — the one `revokedAt IS NULL` row the partial
 * unique index allows (CALL-017).
 */
const liveFor = (callId: string): Prisma.CallShareLinkWhereInput => ({
  callId,
  revokedAt: null,
});

/** Is this the violation of the one-live-link-per-call index? */
function isLiveLinkConflict(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== "P2002"
  ) {
    return false;
  }
  const target = error.meta?.target;
  const named = Array.isArray(target) ? target.join(",") : String(target ?? "");
  return named.includes("callId") || named.includes("CallShareLink_live");
}

@Injectable()
export class CallShareLinkRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The call's most recent link, live or not: what was last chosen. */
  async findLatestForCall(callId: string): Promise<CallShareLink | null> {
    return this.prisma.callShareLink.findFirst({
      where: { callId },
      orderBy: { createdAt: "desc" },
    });
  }

  /** The call's live link, expired or not. */
  async findLiveForCall(callId: string): Promise<CallShareLink | null> {
    return this.prisma.callShareLink.findFirst({ where: liveFor(callId) });
  }

  /**
   * Makes sure the call has a usable link and returns it.
   *
   * A live link that has not expired is returned as it is (`created: false`),
   * so a second click — or a second tab — never replaces the URL someone just
   * copied. One that expired is revoked and a new one takes its place. Two
   * creations racing meet at the partial unique index: the loser reads the
   * winner's link instead of failing.
   */
  async createUnlessLive(
    input: CallShareLinkSettings & {
      callId: string;
      userId: string | null;
      organizationId: string | null;
      tokenHash: string;
      tokenEncrypted: string;
      createdByUserId: string;
    },
    now: Date = new Date(),
  ): Promise<{ link: CallShareLink; created: boolean }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const live = await tx.callShareLink.findFirst({
          where: liveFor(input.callId),
        });
        if (live && (!live.expiresAt || live.expiresAt > now)) {
          return { link: live, created: false };
        }
        if (live) {
          await tx.callShareLink.updateMany({
            where: { id: live.id, revokedAt: null },
            data: { revokedAt: now, revokedByUserId: input.createdByUserId },
          });
        }
        const link = await tx.callShareLink.create({
          data: {
            callId: input.callId,
            userId: input.userId,
            organizationId: input.organizationId,
            tokenHash: input.tokenHash,
            tokenEncrypted: input.tokenEncrypted,
            showRecording: input.showRecording,
            showTranscript: input.showTranscript,
            showOutcome: input.showOutcome,
            showContact: input.showContact,
            showAgent: input.showAgent,
            showNotes: input.showNotes,
            showPhones: input.showPhones,
            allowDownload: input.allowDownload,
            expiresInDays: input.expiresInDays,
            expiresAt: input.expiresAt,
            createdByUserId: input.createdByUserId,
          },
        });
        return { link, created: true };
      });
    } catch (error) {
      if (!isLiveLinkConflict(error)) throw error;
      const winner = await this.findLiveForCall(input.callId);
      if (!winner) throw error;
      return { link: winner, created: false };
    }
  }

  /**
   * Changes what a live link shows, only while it still shows `expected` — a
   * compare-and-set, so two changes made at once never overwrite each other.
   * `null` when the link was revoked or changed in the meantime: the caller
   * reads it again and decides.
   */
  async updateLive(
    id: string,
    expected: CallShareLinkSettings,
    settings: Partial<CallShareLinkSettings>,
  ): Promise<CallShareLink | null> {
    const { count } = await this.prisma.callShareLink.updateMany({
      where: {
        id,
        revokedAt: null,
        showRecording: expected.showRecording,
        showTranscript: expected.showTranscript,
        showOutcome: expected.showOutcome,
        showContact: expected.showContact,
        showAgent: expected.showAgent,
        showNotes: expected.showNotes,
        showPhones: expected.showPhones,
        allowDownload: expected.allowDownload,
        expiresInDays: expected.expiresInDays,
        expiresAt: expected.expiresAt,
      },
      data: { ...settings, updatedAt: new Date() },
    });
    if (count !== 1) return null;
    return this.prisma.callShareLink.findUnique({ where: { id } });
  }

  /** Turns the link off. `false` when it already was. */
  async revoke(
    id: string,
    revokedByUserId: string,
    now: Date = new Date(),
  ): Promise<boolean> {
    const { count } = await this.prisma.callShareLink.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: now, revokedByUserId },
    });
    return count === 1;
  }

  /** The link a token opens, with its call. Revoked links are found too. */
  async findByTokenHash(
    tokenHash: string,
  ): Promise<CallShareLinkWithCall | null> {
    return this.prisma.callShareLink.findUnique({
      where: { tokenHash },
      include: { call: { include: CALL_SHARE_INCLUDE } },
    });
  }

  /** Whether a link still opens, read without the call's page. */
  async findAccessByTokenHash(
    tokenHash: string,
  ): Promise<CallShareLinkAccess | null> {
    return this.prisma.callShareLink.findUnique({
      where: { tokenHash },
      select: CALL_SHARE_ACCESS_SELECT,
    });
  }

  /** One more open, counted atomically. */
  async recordView(id: string, now: Date = new Date()): Promise<void> {
    await this.prisma.callShareLink.update({
      where: { id },
      data: { viewCount: { increment: 1 }, lastViewedAt: now },
    });
  }

  /** One more report from a viewer, counted atomically. */
  async recordReport(id: string, now: Date = new Date()): Promise<void> {
    await this.prisma.callShareLink.update({
      where: { id },
      data: { reportCount: { increment: 1 }, lastReportedAt: now },
    });
  }
}
