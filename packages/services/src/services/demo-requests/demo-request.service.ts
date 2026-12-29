import { HttpException, HttpStatus, Injectable, Logger } from "@nestjs/common";
import { DemoRequest, DemoRequestRepository } from "@ringee/database";
import {
  OrchestratorService,
  ResendProvider,
  sanitizeAcquisitionLandingPath,
  wasEmailAccepted,
} from "@ringee/platform";
import { apiConfiguration } from "@ringee/configuration";
import { ProductAnalyticsService } from "../analytics/product-analytics.service";
import {
  DEMO_REQUEST_TEAM_EMAIL,
  buildTeamEmail,
  detailsTable,
  escapeHtml,
  type DemoRequestProgress,
} from "./demo-request-emails";
import {
  DemoRequestReviewService,
  outcomeOf,
  type DemoRequestOutcome,
} from "./demo-request-review.service";

/** How far back an earlier request from the same email still counts. */
const WINDOW_MS = 60 * 60 * 1000;
/** Per email and window: the first request, then corrections of it. */
const MAX_REQUESTS_PER_WINDOW = 5;
/**
 * Reviews one API instance runs at a time. It is also the process answering
 * calls, and a review waits on other people's servers: past this, the worker
 * takes the request and the requester is answered by email.
 */
const MAX_REVIEWS_AT_ONCE = 3;
/**
 * When the worker looks at every request again, in case this process stopped
 * in the middle of it. Two reviews of one request must not overlap, and by then
 * this one cannot still be running: it makes fewer than ten calls to other
 * services, and Node gives up on each within ten minutes.
 */
const REVISIT_AFTER_MS = 3 * 60 * 60 * 1000;

export interface CreateDemoRequestInput {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  companyWebsite: string;
  numberOfUsers: string;
  referralSource: string;
  /** ISO 3166-1 alpha-2 country detected from the visitor's browser locale. */
  country?: string | null;
  landingPath?: string | null;
  acquisitionChannel?: string | null;
  /** The browser's anonymous analytics id: whose visit this request continues. */
  visitorId?: unknown;
  /** Honeypot — hidden on the form, so a value means a bot submitted it. */
  fax?: string | null;
}

/** What the form is answered with. */
export type DemoRequestAnswer = { ok: true } & DemoRequestOutcome;

/**
 * Demo requests from the public marketing site (/request-demo). Visitors are
 * not signed in, so requests are standalone rows (no User relation). Sign-up
 * is closed: the request is reviewed while the visitor waits, and the answer
 * is their account, what to correct, or — when the review could not finish —
 * that it comes by email (LIFE-004). No meeting is scheduled.
 */
@Injectable()
export class DemoRequestService {
  private readonly logger = new Logger(DemoRequestService.name);
  private readonly email = new ResendProvider();
  private reviewsRunning = 0;

  constructor(
    private readonly demoRequestRepository: DemoRequestRepository,
    private readonly orchestrator: OrchestratorService,
    private readonly analytics: ProductAnalyticsService,
    private readonly reviews: DemoRequestReviewService,
  ) {}

  /**
   * Store the request, review it and tell the team. A bot (honeypot) is
   * answered as if its request were pending. The same email is reviewed once
   * per window, plus corrections while its last request is missing something;
   * a repeat gets the answer the first one got. No email failure, nor a review
   * that cannot finish, fails the request: the row is stored, and the worker or
   * the team take it from there.
   */
  async createRequest(
    input: CreateDemoRequestInput,
  ): Promise<DemoRequestAnswer> {
    if (input.fax?.trim()) {
      this.logger.warn(
        `Dropped demo request from ${input.email}: honeypot field was filled`,
      );
      return { ok: true, outcome: "pending" };
    }

    const data = {
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      email: input.email.trim().toLowerCase(),
      phoneNumber: input.phoneNumber.trim(),
      companyWebsite: input.companyWebsite.trim(),
      numberOfUsers: input.numberOfUsers.trim(),
      referralSource: input.referralSource.trim(),
      country: input.country?.trim().toUpperCase() || null,
    };

    const { created, recent } =
      await this.demoRequestRepository.createIfAdmitted(
        {
          ...data,
          ...(this.analytics.enabled && {
            landingPath: sanitizeAcquisitionLandingPath(input.landingPath),
            acquisitionChannel:
              ["organic_search", "paid", "referral", "direct", "campaign"].find(
                (channel) => channel === input.acquisitionChannel,
              ) ?? "unknown",
          }),
        },
        new Date(Date.now() - WINDOW_MS),
        mayRequest,
      );
    if (!created) return this.answerRepeat(recent[0]);

    void this.analytics.accessRequestSubmitted(created, input.visitorId);
    // Not waited for: the answer does not depend on it, and it may stall.
    void this.scheduleRevisit(created.id);
    const { request, progress } = await this.reviewNow(
      created,
      recent.length > 0,
    );
    const answer = outcomeOf(request);
    // Any other answer is on the form and comes with its own email.
    if (answer.outcome === "pending") await this.confirmRequester(request);
    await this.notifyTeam(request, progress);
    return { ok: true, ...answer };
  }

  /** The answer to a submission that was not stored, from the one before it. */
  private answerRepeat(last: DemoRequest): DemoRequestAnswer {
    if (last.status === "needs_info") {
      throw new HttpException(
        "Too many attempts with this email. Reply to the email we sent you, or try again in an hour.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.logger.log(
      `Skipped repeated demo request from ${last.email} (${last.id} is ${last.status})`,
    );
    // It may be unfinished because its review was cut short, and the way back
    // may not have been set up then. Where it was, this changes nothing.
    if (!last.notifiedAt && !last.teamNotifiedAt) {
      void this.scheduleRevisit(last.id);
    }
    return { ok: true, ...outcomeOf(last) };
  }

  /**
   * A crash in the middle of a review runs no handler, so the way back from it
   * is set up beforehand. For a finished request there is nothing left to do.
   * Never rejects.
   */
  private async scheduleRevisit(id: string): Promise<void> {
    try {
      await this.orchestrator.revisitDemoRequest(id, REVISIT_AFTER_MS);
    } catch (error) {
      this.logger.error(
        `Demo request ${id} will not be looked at again if its review is cut short`,
        error as Error,
      );
    }
  }

  /**
   * Review the request while its requester waits. What cannot finish here
   * goes on in the worker, from the step it reached; when not even that
   * starts, the request is the team's to vet.
   */
  private async reviewNow(
    created: DemoRequest,
    correction: boolean,
  ): Promise<{ request: DemoRequest; progress: DemoRequestProgress }> {
    let progress: DemoRequestProgress = "reviewed";
    try {
      await this.runReview(created.id, correction);
    } catch (error) {
      this.logger.warn(
        `Demo request ${created.id} goes on in the worker: ${(error as Error).message}`,
      );
      progress = (await this.handToWorker(created.id)) ? "retrying" : "stopped";
    }

    const request = await this.demoRequestRepository
      .findById(created.id)
      .catch(() => null);
    return { request: request ?? created, progress };
  }

  private async runReview(id: string, correction: boolean): Promise<void> {
    if (this.reviewsRunning >= MAX_REVIEWS_AT_ONCE) {
      throw new Error("too many reviews are running on this instance");
    }
    this.reviewsRunning += 1;
    try {
      await this.reviews.review(id, { emailDetails: !correction });
    } finally {
      this.reviewsRunning -= 1;
    }
  }

  private async handToWorker(id: string): Promise<boolean> {
    try {
      await this.orchestrator.reviewDemoRequest(id);
      return true;
    } catch (error) {
      this.logger.error(
        `Could not start the review of demo request ${id}; leaving it to the team`,
        error as Error,
      );
      await this.demoRequestRepository
        .markManualReview(id, "The automatic review could not start")
        .catch((markError: Error) =>
          this.logger.error(
            `Could not mark demo request ${id} for manual review; it stays unfinished`,
            markError,
          ),
        );
      return false;
    }
  }

  /** Full-detail email to the team inbox, with where the request stands. */
  private async notifyTeam(
    request: DemoRequest,
    progress: DemoRequestProgress,
  ): Promise<void> {
    try {
      const { subject, html } = buildTeamEmail(
        request,
        outcomeOf(request),
        progress,
      );
      const result: unknown = await this.email.sendEmail(
        DEMO_REQUEST_TEAM_EMAIL,
        subject,
        html,
        "Ringee Notifications",
        apiConfiguration.EMAIL_FROM_ADDRESS,
        request.email,
      );
      // With nothing else working on it, this email is how the team learns
      // the request is theirs (LIFE-004).
      if (progress === "stopped" && wasEmailAccepted(result)) {
        await this.demoRequestRepository.markTeamNotified(request.id);
      }
    } catch (error) {
      this.logger.error(
        `Failed to send team email for demo request ${request.id}`,
        error as Error,
      );
    }
  }

  /** Confirmation email to the requester, echoing what they submitted. */
  private async confirmRequester(request: DemoRequest): Promise<void> {
    const html = `
      <div style="font-family: -apple-system, Segoe UI, Roboto, sans-serif; color: #171717;">
        <h2 style="margin: 0 0 12px;">We got your demo request</h2>
        <p>Hi ${escapeHtml(request.firstName)},</p>
        <p>
          Thanks for your interest in Ringee. We received your request and are
          reviewing your details — no meeting needed. Once approved, we&#39;ll
          set up your account and you&#39;ll get access by email, usually
          within one business day.
        </p>
        <p style="margin: 16px 0 8px;"><strong>What you submitted:</strong></p>
        ${detailsTable(request)}
        <p style="margin-top: 16px;">
          Anything wrong or want to add context? Just reply to this email.
        </p>
        <p style="margin-top: 16px; color: #737373;">— The Ringee team</p>
      </div>
    `;

    try {
      await this.email.sendEmail(
        request.email,
        "We got your demo request — Ringee",
        html,
        "Ringee",
        apiConfiguration.EMAIL_FROM_ADDRESS,
        DEMO_REQUEST_TEAM_EMAIL,
      );
    } catch (error) {
      this.logger.error(
        `Failed to send confirmation email for demo request ${request.id}`,
        error as Error,
      );
    }
  }
}

/** This email's first request in the window, or a correction of its last. */
function mayRequest(recent: DemoRequest[]): boolean {
  const [last] = recent;
  if (!last) return true;
  return (
    last.status === "needs_info" && recent.length < MAX_REQUESTS_PER_WINDOW
  );
}
