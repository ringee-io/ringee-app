import { ServiceUnavailableException } from "@nestjs/common";
import type { RedisService } from "../../../redis/redis.service";
import {
  AbstractCrmProvider,
  type CrmHttpRequest,
  type CrmRateLimitCache,
} from "../../abstract-provider";
import { crmActivityReference } from "../../activity-reference";
import { readCrmCampaignField } from "../../campaign-field";
import { CrmError } from "../../errors";
import {
  escapeHtml,
  fitWithin,
  htmlLink,
  markdownToHtml,
  safeHttpUrl,
  textToHtml,
} from "../../html";
import {
  normalizePhoneE164,
  phoneMatchesSuffix,
  phoneNationalNumber,
} from "../../phone";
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
  CrmPagedResult,
  CrmPersonInput,
  CrmRecordMatch,
  CrmRecordRef,
  CrmRecordingUploadInput,
  CrmRecordingUploadResult,
  CrmTaskInput,
  CrmTokenSet,
  CrmWorkspaceInfo,
} from "../../types";
import {
  mapPipedriveOrganization,
  mapPipedrivePerson,
  pipedriveAssociation,
  pipedriveDomain,
  pipedriveNumericId,
  pipedriveOutcome,
  pipedriveRecord,
  pipedriveRef,
  pipedriveValues,
  type PipedriveId,
  type PipedriveOrganization,
  type PipedrivePerson,
} from "./pipedrive.mapper";

const OAUTH_ORIGIN = "https://oauth.pipedrive.com";
const PAGE_SIZE = 100;
const MAX_LOOKUP_PAGES = 10;
const BODY_LIMIT = 40_000;
const RATE_WINDOW = { requests: 40, seconds: 2 };

type Method = CrmHttpRequest["method"];
type Query = CrmHttpRequest["query"];
type PipedriveEnvelope<T> = {
  success: boolean;
  data: T | null;
  additional_data?: {
    next_cursor?: string | null;
    pagination?: { more_items_in_collection: boolean; next_start?: number };
  };
};
type PipedriveUser = {
  id: number;
  name?: string | null;
  email?: string | null;
  active_flag?: boolean;
};
type PipedriveSearchPerson = {
  id: number;
  name: string;
  phones?: string[];
  emails?: string[];
};
type PipedriveSearchResponse<T> = { items: { item: T }[] };
type PipedriveActivity = { id: number; note?: string | null; type?: string };
type PipedriveFile = { id: PipedriveId; file_name?: string };

function apiOrigin(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.pipedrive\.com\/?$/i.test(
      value,
    )
  ) {
    throw new CrmError(
      "AUTH_REVOKED",
      false,
      "Pipedrive connection requires authorization",
    );
  }
  return new URL(value).origin;
}

function dateTime(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function associatedBody(body: string, key?: string): string {
  return fitWithin(
    body.slice(0, BODY_LIMIT),
    (content) =>
      markdownToHtml(content) +
      (key ? `<p>${crmActivityReference(key)}</p>` : ""),
    BODY_LIMIT,
  );
}

function dueAt(date: Date | null | undefined) {
  if (!date) return {};
  const value = date.toISOString();
  return { due_date: value.slice(0, 10), due_time: value.slice(11, 16) };
}

function activityAssociations(records: CrmRecordRef[]) {
  const { person_id, org_id } = pipedriveAssociation(records);
  return {
    org_id,
    participants: person_id ? [{ person_id, primary: true }] : undefined,
  };
}

export class PipedriveProvider extends AbstractCrmProvider {
  readonly type = "pipedrive" as const;
  readonly capabilities: CrmCapabilities = {
    supportsCompanies: true,
    supportsTasks: true,
    supportsLists: true,
    supportsMeetings: true,
    supportsRecordingUpload: true,
    supportsRecordingUrl: true,
    supportsTranscript: true,
    supportsCallObject: true,
    supportsOwnerAssignment: true,
    maxNoteLength: BODY_LIMIT,
    rateLimit: { requestsPerMinute: 1200, burst: 40 },
  };

  constructor(
    private readonly config: { clientId?: string; clientSecret?: string },
    private readonly redis: Pick<RedisService, "getOrSet"> & CrmRateLimitCache,
  ) {
    super();
  }

  getAuthorizationUrl(params: CrmAuthorizeParams): string {
    this.assertConfigured();
    const url = new URL("/oauth/authorize", OAUTH_ORIGIN);
    url.search = new URLSearchParams({
      client_id: this.config.clientId!,
      redirect_uri: params.redirectUri,
      state: params.state,
      response_type: "code",
    }).toString();
    return url.toString();
  }

  exchangeCode(params: CrmExchangeParams): Promise<CrmTokenSet> {
    return this.token({
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: params.redirectUri,
    });
  }

  refreshToken(refreshToken: string): Promise<CrmTokenSet> {
    return this.token({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
  }

  isRefreshFailureTerminal(error: CrmError): boolean {
    return error.code === "AUTH_REVOKED";
  }

  private assertConfigured() {
    if (!this.config.clientId || !this.config.clientSecret) {
      throw new ServiceUnavailableException(
        "Pipedrive OAuth is not configured",
      );
    }
  }

  private async token(fields: Record<string, string>): Promise<CrmTokenSet> {
    this.assertConfigured();
    const auth = Buffer.from(
      `${this.config.clientId}:${this.config.clientSecret}`,
    ).toString("base64");
    const data = await this.request<{
      access_token: string;
      refresh_token?: string;
      expires_in: number;
      scope?: string;
      api_domain: string;
    }>({
      url: `${OAUTH_ORIGIN}/oauth/token`,
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Basic ${auth}` },
      body: new URLSearchParams(fields),
    });
    if (
      !data?.access_token ||
      !Number.isFinite(data.expires_in) ||
      data.expires_in <= 0
    ) {
      throw new CrmError(
        "VALIDATION",
        false,
        "Pipedrive returned an incomplete token response",
      );
    }
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: new Date(Date.now() + data.expires_in * 1000),
      scopes: data.scope?.split(/[\s,]+/).filter(Boolean),
      providerMetadata: { apiOrigin: apiOrigin(data.api_domain) },
    };
  }

  protected classifyHttpError(
    status: number,
    body?: unknown,
    retryAfter?: string | null,
  ): CrmError {
    const error =
      body && typeof body === "object" && "error" in body ? body.error : null;
    if (error === "invalid_grant")
      return CrmError.auth("Pipedrive OAuth grant was rejected");
    if (status === 403)
      return new CrmError("VALIDATION", false, "Pipedrive permission denied");
    return CrmError.fromHttp(status, undefined, retryAfter);
  }

  protected retryAfter(headers: Headers): string | null {
    const retry = super.retryAfter(headers);
    return (
      retry ??
      (headers.get("x-ratelimit-remaining") === "0"
        ? headers.get("x-ratelimit-reset")
        : "3600")
    );
  }

  private async api<T>(
    creds: CrmCredentials,
    method: Method,
    path: string,
    query?: Query,
    body?: unknown,
  ): Promise<PipedriveEnvelope<T>> {
    const origin = apiOrigin(creds.providerMetadata?.apiOrigin);
    const result = await this.withRateLimit(
      this.redis,
      creds.accountId || origin,
      RATE_WINDOW,
      () =>
        this.request<PipedriveEnvelope<T>>({
          url: `${origin}/api/${path}`,
          method,
          query,
          body,
          headers: this.authHeaders(creds.accessToken),
          redirect: "error",
        }),
    );
    if (!result?.success)
      throw new CrmError("UNKNOWN", false, "Pipedrive rejected the operation");
    return result;
  }

  private async entity<T>(
    creds: CrmCredentials,
    method: Method,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const { data } = await this.api<T>(creds, method, path, undefined, body);
    if (!data)
      throw new CrmError("UNKNOWN", false, "Pipedrive did not return a record");
    return data;
  }

  async getWorkspaceInfo(creds: CrmCredentials): Promise<CrmWorkspaceInfo> {
    const me = await this.entity<
      PipedriveUser & { company_id: number; company_name?: string }
    >(creds, "GET", "v1/users/me");
    return {
      accountId: String(pipedriveNumericId(me.company_id)),
      accountName: me.company_name ?? null,
      metadata: { apiOrigin: apiOrigin(creds.providerMetadata?.apiOrigin) },
    };
  }

  async listMembers(creds: CrmCredentials): Promise<CrmOwnerRef[]> {
    const { data } = await this.api<PipedriveUser[]>(creds, "GET", "v1/users");
    return (data ?? [])
      .filter((user) => user.active_flag !== false)
      .map((user) => ({
        externalId: String(user.id),
        email: user.email ?? null,
        name: user.name ?? null,
      }));
  }

  async listLists(creds: CrmCredentials): Promise<CrmListRef[]> {
    const { data } = await this.api<
      Array<{ id: number; name: string; active_flag?: boolean }>
    >(creds, "GET", "v1/filters", { type: "people" });
    return (data ?? [])
      .filter((filter) => filter.active_flag !== false)
      .map((filter) => ({
        externalId: String(filter.id),
        name: filter.name,
      }));
  }

  private async search<T>(
    creds: CrmCredentials,
    resource: "persons" | "organizations",
    fields: string,
    term: string,
    limit: number,
    exact = false,
  ): Promise<T[]> {
    const { data } = await this.api<PipedriveSearchResponse<T>>(
      creds,
      "GET",
      `v2/${resource}/search`,
      {
        fields,
        term: term.slice(0, 100),
        exact_match: exact,
        limit: Math.max(1, Math.min(limit, PAGE_SIZE)),
      },
    );
    return (data?.items ?? []).map(({ item }) => item);
  }

  async searchByPhone(
    creds: CrmCredentials,
    phoneE164: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]> {
    const phone = normalizePhoneE164(phoneE164);
    if (!phone) return [];
    const limit = opts?.limit ?? 10;
    const national = phoneNationalNumber(phone);
    const terms = new Set(
      [phone, national].filter((term): term is string => !!term),
    );
    const matches = new Map<number, CrmRecordMatch>();
    for (const term of terms) {
      for (const person of await this.search<PipedriveSearchPerson>(
        creds,
        "persons",
        "phone",
        term,
        limit,
      )) {
        const numbers = person.phones ?? [];
        const exact = numbers.some(
          (value) => normalizePhoneE164(value) === phone,
        );
        if (
          !exact &&
          !numbers.some((value) => phoneMatchesSuffix(value, phone))
        )
          continue;
        matches.set(person.id, {
          ...pipedriveRef(person.id, "person"),
          displayName: person.name,
          phoneNumbers: numbers,
          emails: person.emails ?? [],
          matchedOn: exact ? "phone_exact" : "phone_suffix",
        });
      }
    }
    return [...matches.values()]
      .sort(
        (a, b) =>
          Number(b.matchedOn === "phone_exact") -
          Number(a.matchedOn === "phone_exact"),
      )
      .slice(0, limit);
  }

  async searchByEmail(
    creds: CrmCredentials,
    email: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]> {
    const normalized = email.trim().toLowerCase();
    if (!normalized || normalized.length > 100) return [];
    const hits = await this.search<PipedriveSearchPerson>(
      creds,
      "persons",
      "email",
      normalized,
      opts?.limit ?? 10,
      true,
    );
    return hits
      .filter((item) =>
        item.emails?.some((value) => value.toLowerCase() === normalized),
      )
      .map((item) => ({
        ...pipedriveRef(item.id, "person"),
        displayName: item.name,
        phoneNumbers: item.phones ?? [],
        emails: item.emails ?? [],
        matchedOn: "phone_exact",
      }));
  }

  private async campaignField(
    creds: CrmCredentials,
  ): Promise<string | undefined> {
    const code = await this.redis.getOrSet(
      `crm:pipedrive:campaign:${creds.connectionId}`,
      async () => {
        let cursor: string | null = null;
        for (let page = 0; page < MAX_LOOKUP_PAGES; page++) {
          const result: PipedriveEnvelope<
            Array<{ field_name: string; field_code: string }>
          > = await this.api(creds, "GET", "v2/personFields", {
            cursor: cursor ?? undefined,
            limit: PAGE_SIZE,
          });
          const field = result.data?.find((item) =>
            readCrmCampaignField({ [item.field_name]: item.field_code }),
          );
          if (field) return field.field_code;
          cursor = result.additional_data?.next_cursor ?? null;
          if (!cursor) break;
        }
        return "";
      },
      300_000,
    );
    return code || undefined;
  }

  async fetchPerson(
    creds: CrmCredentials,
    externalId: string,
  ): Promise<CrmContactSyncResult> {
    const person = await this.entity<PipedrivePerson>(
      creds,
      "GET",
      `v2/persons/${pipedriveNumericId(externalId)}`,
    );
    return mapPipedrivePerson(
      person,
      person.custom_fields ? await this.campaignField(creds) : undefined,
    );
  }

  async fetchCompany(
    creds: CrmCredentials,
    externalId: string,
  ): Promise<CrmCompanySyncResult> {
    const { data: company } = await this.api<PipedriveOrganization>(
      creds,
      "GET",
      `v2/organizations/${pipedriveNumericId(externalId)}`,
      { include_option_labels: true },
    );
    if (!company)
      throw new CrmError(
        "NOT_FOUND",
        false,
        "Pipedrive organization not found",
      );
    return mapPipedriveOrganization(company);
  }

  async listPersons(
    creds: CrmCredentials,
    cursor?: string | null,
    limit = PAGE_SIZE,
  ): Promise<CrmPagedResult<CrmContactSyncResult>> {
    const response = await this.api<PipedrivePerson[]>(
      creds,
      "GET",
      "v2/persons",
      { cursor: cursor ?? undefined, limit },
    );
    const field = response.data?.some((item) => item.custom_fields)
      ? await this.campaignField(creds)
      : undefined;
    return {
      data: (response.data ?? []).map((item) =>
        mapPipedrivePerson(item, field),
      ),
      nextPageToken: response.additional_data?.next_cursor ?? null,
    };
  }

  async listCompanies(
    creds: CrmCredentials,
    cursor?: string | null,
    limit = PAGE_SIZE,
  ): Promise<CrmPagedResult<CrmCompanySyncResult>> {
    const response = await this.api<PipedriveOrganization[]>(
      creds,
      "GET",
      "v2/organizations",
      { cursor: cursor ?? undefined, limit, include_option_labels: true },
    );
    return {
      data: (response.data ?? []).map(mapPipedriveOrganization),
      nextPageToken: response.additional_data?.next_cursor ?? null,
    };
  }

  async upsertPerson(
    creds: CrmCredentials,
    input: CrmPersonInput,
  ): Promise<CrmRecordRef> {
    const phone = await this.searchByPhone(creds, input.phoneE164);
    const exact = phone.filter((match) => match.matchedOn === "phone_exact");
    const matches = exact.length
      ? exact
      : input.email
        ? await this.searchByEmail(creds, input.email)
        : [];
    if (matches.length > 1 || (!matches.length && phone.length)) {
      throw new CrmError(
        "CONFLICT",
        false,
        "Pipedrive contact match is ambiguous",
      );
    }
    const match = matches[0];
    const phones = [{ value: input.phoneE164, primary: true }];
    const emails = input.email
      ? [{ value: input.email, primary: true }]
      : undefined;
    if (match) {
      const current = await this.entity<PipedrivePerson>(
        creds,
        "GET",
        `v2/persons/${pipedriveNumericId(match.externalId)}`,
      );
      const patch = {
        ...(!pipedriveValues(current.phones).length ? { phones } : {}),
        ...(!pipedriveValues(current.emails).length && emails
          ? { emails }
          : {}),
      };
      if (Object.keys(patch).length)
        await this.entity(creds, "PATCH", `v2/persons/${current.id}`, patch);
      return pipedriveRef(current.id, "person");
    }
    const name =
      input.displayName?.trim() ||
      [input.firstName, input.lastName].filter(Boolean).join(" ") ||
      input.phoneE164;
    const data = {
      name,
      phones,
      emails,
      owner_id: input.ownerExternalId
        ? pipedriveNumericId(input.ownerExternalId)
        : undefined,
    };
    let created: PipedrivePerson;
    try {
      created = await this.entity(creds, "POST", "v2/persons", {
        ...data,
        job_title: input.jobTitle ?? undefined,
      });
    } catch (error) {
      if (
        !input.jobTitle ||
        !(error instanceof CrmError) ||
        error.message !== "Pipedrive permission denied"
      )
        throw error;
      created = await this.entity(creds, "POST", "v2/persons", data);
    }
    return pipedriveRef(created.id, "person");
  }

  async searchCompanyByDomain(
    creds: CrmCredentials,
    domain: string,
  ): Promise<CrmCompanyMatch[]> {
    const normalized = pipedriveDomain(domain);
    if (!normalized) return [];
    const { data } = await this.api<Array<{ id: number }>>(
      creds,
      "GET",
      "v2/itemSearch/field",
      {
        entity_type: "organization",
        field: "website",
        match: "middle",
        term: normalized,
        limit: 10,
      },
    );
    const companies: CrmCompanyMatch[] = [];
    for (const item of data ?? []) {
      const result = await this.fetchCompany(creds, String(item.id));
      if (result.domain === normalized)
        companies.push({
          ...result.company,
          domain: result.domain,
          name: result.name,
          matchedOn: "domain_exact",
        });
    }
    return companies;
  }

  async upsertCompany(
    creds: CrmCredentials,
    input: CrmCompanyInput,
  ): Promise<CrmRecordRef> {
    const hits = await this.search<{ id: number; name: string }>(
      creds,
      "organizations",
      "name",
      input.name,
      2,
      true,
    );
    if (hits.length > 1)
      throw new CrmError(
        "CONFLICT",
        false,
        "Pipedrive organization match is ambiguous",
      );
    const data = {
      name: input.name,
      website:
        safeHttpUrl(input.website) ??
        (input.domain ? safeHttpUrl(`https://${input.domain}`) : undefined),
    };
    const match = hits[0];
    if (match) {
      const current = await this.entity<PipedriveOrganization>(
        creds,
        "GET",
        `v2/organizations/${pipedriveNumericId(match.id)}`,
      );
      const patch = {
        ...(!current.website && data.website ? { website: data.website } : {}),
      };
      if (Object.keys(patch).length)
        await this.entity(
          creds,
          "PATCH",
          `v2/organizations/${current.id}`,
          patch,
        );
      return pipedriveRef(current.id, "company");
    }
    const created = await this.entity<PipedriveOrganization>(
      creds,
      "POST",
      "v2/organizations",
      data,
    );
    return pipedriveRef(created.id, "company");
  }

  private async findActivity(
    creds: CrmCredentials,
    record: CrmRecordRef,
    key: string,
  ): Promise<PipedriveActivity | undefined> {
    let cursor: string | undefined;
    const tag = crmActivityReference(key);
    for (let page = 0; page < MAX_LOOKUP_PAGES; page++) {
      const result: PipedriveEnvelope<PipedriveActivity[]> = await this.api(
        creds,
        "GET",
        "v2/activities",
        {
          ...pipedriveAssociation([record]),
          cursor,
          limit: PAGE_SIZE,
          sort_by: "update_time",
          sort_direction: "desc",
        },
      );
      const found = result.data?.find((activity) =>
        activity.note?.includes(tag),
      );
      if (found) return found;
      cursor = result.additional_data?.next_cursor ?? undefined;
      if (!cursor) return undefined;
    }
    throw new CrmError(
      "CONFLICT",
      false,
      "Pipedrive activity lookup exceeded the reconciliation limit",
    );
  }

  async logCall(
    creds: CrmCredentials,
    input: CrmCallLogInput,
  ): Promise<CrmCallLogResult> {
    const records = [...input.linkedRecords];
    if (!records.length && input.needsPersonCreation) {
      records.push(
        await this.upsertPerson(creds, {
          ...input.needsPersonCreation,
          ownerExternalId: input.ownerExternalId,
        }),
      );
    }
    const record = pipedriveRecord(records);
    const existing = await this.findActivity(
      creds,
      record,
      input.idempotencyKey,
    );
    const subject =
      input.direction === "inbound"
        ? "Ringee inbound call"
        : "Ringee outbound call";
    const recording = safeHttpUrl(input.recordingUrl);
    const meeting = safeHttpUrl(input.meetingUrl);
    const note = fitWithin(
      (input.transcript ?? "").slice(0, BODY_LIMIT),
      (transcript) =>
        [
          input.outcomeLabel &&
            `<p>Outcome: ${escapeHtml(input.outcomeLabel)}</p>`,
          input.dispositionName &&
            `<p>Disposition: ${escapeHtml(input.dispositionName)}</p>`,
          input.agentName && `<p>Agent: ${escapeHtml(input.agentName)}</p>`,
          input.notes && markdownToHtml(input.notes.slice(0, 4000)),
          input.summary && markdownToHtml(input.summary.slice(0, 8000)),
          recording && `<p>${htmlLink(recording, "Recording")}</p>`,
          meeting && `<p>${htmlLink(meeting, "Meeting")}</p>`,
          transcript && `<p>Transcript</p><p>${textToHtml(transcript)}</p>`,
          `<p>${crmActivityReference(input.idempotencyKey)}</p>`,
        ]
          .filter(Boolean)
          .join(""),
      BODY_LIMIT,
    );
    if (existing) {
      return {
        record,
        activityId: String(existing.id),
        dispositionApplied: existing.note === note,
      };
    }
    const duration = Math.max(0, Math.round(input.durationSeconds ?? 0));
    const owner = input.ownerExternalId
      ? pipedriveNumericId(input.ownerExternalId)
      : undefined;
    const association = pipedriveAssociation(records);
    if (!input.to) {
      const activity = await this.entity<PipedriveActivity>(
        creds,
        "POST",
        "v2/activities",
        {
          type: "call",
          subject,
          note,
          done: true,
          owner_id: owner,
          ...activityAssociations(records),
          ...dueAt(input.startedAt),
        },
      );
      return {
        record,
        activityId: String(activity.id),
        dispositionApplied: true,
      };
    }
    const body = {
      ...association,
      subject,
      note,
      duration: String(duration),
      outcome: pipedriveOutcome(input),
      from_phone_number: input.from ?? undefined,
      to_phone_number: input.to,
      start_time: dateTime(input.startedAt),
      end_time: dateTime(
        input.endedAt ?? new Date(input.startedAt.getTime() + duration * 1000),
      ),
    };
    let log: { id: PipedriveId; activity_id?: number };
    try {
      log = await this.entity(creds, "POST", "v1/callLogs", {
        ...body,
        user_id: owner,
      });
    } catch (error) {
      // Only an explicit rejection is safe to retry under the authorizing user.
      if (
        !owner ||
        !(error instanceof CrmError) ||
        error.message !== "Pipedrive permission denied"
      )
        throw error;
      log = await this.entity(creds, "POST", "v1/callLogs", body);
    }
    return {
      record,
      activityId: String(log.activity_id ?? log.id),
      dispositionApplied: true,
    };
  }

  private async findNote(
    creds: CrmCredentials,
    record: CrmRecordRef,
    key: string,
  ): Promise<number | undefined> {
    let start = 0;
    for (let page = 0; page < MAX_LOOKUP_PAGES; page++) {
      const result = await this.api<Array<{ id: number; content: string }>>(
        creds,
        "GET",
        "v1/notes",
        {
          ...pipedriveAssociation([record]),
          start,
          limit: PAGE_SIZE,
        },
      );
      const existing = result.data?.find((item) =>
        item.content.includes(crmActivityReference(key)),
      );
      if (existing) return existing.id;
      const next = result.additional_data?.pagination?.next_start;
      if (next == null || next <= start) return undefined;
      start = next;
    }
    throw new CrmError(
      "CONFLICT",
      false,
      "Pipedrive note lookup exceeded the reconciliation limit",
    );
  }

  async addNote(
    creds: CrmCredentials,
    input: CrmNoteInput,
  ): Promise<CrmRecordRef> {
    const record = pipedriveRecord([
      { externalId: input.recordId, externalType: input.recordType },
    ]);
    const existing =
      input.idempotencyKey &&
      (await this.findNote(creds, record, input.idempotencyKey));
    if (existing) return pipedriveRef(existing, record.externalType);
    const body = [input.title, input.body].filter(Boolean).join("\n\n");
    const result = await this.entity<{ id: number }>(
      creds,
      "POST",
      "v1/notes",
      {
        content: associatedBody(body, input.idempotencyKey),
        ...pipedriveAssociation([record]),
      },
    );
    return pipedriveRef(result.id, record.externalType);
  }

  async createTask(
    creds: CrmCredentials,
    input: CrmTaskInput,
  ): Promise<CrmRecordRef> {
    const record = pipedriveRecord(input.linkedRecords);
    const existing =
      input.idempotencyKey &&
      (await this.findActivity(creds, record, input.idempotencyKey));
    if (existing) return pipedriveRef(existing.id, record.externalType);
    const email = input.assigneeEmail?.trim().toLowerCase();
    const owner =
      email &&
      (await this.listMembers(creds)).find(
        (member) => member.email?.toLowerCase() === email,
      );
    const result = await this.entity<PipedriveActivity>(
      creds,
      "POST",
      "v2/activities",
      {
        subject: input.title,
        note: associatedBody(input.body ?? "", input.idempotencyKey),
        type: "task",
        owner_id: owner ? pipedriveNumericId(owner.externalId) : undefined,
        ...dueAt(input.dueAt),
        ...activityAssociations(input.linkedRecords),
      },
    );
    return pipedriveRef(result.id, record.externalType);
  }

  async upsertMeeting(
    creds: CrmCredentials,
    input: CrmMeetingInput,
  ): Promise<CrmMeetingSyncResult> {
    const record = pipedriveRecord(input.linkedRecords);
    const existing = await this.findActivity(
      creds,
      record,
      input.idempotencyKey,
    );
    const minutes = Math.max(
      1,
      Math.round((input.endAt.getTime() - input.startAt.getTime()) / 60_000),
    );
    const duration = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
    const body = [
      input.description,
      input.timezone && `Time zone: ${input.timezone}`,
      input.meetingUrl && `Join: ${input.meetingUrl}`,
      input.ringeeMeetingUrl,
      input.recordingUrl,
      input.sourceCallUrl,
    ]
      .filter(Boolean)
      .join("\n\n");
    const result = await this.entity<PipedriveActivity>(
      creds,
      existing ? "PATCH" : "POST",
      existing ? `v2/activities/${existing.id}` : "v2/activities",
      {
        type: "meeting",
        subject: input.title,
        busy: true,
        duration,
        note: associatedBody(body, input.idempotencyKey),
        ...dueAt(input.startAt),
        ...activityAssociations(input.linkedRecords),
      },
    );
    return {
      ref: pipedriveRef(result.id, record.externalType),
      syncMode: "pipedrive_activity",
    };
  }

  async uploadRecording(
    creds: CrmCredentials,
    input: CrmRecordingUploadInput,
  ): Promise<CrmRecordingUploadResult> {
    const record = pipedriveRecord(input.linkedRecords);
    const name = `${crmActivityReference(input.idempotencyKey).replace(/ /g, "-")}.mp3`;
    const collection =
      record.externalType === "person" ? "persons" : "organizations";
    const path = `v1/${collection}/${pipedriveNumericId(record.externalId)}/files`;
    let start = 0;
    for (let page = 0; page < MAX_LOOKUP_PAGES; page++) {
      const result = await this.api<PipedriveFile[]>(creds, "GET", path, {
        start,
        limit: PAGE_SIZE,
      });
      const existing = result.data?.find((file) => file.file_name === name);
      if (existing)
        return {
          ref: record,
          externalFileId: String(existing.id),
          syncMode: "file_upload",
        };
      const next = result.additional_data?.pagination?.next_start;
      if (next == null || next <= start) {
        const form = new FormData();
        for (const [field, id] of Object.entries(
          pipedriveAssociation([record]),
        ))
          form.set(field, String(id));
        form.set(
          "file",
          new Blob([Uint8Array.from(input.fileBuffer)], {
            type: input.fileMimeType,
          }),
          name,
        );
        const upload = await this.withRateLimit(
          this.redis,
          creds.accountId,
          RATE_WINDOW,
          () =>
            this.requestMultipart<PipedriveEnvelope<PipedriveFile>>({
              method: "POST",
              url: `${apiOrigin(creds.providerMetadata?.apiOrigin)}/api/v1/files`,
              formData: form,
              headers: this.authHeaders(creds.accessToken),
              redirect: "error",
            }),
        );
        if (!upload.success || !upload.data)
          throw new CrmError(
            "UNKNOWN",
            false,
            "Pipedrive did not return an uploaded recording",
          );
        return {
          ref: record,
          externalFileId: String(upload.data.id),
          syncMode: "file_upload",
        };
      }
      start = next;
    }
    throw new CrmError(
      "CONFLICT",
      false,
      "Pipedrive recording lookup exceeded the reconciliation limit",
    );
  }
}
