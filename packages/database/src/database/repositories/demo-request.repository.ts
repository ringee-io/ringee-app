import { Injectable } from "@nestjs/common";
import { DemoRequest, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";

export interface CreateDemoRequestData {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  companyWebsite: string;
  numberOfUsers: string;
  referralSource: string;
  country?: string | null;
  landingPath?: string | null;
  acquisitionChannel?: string | null;
}

/** Whether a submission was stored, and what the same email had sent before. */
export interface DemoRequestIntake {
  /** The stored request; null when it was not admitted. */
  created: DemoRequest | null;
  /** This email's earlier requests in the window, newest first. */
  recent: DemoRequest[];
}

/**
 * Every move of a request's review is a compare-and-set on the state it moves
 * from, so the review's retries and the team acting by hand cannot overwrite
 * each other (LIFE-004). Each returns whether this call made it.
 */
@Injectable()
export class DemoRequestRepository {
  constructor(private prisma: PrismaService) {}

  /**
   * Store a submission when `admit` accepts what the same email sent since
   * `since`. The look and the insert hold a lock on the email, so two
   * submissions sent together are judged one after the other and cannot both
   * get in on the same reading.
   */
  async createIfAdmitted(
    data: CreateDemoRequestData,
    since: Date,
    admit: (recent: DemoRequest[]) => boolean,
  ): Promise<DemoRequestIntake> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`demo-request:${data.email}`}, 0))`;
      const recent = await tx.demoRequest.findMany({
        where: { email: data.email, createdAt: { gte: since } },
        orderBy: { createdAt: "desc" },
      });
      const created = admit(recent)
        ? await tx.demoRequest.create({ data })
        : null;
      return { created, recent };
    });
  }

  findById(id: string): Promise<DemoRequest | null> {
    return this.prisma.demoRequest.findUnique({ where: { id } });
  }

  /** The newest request from this email that has no login yet. */
  findLatestWithoutAccount(email: string): Promise<DemoRequest | null> {
    return this.prisma.demoRequest.findFirst({
      where: { email, clerkUserId: null },
      orderBy: { createdAt: "desc" },
    });
  }

  /** Store the review's verdict, only while the request still waits on it. */
  async recordReview(
    id: string,
    status: "approved" | "needs_info",
    review: Prisma.InputJsonValue,
  ): Promise<boolean> {
    const { count } = await this.prisma.demoRequest.updateMany({
      where: { id, status: "received" },
      data: { status, review, reviewedAt: new Date() },
    });
    return count === 1;
  }

  /** The login created for this request. Recorded once. */
  async recordAccount(id: string, clerkUserId: string): Promise<boolean> {
    const { count } = await this.prisma.demoRequest.updateMany({
      where: { id, clerkUserId: null },
      data: {
        status: "account_created",
        clerkUserId,
        accountCreatedAt: new Date(),
      },
    });
    return count === 1;
  }

  /**
   * The team created this person's login by hand, and with it took over
   * handing it over — by the email, or themselves when it failed. Marked
   * notified either way, so the review never resets the password they gave.
   */
  async recordManualAccount(id: string, clerkUserId: string): Promise<boolean> {
    const now = new Date();
    const { count } = await this.prisma.demoRequest.updateMany({
      where: { id, clerkUserId: null },
      data: {
        status: "account_created",
        clerkUserId,
        accountCreatedAt: now,
        statusReason: null,
        notifiedAt: now,
      },
    });
    return count === 1;
  }

  /** The outcome reached the requester — it is never sent again. */
  async markNotified(id: string): Promise<boolean> {
    const { count } = await this.prisma.demoRequest.updateMany({
      where: { id, notifiedAt: null },
      data: { notifiedAt: new Date() },
    });
    return count === 1;
  }

  /** The team was told the request is theirs — it is never told again. */
  async markTeamNotified(id: string): Promise<boolean> {
    const { count } = await this.prisma.demoRequest.updateMany({
      where: { id, teamNotifiedAt: null },
      data: { teamNotifiedAt: new Date() },
    });
    return count === 1;
  }

  /**
   * Hand the request to the team. A request whose outcome email already went
   * out is finished and stays as it is; one already handed over is not handed
   * over twice.
   */
  async markManualReview(id: string, reason: string): Promise<boolean> {
    const { count } = await this.prisma.demoRequest.updateMany({
      where: { id, notifiedAt: null, status: { not: "manual_review" } },
      data: { status: "manual_review", statusReason: reason },
    });
    return count === 1;
  }
}
