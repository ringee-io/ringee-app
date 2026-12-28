import { Logger } from "@nestjs/common";
import { CrmProviderType } from "@ringee/database";
import { setTimeout as wait } from "node:timers/promises";
import type { RedisService } from "../redis/redis.service";
import { requestPublic } from "../net/public-network";
import { CrmError } from "./errors";
import type { CrmProvider } from "./provider";
import type {
  CrmAuthorizeParams,
  CrmCallLogInput,
  CrmCallLogResult,
  CrmCapabilities,
  CrmCompanyInput,
  CrmCompanyMatch,
  CrmCompanySyncResult,
  CrmContactSyncResult,
  CrmCredentials,
  CrmExchangeParams,
  CrmListRef,
  CrmMeetingInput,
  CrmMeetingSyncResult,
  CrmNoteInput,
  CrmOwnerRef,
  CrmPersonInput,
  CrmRecordMatch,
  CrmRecordRef,
  CrmRecordingUploadInput,
  CrmRecordingUploadResult,
  CrmTaskInput,
  CrmTokenSet,
  CrmWorkspaceInfo,
} from "./types";

export type CrmHttpRequest = {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  timeoutMs?: number;
  redirect?: RequestRedirect;
  publicNetwork?: boolean;
};

export type CrmRateLimitCache = Pick<
  RedisService,
  "incrementWithExpiry" | "set" | "ttlSeconds"
>;

export abstract class AbstractCrmProvider implements CrmProvider {
  protected readonly logger: Logger;

  abstract readonly type: CrmProviderType;
  abstract readonly capabilities: CrmCapabilities;

  constructor() {
    this.logger = new Logger(this.constructor.name);
  }

  abstract getAuthorizationUrl(params: CrmAuthorizeParams): string;
  abstract exchangeCode(params: CrmExchangeParams): Promise<CrmTokenSet>;
  abstract refreshToken(
    refreshToken: string,
    credentials?: CrmCredentials,
  ): Promise<CrmTokenSet>;
  abstract getWorkspaceInfo(creds: CrmCredentials): Promise<CrmWorkspaceInfo>;
  abstract searchByPhone(
    creds: CrmCredentials,
    phoneE164: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]>;
  abstract upsertPerson(
    creds: CrmCredentials,
    input: CrmPersonInput,
  ): Promise<CrmRecordRef>;
  abstract logCall(
    creds: CrmCredentials,
    input: CrmCallLogInput,
  ): Promise<CrmCallLogResult>;
  abstract addNote(
    creds: CrmCredentials,
    input: CrmNoteInput,
  ): Promise<CrmRecordRef>;

  upsertCompany?(
    creds: CrmCredentials,
    input: CrmCompanyInput,
  ): Promise<CrmRecordRef>;
  createTask?(
    creds: CrmCredentials,
    input: CrmTaskInput,
  ): Promise<CrmRecordRef>;
  upsertMeeting?(
    creds: CrmCredentials,
    input: CrmMeetingInput,
  ): Promise<CrmMeetingSyncResult>;
  uploadRecording?(
    creds: CrmCredentials,
    input: CrmRecordingUploadInput,
  ): Promise<CrmRecordingUploadResult>;
  revoke?(token: string): Promise<void>;
  searchByEmail?(
    creds: CrmCredentials,
    email: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]>;
  searchCompanyByDomain?(
    creds: CrmCredentials,
    domain: string,
  ): Promise<CrmCompanyMatch[]>;
  fetchPerson?(
    creds: CrmCredentials,
    externalId: string,
  ): Promise<CrmContactSyncResult>;
  fetchCompany?(
    creds: CrmCredentials,
    externalId: string,
  ): Promise<CrmCompanySyncResult>;
  listLists?(creds: CrmCredentials): Promise<CrmListRef[]>;
  listMembers?(creds: CrmCredentials): Promise<CrmOwnerRef[]>;

  protected async request<T>(req: CrmHttpRequest): Promise<T> {
    const timeoutMs = req.timeoutMs ?? 15_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const url = this.buildUrl(req.url, req.query);
    const isForm = req.body instanceof URLSearchParams;
    const bytes =
      req.body instanceof Uint8Array ? Uint8Array.from(req.body) : undefined;
    const headers = {
      "User-Agent": "ringee/1.0",
      Accept: "application/json",
      ...(req.body !== undefined
        ? {
            "Content-Type": bytes
              ? "application/octet-stream"
              : isForm
                ? "application/x-www-form-urlencoded"
                : "application/json",
          }
        : {}),
      ...(req.headers ?? {}),
    };
    const body =
      bytes ??
      (req.body === undefined
        ? undefined
        : isForm
          ? String(req.body)
          : JSON.stringify(req.body));
    const init: RequestInit = {
      method: req.method,
      headers,
      body,
      signal: controller.signal,
      redirect: req.redirect,
    };
    let res: Response;
    try {
      res = req.publicNetwork
        ? await requestPublic(new URL(url), {
            method: req.method,
            headers,
            body,
            timeoutMs,
            maxBodyBytes: 4_000_000,
          })
        : await fetch(url, init);
    } catch (err: unknown) {
      clearTimeout(timer);
      const message = err instanceof Error ? err.message : String(err);
      if ((err as { name?: string }).name === "AbortError") {
        throw new CrmError("TRANSIENT", true, `timeout after ${timeoutMs}ms`);
      }
      throw new CrmError("TRANSIENT", true, `network error: ${message}`);
    }
    clearTimeout(timer);

    if (!res.ok) {
      let parsed: unknown = undefined;
      try {
        parsed = await res.json();
      } catch {
        parsed = await res.text().catch(() => undefined);
      }
      throw this.classifyHttpError(
        res.status,
        parsed,
        this.retryAfter(res.headers),
      );
    }

    if (res.status === 204) return undefined as unknown as T;
    return (await res.json()) as T;
  }

  protected retryAfter(headers: Headers): string | null {
    return headers.get("retry-after");
  }

  protected async withRateLimit<T>(
    cache: CrmRateLimitCache,
    accountId: string,
    window: { seconds: number; requests: number },
    request: () => Promise<T>,
  ): Promise<T> {
    const key = `crm:${this.type}:rate-limit:${accountId}`;
    const reserve = async () => {
      const cooldown = await cache.ttlSeconds(key);
      if (cooldown >= 0) {
        throw new CrmError(
          "RATE_LIMITED",
          true,
          "CRM API rate limited",
          (cooldown + 1) * 1000,
        );
      }
      const count = await cache.incrementWithExpiry(
        `${key}:window`,
        window.seconds,
      );
      return count <= window.requests;
    };
    let reserved = await reserve();
    // A contact lookup followed by a write can span multiple short windows.
    // Wait only when no API request was sent and the next window is close.
    if (!reserved && window.seconds <= 2) {
      await wait(window.seconds * 1000);
      reserved = await reserve();
    }
    if (!reserved)
      throw new CrmError(
        "RATE_LIMITED",
        true,
        "CRM API rate limited",
        window.seconds * 1000,
      );
    try {
      return await request();
    } catch (error) {
      if (error instanceof CrmError && error.code === "RATE_LIMITED") {
        await cache.set(
          key,
          "1",
          Math.max(1000, error.retryAfterMs ?? window.seconds * 1000),
        );
      }
      throw error;
    }
  }

  /**
   * Maps an HTTP error response to a `CrmError` with the correct code and
   * retryability. The default implementation uses generic HTTP status rules
   * (401 → AUTH_EXPIRED, 403 → AUTH_REVOKED, 4xx → VALIDATION, 5xx → TRANSIENT).
   *
   * Subclasses should override this when the provider's error semantics
   * differ from pure HTTP status codes — for example, HubSpot signals
   * revocation with `category: "EXPIRED_AUTHENTICATION"` in the body of a
   * 401, and Salesforce uses `errorCode: "INVALID_SESSION_ID"` in its own
   * shape. Inspecting `body` lets each provider distinguish "token expired
   * (refresh will fix it)" from "app revoked (give up)".
   */
  protected classifyHttpError(
    status: number,
    body?: unknown,
    retryAfter?: string | null,
  ): CrmError {
    return CrmError.fromHttp(status, body, retryAfter);
  }

  /**
   * Whether a failure during `refreshToken()` should be treated as a terminal
   * revocation (connection marked `revoked`, no more retries) rather than a
   * transient error. Default: any AUTH_* or VALIDATION error from the refresh
   * endpoint means the refresh token itself is no longer accepted.
   *
   * Override for providers whose refresh endpoint returns ambiguous errors —
   * e.g., HubSpot returns 400 with `error: "invalid_grant"` on revoked refresh
   * tokens but also on transient issues; Salesforce returns 400 with
   * `error: "invalid_grant" / "expired access/refresh token"`.
   */
  isRefreshFailureTerminal(err: CrmError): boolean {
    return (
      err.code === "AUTH_REVOKED" ||
      err.code === "AUTH_EXPIRED" ||
      err.code === "VALIDATION"
    );
  }

  protected buildUrl(
    url: string,
    query?: Record<string, string | number | boolean | undefined>,
  ): string {
    if (!query) return url;
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null) continue;
      params.append(k, String(v));
    }
    const qs = params.toString();
    if (!qs) return url;
    return url.includes("?") ? `${url}&${qs}` : `${url}?${qs}`;
  }

  protected authHeaders(accessToken: string): Record<string, string> {
    return { Authorization: `Bearer ${accessToken}` };
  }

  /**
   * Like `request()` but sends a `FormData` body instead of JSON.
   * Used for multipart file uploads (e.g. Attio `POST /v2/files/upload`).
   */
  protected async requestMultipart<T>(req: {
    method: string;
    url: string;
    headers: Record<string, string>;
    formData: FormData;
    timeoutMs?: number;
    redirect?: RequestRedirect;
    publicNetwork?: boolean;
  }): Promise<T> {
    const timeoutMs = req.timeoutMs ?? 60_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const init: RequestInit = {
      method: req.method,
      headers: {
        "User-Agent": "ringee/1.0",
        Accept: "application/json",
        ...req.headers,
      },
      body: req.formData,
      signal: controller.signal,
      redirect: req.redirect,
    };

    let res: Response;
    try {
      if (req.publicNetwork) {
        const request = new Request(req.url, init);
        res = await requestPublic(new URL(req.url), {
          method: "POST",
          timeoutMs,
          headers: Object.fromEntries(request.headers.entries()),
          body: new Uint8Array(await request.arrayBuffer()),
        });
      } else {
        res = await fetch(req.url, init);
      }
    } catch (err: unknown) {
      clearTimeout(timer);
      const message = err instanceof Error ? err.message : String(err);
      if ((err as { name?: string }).name === "AbortError") {
        throw new CrmError("TRANSIENT", true, `timeout after ${timeoutMs}ms`);
      }
      throw new CrmError("TRANSIENT", true, `network error: ${message}`);
    }
    clearTimeout(timer);

    if (!res.ok) {
      let parsed: unknown = undefined;
      try {
        parsed = await res.json();
      } catch {
        parsed = await res.text().catch(() => undefined);
      }
      throw this.classifyHttpError(
        res.status,
        parsed,
        this.retryAfter(res.headers),
      );
    }

    if (res.status === 204) return undefined as unknown as T;
    return (await res.json()) as T;
  }
}
