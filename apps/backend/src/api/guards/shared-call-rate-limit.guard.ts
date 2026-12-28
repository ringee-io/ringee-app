import { Injectable } from "@nestjs/common";
import { ClientRateLimitGuard } from "./client-rate-limit.guard";

/**
 * Paces the public shared-call routes (CALL-017), all together, before the
 * token is looked up. Generous enough for a player seeking through a long
 * call — every seek is a ranged request — and an office behind one NAT.
 *
 * The token is the authorization (256 bits, so guessing one is not a
 * strategy); this only keeps one client from hammering the lookups or the
 * audio.
 */
@Injectable()
export class SharedCallRateLimitGuard extends ClientRateLimitGuard {
  protected readonly counter = "ringee:call-share:rl:ip";
  protected readonly maxRequests = 300;
  protected readonly windowSeconds = 60;
}
