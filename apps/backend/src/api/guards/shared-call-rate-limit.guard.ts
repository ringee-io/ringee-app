import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from "@nestjs/common";
import { RedisService } from "@ringee/platform";
import type { Request, Response } from "express";
import { clientIp } from "../client-ip";

/** Requests one client address may make per window, across every shared-call route. */
const MAX_REQUESTS_PER_IP = 300;
const WINDOW_SECONDS = 60;
/** How long the counter may take before the request goes on without it. */
const COUNTER_TIMEOUT_MS = 250;

/** `work`, or a rejection once `ms` passed — whichever comes first. */
function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timed out")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Paces the public shared-call routes (CALL-017) per client address, before
 * the token is looked up. Generous enough for a player seeking through a long
 * call — every seek is a ranged request — and an office behind one NAT.
 *
 * The token is the authorization (256 bits, so guessing one is not a
 * strategy); this only keeps one client from hammering the lookups or the
 * audio. Pacing, not authorization: a Redis outage lets the request through
 * at once — the counter is not sent while the connection is down (it would
 * wait in the client's queue for the reconnect), and a slow one is not
 * waited for.
 */
@Injectable()
export class SharedCallRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(SharedCallRateLimitGuard.name);

  constructor(private readonly redis: RedisService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    if (!this.redis.isReady()) return true;
    let count: number;
    try {
      count = await within(
        this.redis.incrementWithExpiry(
          `ringee:call-share:rl:ip:${clientIp(http.getRequest<Request>())}`,
          WINDOW_SECONDS,
        ),
        COUNTER_TIMEOUT_MS,
      );
    } catch (error) {
      this.logger.warn(
        `Shared call rate limit unavailable, allowing the request: ${(error as Error).name}`,
      );
      return true;
    }
    if (count > MAX_REQUESTS_PER_IP) {
      http
        .getResponse<Response>()
        .setHeader("Retry-After", String(WINDOW_SECONDS));
      throw new HttpException(
        "Too many requests. Try again shortly.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
