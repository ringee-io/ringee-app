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
 * Paces a public surface per client address. A guard for one extends this and
 * names its limit.
 *
 * Pacing, not authorization: a Redis outage lets the request through at once —
 * the counter is not sent while the connection is down (it would wait in the
 * client's queue for the reconnect), and a slow one is not waited for.
 */
@Injectable()
export abstract class ClientRateLimitGuard implements CanActivate {
  /** Redis key prefix of the counter. */
  protected abstract readonly counter: string;
  /** Requests one client address may make per window. */
  protected abstract readonly maxRequests: number;
  protected abstract readonly windowSeconds: number;

  private readonly logger = new Logger(this.constructor.name);

  constructor(private readonly redis: RedisService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    if (!this.redis.isReady()) return true;
    let count: number;
    try {
      count = await within(
        this.redis.incrementWithExpiry(
          `${this.counter}:${clientIp(http.getRequest<Request>())}`,
          this.windowSeconds,
        ),
        COUNTER_TIMEOUT_MS,
      );
    } catch (error) {
      this.logger.warn(
        `Rate limit unavailable, allowing the request: ${(error as Error).name}`,
      );
      return true;
    }
    if (count > this.maxRequests) {
      http
        .getResponse<Response>()
        .setHeader("Retry-After", String(this.windowSeconds));
      throw new HttpException(
        "Too many requests. Try again shortly.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
