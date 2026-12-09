import { Injectable, Inject, Logger } from "@nestjs/common";

interface RedisClient {
  /** Connected and accepting commands, as opposed to queueing them. */
  readonly isReady: boolean;
  set(
    key: string,
    value: string,
    options?: {
      PX?: number;
      EX?: number;
      NX?: boolean;
    },
  ): Promise<string | null>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<number>;
  eval(
    script: string,
    options: { keys: string[]; arguments: string[] },
  ): Promise<unknown>;
  ttl(key: string): Promise<number>;
  hSet(key: string, field: string, value: string): Promise<number>;
  hDel(key: string, field: string): Promise<number>;
  hGetAll(key: string): Promise<Record<string, string>>;
  expire(key: string, seconds: number): Promise<unknown>;
}

@Injectable()
export class RedisService {
  private readonly logger = new Logger(RedisService.name);

  constructor(@Inject("REDIS_CLIENT") private readonly client: RedisClient) {}

  /**
   * Whether a command sent now goes out at once. While the connection is down
   * the client queues commands until it reconnects, so a caller that must not
   * wait on an outage (a rate limiter that fails open) checks this first.
   */
  isReady(): boolean {
    return this.client.isReady;
  }

  /**
   * Set a value in Redis with optional TTL
   * @param key - Cache key
   * @param value - Value to cache
   * @param ttl - Time to live in milliseconds (optional)
   */
  async set<T>(key: string, value: T, ttl?: number): Promise<void> {
    try {
      const serialized =
        typeof value === "string" ? value : JSON.stringify(value);
      await this.client.set(key, serialized, ttl ? { PX: ttl } : undefined);
    } catch (error) {
      this.logger.error(`Error setting cache for key ${key}:`, error);
      throw error;
    }
  }

  /**
   * Get a value from Redis
   * @param key - Cache key
   * @returns The cached value or undefined
   */
  async get<T>(key: string): Promise<T | undefined> {
    try {
      const raw = await this.client.get(key);
      if (raw === undefined || raw === null) return undefined;
      if (typeof raw === "string") {
        try {
          return JSON.parse(raw) as T;
        } catch {
          return raw as unknown as T;
        }
      }
      return raw as unknown as T;
    } catch (error) {
      this.logger.error(
        `Error getting cache for key ${key}:`,
        JSON.stringify(error, null, 2),
      );
      throw error;
    }
  }

  /**
   * Delete a value from Redis
   * @param key - Cache key
   */
  async del(key: string): Promise<void> {
    try {
      await this.client.del(key);
      this.logger.debug(`Cache deleted: ${key}`);
    } catch (error) {
      this.logger.error(`Error deleting cache for key ${key}:`, error);
      throw error;
    }
  }

  /**
   * Note: Cache reset functionality is not available in the current cache-manager version.
   * If you need to clear all cache, you'll need to implement it using the underlying Redis client directly.
   */

  /**
   * Get a value from cache or set it if it doesn't exist
   * @param key - Cache key
   * @param factory - Function to generate the value if not cached
   * @param ttl - Time to live in milliseconds (optional)
   * @returns The cached or newly generated value
   */
  async getOrSet<T>(
    key: string,
    factory: () => Promise<T>,
    ttl?: number,
  ): Promise<T> {
    try {
      let value = await this.get<T>(key);

      if (value === undefined) {
        this.logger.debug(`Cache miss for ${key}, generating value...`);
        value = await factory();
        await this.set(key, value, ttl);
      }

      return value;
    } catch (error) {
      this.logger.error(`Error in getOrSet for key ${key}:`, error);
      throw error;
    }
  }

  /**
   * Check if a key exists in cache
   * @param key - Cache key
   * @returns True if the key exists
   */
  async has(key: string): Promise<boolean> {
    try {
      const value = await this.get(key);
      return value !== undefined;
    } catch (error) {
      this.logger.error(`Error checking cache for key ${key}:`, error);
      throw error;
    }
  }

  /**
   * Set multiple key-value pairs
   * @param entries - Array of [key, value, ttl] tuples
   */
  async setMany(entries: Array<[string, unknown, number?]>): Promise<void> {
    try {
      await Promise.all(
        entries.map(([key, value, ttl]) => this.set(key, value, ttl)),
      );
      this.logger.debug(`Cache set for ${entries.length} keys`);
    } catch (error) {
      this.logger.error("Error setting multiple cache entries:", error);
      throw error;
    }
  }

  /**
   * Delete multiple keys
   * @param keys - Array of cache keys
   */
  async delMany(keys: string[]): Promise<void> {
    try {
      await Promise.all(keys.map((key) => this.del(key)));
      this.logger.debug(`Cache deleted for ${keys.length} keys`);
    } catch (error) {
      this.logger.error("Error deleting multiple cache entries:", error);
      throw error;
    }
  }

  /**
   * Atomically increments a counter and starts its expiry window only when the
   * key is first created. This is safe across multiple API instances.
   */
  async incrementWithExpiry(key: string, ttlSeconds: number): Promise<number> {
    const script = `
      local current = redis.call("INCR", KEYS[1])
      if current == 1 then
        redis.call("EXPIRE", KEYS[1], ARGV[1])
      end
      return current
    `;
    const result = await this.client.eval(script, {
      keys: [key],
      arguments: [String(ttlSeconds)],
    });
    return Number(result);
  }

  /**
   * Runs a Lua script atomically. Declare every key the script reads or writes
   * in `keys` (and give related keys one `{hash tag}`), so the script keeps
   * working if the deployment is ever clustered.
   *
   * The caller owns the failure policy: this rethrows, because what to do when
   * Redis is unreachable is a decision of the feature, not of the transport
   * (the outbound pacing layer fails closed for automation and degrades for
   * interactive calls; the public rate limiter fails open).
   */
  async runScript(
    script: string,
    keys: string[],
    args: Array<string | number>,
  ): Promise<unknown> {
    return this.client.eval(script, {
      keys,
      arguments: args.map((arg) => String(arg)),
    });
  }

  /**
   * Stores a short-lived marker exactly once. Used to make webhook-driven
   * counters idempotent when a provider retries the same event.
   */
  async setIfAbsent(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const result = await this.client.set(key, value, {
      EX: ttlSeconds,
      NX: true,
    });
    return result === "OK";
  }

  /** The stored string exactly as written, for a later compare-and-swap. */
  async getRaw(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  /**
   * Replace a value only while it still holds exactly `expected`, keeping its
   * TTL; `next === null` deletes it instead. `false` when anything rewrote the
   * key in between, so a stale caller can never clobber a newer value.
   */
  async compareAndSwap(
    key: string,
    expected: string,
    next: string | null,
  ): Promise<boolean> {
    const script = `
      if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
      if ARGV[2] == "1" then
        redis.call("DEL", KEYS[1])
      else
        redis.call("SET", KEYS[1], ARGV[3], "KEEPTTL")
      end
      return 1
    `;
    const result = await this.client.eval(script, {
      keys: [key],
      arguments: [expected, next === null ? "1" : "0", next ?? ""],
    });
    return Number(result) === 1;
  }

  async ttlSeconds(key: string): Promise<number> {
    return this.client.ttl(key);
  }

  /** Renew only the lease still owned by this caller, never its successor. */
  async renewLease(
    key: string,
    token: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const result = await this.client.eval(
      `if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
       return redis.call("EXPIRE", KEYS[1], ARGV[2])`,
      { keys: [key], arguments: [token, String(ttlSeconds)] },
    );
    return Number(result) === 1;
  }

  /** Remove recovery state atomically with verifying the caller's lease. */
  async hashDeleteUnderLease(
    hashKey: string,
    field: string,
    leaseKey: string,
    token: string,
  ): Promise<boolean> {
    const result = await this.client.eval(
      `if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
       redis.call("HDEL", KEYS[2], ARGV[2])
       return 1`,
      { keys: [leaseKey, hashKey], arguments: [token, field] },
    );
    return Number(result) === 1;
  }

  /**
   * Write one field of a hash and (re)arm the whole hash's expiry. Used for
   * registries whose members come and go — the TTL is a safety net so a crashed
   * process cannot leak entries forever.
   */
  async hashSet<T>(
    key: string,
    field: string,
    value: T,
    ttlSeconds?: number,
  ): Promise<void> {
    const serialized =
      typeof value === "string" ? value : JSON.stringify(value);
    await this.client.hSet(key, field, serialized);
    if (ttlSeconds) {
      await this.client.expire(key, ttlSeconds);
    }
  }

  async hashDelete(key: string, field: string): Promise<void> {
    await this.client.hDel(key, field);
  }

  /** Read a whole hash, skipping any field whose payload no longer parses. */
  async hashGetAll<T>(key: string): Promise<Record<string, T>> {
    const raw = await this.client.hGetAll(key);
    const entries: Record<string, T> = {};
    for (const [field, value] of Object.entries(raw ?? {})) {
      try {
        entries[field] = JSON.parse(value) as T;
      } catch {
        // Ignore corrupt members rather than failing the whole read.
      }
    }
    return entries;
  }
}
