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

/**
 * Paces the public shared-call routes (CALL-017) per client address, before
 * the token is looked up. Generous enough for a player seeking through a long
 * call — every seek is a ranged request — and an office behind one NAT.
 *
 * The token is the authorization (256 bits, so guessing one is not a
 * strategy); this only keeps one client from hammering the lookups or the
 * audio. Pacing, not authorization: a Redis outage lets the request through.
 */
@Injectable()
export class SharedCallRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(SharedCallRateLimitGuard.name);

  constructor(private readonly redis: RedisService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    let count: number;
    try {
      count = await this.redis.incrementWithExpiry(
        `ringee:call-share:rl:ip:${clientIp(http.getRequest<Request>())}`,
        WINDOW_SECONDS,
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
