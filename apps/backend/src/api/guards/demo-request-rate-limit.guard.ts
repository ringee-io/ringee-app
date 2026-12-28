import { Injectable } from "@nestjs/common";
import { ClientRateLimitGuard } from "./client-rate-limit.guard";

/**
 * Paces the demo-request form (LIFE-004). Each submission opens a website, asks
 * the AI and emails an address nobody has proven is theirs, all before it is
 * answered. Room for a whole office trying it on the same day, corrections
 * included.
 *
 * It opens no account — the company's mailbox does — so without Redis the form
 * stays open rather than turning customers away. Two limits do not need it: the
 * one per email, kept in PostgreSQL, and the reviews an instance runs at a time.
 */
@Injectable()
export class DemoRequestRateLimitGuard extends ClientRateLimitGuard {
  protected readonly counter = "ringee:demo-request:rl:ip";
  protected readonly maxRequests = 30;
  protected readonly windowSeconds = 60 * 60;
}
