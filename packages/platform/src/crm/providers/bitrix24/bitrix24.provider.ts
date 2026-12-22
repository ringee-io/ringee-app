import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { RedisService } from "../../../redis/redis.service";
import {
  AbstractCrmProvider,
  type CrmRateLimitCache,
} from "../../abstract-provider";
import { crmActivityReference } from "../../activity-reference";
import { CrmError } from "../../errors";
import { safeHttpUrl } from "../../html";
import { normalizePhoneE164, phoneMatchesSuffix } from "../../phone";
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

const TOKEN_URL = "https://oauth.bitrix.info/oauth/token/";
const PORTAL =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.bitrix24\.(?:com|eu|de|fr|pl|es|com\.br|cn|com\.tr|in|vn|jp|id|it|co|mx|uk|ae)$/;
const PAGE_SIZE = 50;
const MAX_PAGES = 10;
const NOTE_LIMIT = 15_000;
const RATE_LIMIT = { seconds: 1, requests: 2 };
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const CONTACT_FIELDS = [
  "ID",
  "NAME",
  "LAST_NAME",
  "SECOND_NAME",
  "PHONE",
  "EMAIL",
  "POST",
  "COMPANY_ID",
  "ASSIGNED_BY_ID",
  "UF_*",
];
const COMPANY_FIELDS = [
  "ID",
  "TITLE",
  "WEB",
  "PHONE",
  "INDUSTRY",
  "EMPLOYEES",
  "UF_*",
];

type Rest<T> = { result: T; next?: number; error?: string };
type Multi = { VALUE: string };
type Entity = {
  ID: string;
  NAME?: string;
  LAST_NAME?: string;
  SECOND_NAME?: string;
  PHONE?: Multi[];
  EMAIL?: Multi[];
  POST?: string;
  COMPANY_ID?: string;
  ASSIGNED_BY_ID?: string;
  TITLE?: string;
  WEB?: Multi[];
  INDUSTRY?: string;
  EMPLOYEES?: string;
};
type Comment = { ID: string; COMMENT: string; FILES?: { ID: string }[] };
type Activity = { ID: string; DESCRIPTION?: string };
type Member = { ID: string; NAME?: string; LAST_NAME?: string; EMAIL?: string };
type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  client_endpoint?: string;
  member_id?: string;
  scope?: string;
  user_id?: string | number;
  error?: string;
};

function id(value: unknown): string {
  const result =
    typeof value === "number" && Number.isSafeInteger(value)
      ? String(value)
      : value;
  if (typeof result !== "string" || !/^[1-9]\d{0,15}$/.test(result))
    throw new CrmError("VALIDATION", false, "invalid Bitrix24 record id");
  return result;
}

function portalHost(input: unknown): string {
  if (typeof input !== "string" || input.length > 253)
    throw new BadRequestException("Enter a Bitrix24 cloud portal");
  const hostname = input
    .trim()
    .toLowerCase()
    .replace(/^https:\/\//, "")
    .replace(/\/$/, "");
  if (!PORTAL.test(hostname))
    throw new BadRequestException("Enter a Bitrix24 cloud portal");
  return hostname;
}

function endpointHost(input: unknown): string {
  if (
    typeof input !== "string" ||
    !input.startsWith("https://") ||
    !input.endsWith("/rest/")
  )
    throw CrmError.auth("invalid Bitrix24 OAuth API endpoint");
  return portalHost(input.slice("https://".length, -"/rest/".length));
}

function accountId(input: unknown): string {
  if (typeof input !== "string" || !/^[a-zA-Z0-9_-]{16,64}$/.test(input))
    throw CrmError.auth("invalid Bitrix24 OAuth account");
  return input;
}

function ref(
  value: string | number,
  type: CrmRecordRef["externalType"],
): CrmRecordRef {
  return { externalId: id(value), externalType: type };
}

function entityType(type: CrmRecordRef["externalType"]): "contact" | "company" {
  if (type === "person") return "contact";
  if (type === "company") return "company";
  throw new CrmError(
    "VALIDATION",
    false,
    "Bitrix24 activity requires a contact or company",
  );
}

function classId(type: CrmRecordRef["externalType"]): number {
  return entityType(type) === "contact" ? 3 : 4;
}

function target(records: CrmRecordRef[]): CrmRecordRef {
  const record =
    records.find((item) => item.externalType === "person") ??
    records.find((item) => item.externalType === "company");
  if (!record)
    throw new CrmError(
      "VALIDATION",
      false,
      "Bitrix24 activity requires a linked record",
    );
  return record;
}

function websiteDomain(value?: string | null): string | null {
  const url = value
    ? safeHttpUrl(value.includes("://") ? value : "https://" + value)
    : null;
  return url ? new URL(url).hostname.replace(/^www\./, "") : null;
}

function customFields(item: Entity) {
  return Object.fromEntries(
    Object.entries(item).filter(([key]) => key.startsWith("UF_CRM_")),
  );
}

function noteBody(text: string, key?: string) {
  const marker = key ? "\n\n" + crmActivityReference(key) : "";
  return text.slice(0, NOTE_LIMIT - marker.length) + marker;
}

export class Bitrix24Provider extends AbstractCrmProvider {
  readonly type = "bitrix24" as const;
  readonly capabilities: CrmCapabilities = {
    supportsCompanies: true,
    supportsTasks: true,
    supportsLists: false,
    supportsMeetings: true,
    supportsRecordingUpload: true,
    supportsRecordingUrl: true,
    supportsTranscript: true,
    supportsCallObject: true,
    supportsOwnerAssignment: true,
    maxNoteLength: NOTE_LIMIT,
    rateLimit: { requestsPerMinute: 120, burst: 2 },
  };

  constructor(
    private readonly config: { clientId?: string; clientSecret?: string },
    private readonly redis: Pick<RedisService, "getOrSet"> & CrmRateLimitCache,
  ) {
    super();
  }

  private assertConfigured() {
    if (!this.config.clientId || !this.config.clientSecret)
      throw new ServiceUnavailableException("Bitrix24 OAuth is not configured");
  }

  getAuthorizationUrl(params: CrmAuthorizeParams): string {
    this.assertConfigured();
    const url = new URL(
      "https://" +
        portalHost(params.providerMetadata?.portal) +
        "/oauth/authorize/",
    );
    url.search = new URLSearchParams({
      client_id: this.config.clientId!,
      state: params.state,
    }).toString();
    return url.toString();
  }

  async exchangeCode(params: CrmExchangeParams): Promise<CrmTokenSet> {
    const portal = portalHost(params.providerMetadata?.portal);
    const tokens = await this.token(
      { grant_type: "authorization_code", code: params.code },
      portal,
    );
    if (tokens.providerMetadata?.portal !== portal)
      throw CrmError.auth(
        "Bitrix24 OAuth portal did not match the selected portal",
      );
    return tokens;
  }

  async refreshToken(
    refreshToken: string,
    creds?: CrmCredentials,
  ): Promise<CrmTokenSet> {
    const existingPortal = portalHost(creds?.providerMetadata?.portal);
    const tokens = await this.token(
      { grant_type: "refresh_token", refresh_token: refreshToken },
      existingPortal,
    );
    if (
      !creds?.accountId ||
      tokens.providerMetadata?.memberId !== creds.accountId
    ) {
      throw CrmError.auth("Bitrix24 refresh returned a different account");
    }
    return tokens;
  }

  isRefreshFailureTerminal(error: CrmError) {
    return error.code === "AUTH_REVOKED";
  }

  private async token(
    params: Record<string, string>,
    portal: string,
  ): Promise<CrmTokenSet> {
    this.assertConfigured();
    const response = await this.request<TokenResponse>({
      method: "GET",
      url: TOKEN_URL,
      redirect: "error",
      query: {
        ...params,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
      },
    });
    if (response?.error) throw this.classifyHttpError(400, response);
    if (
      !response?.access_token ||
      !response.refresh_token ||
      !response.expires_in ||
      !Number.isFinite(response.expires_in) ||
      response.expires_in <= 0
    ) {
      throw new CrmError(
        "VALIDATION",
        false,
        "Bitrix24 returned an incomplete token response",
      );
    }
    return {
      accessToken: response.access_token,
      refreshToken: response.refresh_token,
      expiresAt: new Date(Date.now() + response.expires_in * 1000),
      scopes: response.scope?.split(","),
      providerMetadata: {
        portal: response.client_endpoint
          ? endpointHost(response.client_endpoint)
          : portal,
        memberId: accountId(response.member_id),
        ...(response.user_id != null ? { userId: id(response.user_id) } : {}),
      },
    };
  }

  protected classifyHttpError(
    status: number,
    body?: unknown,
    retryAfter?: string | null,
  ): CrmError {
    const code = (body as { error?: string } | undefined)?.error?.toLowerCase();
    if (code === "query_limit_exceeded" || code === "operation_time_limit") {
      return CrmError.fromHttp(
        429,
        undefined,
        retryAfter ?? (code === "operation_time_limit" ? "600" : "2"),
      );
    }
    if (code === "expired_token") return CrmError.fromHttp(401);
    if (
      code === "invalid_grant" ||
      code === "invalid_token" ||
      code === "no_auth_found"
    )
      return CrmError.auth("Bitrix24 authorization expired or was revoked");
    if (code === "not_found" || code === "error_not_found")
      return CrmError.fromHttp(404);
    if (
      status === 403 ||
      code === "insufficient_scope" ||
      code === "payment_required"
    )
      return new CrmError(
        "VALIDATION",
        false,
        "Bitrix24 access or plan restrictions",
      );
    return CrmError.fromHttp(status, undefined, retryAfter);
  }

  private api<T>(
    creds: CrmCredentials,
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<Rest<T>> {
    const portal = portalHost(creds.providerMetadata?.portal);
    return this.withRateLimit(this.redis, portal, RATE_LIMIT, async () => {
      const data = await this.request<Rest<T>>({
        method: "POST",
        url: "https://" + portal + "/rest/" + method,
        publicNetwork: true,
        body: { ...params, auth: creds.accessToken },
      });
      if (data?.error) throw this.classifyHttpError(400, data);
      if (!data || !("result" in data))
        throw new CrmError(
          "TRANSIENT",
          true,
          "Bitrix24 returned an empty response",
        );
      return data;
    });
  }

  async getWorkspaceInfo(creds: CrmCredentials): Promise<CrmWorkspaceInfo> {
    const portal = portalHost(creds.providerMetadata?.portal);
    const memberId = accountId(creds.providerMetadata?.memberId);
    const { result: profile } = await this.api<{ ID: string }>(
      creds,
      "profile",
    );
    return {
      accountId: memberId,
      accountName: portal,
      metadata: { portal, memberId, userId: id(profile.ID) },
    };
  }

  private async userPage(
    creds: CrmCredentials,
    filter: Record<string, unknown> = {},
    start = 0,
  ) {
    return this.api<Member[]>(creds, "user.get", {
      filter: { ACTIVE: true, ...filter },
      start,
    });
  }

  async listMembers(creds: CrmCredentials): Promise<CrmOwnerRef[]> {
    const members: CrmOwnerRef[] = [];
    let start: number | undefined = 0;
    while (start !== undefined) {
      const page: Rest<Member[]> = await this.userPage(creds, {}, start);
      members.push(
        ...page.result.map((member) => ({
          externalId: id(member.ID),
          name:
            [member.NAME, member.LAST_NAME].filter(Boolean).join(" ") || null,
          email: member.EMAIL ?? null,
        })),
      );
      start = page.next;
    }
    return members;
  }

  private async get(
    creds: CrmCredentials,
    type: CrmRecordRef["externalType"],
    externalId: string,
  ): Promise<Entity> {
    const { result } = await this.api<Entity>(
      creds,
      "crm." + entityType(type) + ".get",
      { id: id(externalId) },
    );
    if (!result || id(result.ID) !== externalId)
      throw new CrmError("NOT_FOUND", false, "Bitrix24 record not found");
    return result;
  }

  private async list(
    creds: CrmCredentials,
    type: CrmRecordRef["externalType"],
    start: number,
    filter: Record<string, unknown> = {},
  ) {
    return this.api<Entity[]>(creds, "crm." + entityType(type) + ".list", {
      filter,
      start,
      order: { ID: "ASC" },
      select: type === "person" ? CONTACT_FIELDS : COMPANY_FIELDS,
    });
  }

  private match(
    item: Entity,
    matchedOn: CrmRecordMatch["matchedOn"],
  ): CrmRecordMatch {
    return {
      ...ref(item.ID, "person"),
      displayName: [item.NAME, item.SECOND_NAME, item.LAST_NAME]
        .filter(Boolean)
        .join(" "),
      phoneNumbers: (item.PHONE ?? []).map((value) => value.VALUE),
      emails: (item.EMAIL ?? []).map((value) => value.VALUE),
      matchedOn,
    };
  }

  private person(item: Entity): CrmContactSyncResult {
    const match = this.match(item, "phone_exact");
    return {
      contact: ref(item.ID, "person"),
      displayName: match.displayName,
      phones: match.phoneNumbers,
      emails: match.emails,
      firstName: item.NAME ?? null,
      lastName: item.LAST_NAME ?? null,
      jobTitle: item.POST ?? null,
      owner:
        item.ASSIGNED_BY_ID && item.ASSIGNED_BY_ID !== "0"
          ? { externalId: id(item.ASSIGNED_BY_ID), name: null, email: null }
          : null,
      company:
        item.COMPANY_ID && item.COMPANY_ID !== "0"
          ? ref(item.COMPANY_ID, "company")
          : null,
      customFields: customFields(item),
      raw: item,
    };
  }

  private company(item: Entity): CrmCompanySyncResult {
    const website = item.WEB?.[0]?.VALUE ?? null;
    return {
      company: ref(item.ID, "company"),
      name: item.TITLE ?? "",
      website,
      domain: websiteDomain(website),
      phone: item.PHONE?.[0]?.VALUE ?? null,
      industry: item.INDUSTRY ?? null,
      size: item.EMPLOYEES ?? null,
      customFields: customFields(item),
      raw: item,
    };
  }

  async fetchPerson(creds: CrmCredentials, externalId: string) {
    return this.person(await this.get(creds, "person", externalId));
  }
  async fetchCompany(creds: CrmCredentials, externalId: string) {
    return this.company(await this.get(creds, "company", externalId));
  }

  async listPersons(
    creds: CrmCredentials,
    token?: string | null,
  ): Promise<CrmPagedResult<CrmContactSyncResult>> {
    const page = await this.list(creds, "person", Number(token ?? 0));
    return {
      data: page.result.map((item) => this.person(item)),
      nextPageToken: page.next == null ? null : String(page.next),
    };
  }

  async listCompanies(
    creds: CrmCredentials,
    token?: string | null,
  ): Promise<CrmPagedResult<CrmCompanySyncResult>> {
    const page = await this.list(creds, "company", Number(token ?? 0));
    return {
      data: page.result.map((item) => this.company(item)),
      nextPageToken: page.next == null ? null : String(page.next),
    };
  }

  private async duplicateContacts(
    creds: CrmCredentials,
    type: "PHONE" | "EMAIL",
    key: string,
  ): Promise<Entity[]> {
    const { result } = await this.api<{ CONTACT?: (number | string)[] }>(
      creds,
      "crm.duplicate.findbycomm",
      { entity_type: "CONTACT", type, values: [key] },
    );
    const ids = (result?.CONTACT ?? []).map(id);
    if (!ids.length) return [];
    if (ids.length > PAGE_SIZE)
      throw new CrmError(
        "CONFLICT",
        false,
        "Bitrix24 contact lookup is ambiguous",
      );
    const page = await this.list(creds, "person", 0, { "@ID": ids });
    return page.result.filter((item) => ids.includes(id(item.ID)));
  }

  async searchByPhone(
    creds: CrmCredentials,
    input: string,
    opts?: { limit?: number },
  ) {
    const phone = normalizePhoneE164(input);
    if (!phone) return [];
    return (await this.duplicateContacts(creds, "PHONE", phone))
      .flatMap((item) => {
        const phones = item.PHONE ?? [];
        if (phones.some((entry) => normalizePhoneE164(entry.VALUE) === phone))
          return [this.match(item, "phone_exact")];
        return phones.some((entry) => phoneMatchesSuffix(entry.VALUE, phone))
          ? [this.match(item, "phone_suffix")]
          : [];
      })
      .sort(
        (a, b) =>
          Number(b.matchedOn === "phone_exact") -
          Number(a.matchedOn === "phone_exact"),
      )
      .slice(0, opts?.limit ?? 10);
  }

  async searchByEmail(
    creds: CrmCredentials,
    input: string,
    opts?: { limit?: number },
  ) {
    const email = input.trim().toLowerCase();
    if (!email) return [];
    return (await this.duplicateContacts(creds, "EMAIL", email))
      .filter((item) =>
        item.EMAIL?.some((entry) => entry.VALUE.toLowerCase() === email),
      )
      .slice(0, opts?.limit ?? 10)
      .map((item) => this.match(item, "phone_exact"));
  }

  async searchCompanyByDomain(
    creds: CrmCredentials,
    input: string,
  ): Promise<CrmCompanyMatch[]> {
    const domain = websiteDomain(input);
    if (!domain) return [];
    const page = await this.list(creds, "company", 0, {
      "%=WEB": "%" + domain + "%",
    });
    if (page.next != null)
      throw new CrmError(
        "CONFLICT",
        false,
        "Bitrix24 domain lookup is ambiguous",
      );
    return page.result
      .filter((item) =>
        item.WEB?.some((entry) => websiteDomain(entry.VALUE) === domain),
      )
      .map((item) => ({
        ...ref(item.ID, "company"),
        name: item.TITLE ?? "",
        domain,
        matchedOn: "domain_exact",
      }));
  }

  async upsertPerson(
    creds: CrmCredentials,
    input: CrmPersonInput,
  ): Promise<CrmRecordRef> {
    const phoneMatches = await this.searchByPhone(creds, input.phoneE164);
    const exact = phoneMatches.filter(
      (item) => item.matchedOn === "phone_exact",
    );
    const candidates = exact.length
      ? exact
      : input.email
        ? await this.searchByEmail(creds, input.email)
        : [];
    if (candidates.length > 1 || (!candidates.length && phoneMatches.length))
      throw new CrmError(
        "CONFLICT",
        false,
        "Bitrix24 contact match is ambiguous",
      );
    const phone = [{ VALUE: input.phoneE164, VALUE_TYPE: "WORK" }];
    const email = input.email
      ? [{ VALUE: input.email, VALUE_TYPE: "WORK" }]
      : undefined;
    if (candidates[0]) {
      const existing = await this.get(
        creds,
        "person",
        candidates[0].externalId,
      );
      const fields = {
        ...(!existing.PHONE?.length ? { PHONE: phone } : {}),
        ...(!existing.EMAIL?.length && email ? { EMAIL: email } : {}),
      };
      if (Object.keys(fields).length)
        await this.api(creds, "crm.contact.update", {
          id: id(existing.ID),
          fields,
        });
      return ref(existing.ID, "person");
    }
    const { result } = await this.api<number>(creds, "crm.contact.add", {
      fields: {
        NAME: input.firstName || input.displayName || input.phoneE164,
        LAST_NAME: input.lastName ?? undefined,
        POST: input.jobTitle ?? undefined,
        PHONE: phone,
        EMAIL: email,
        ASSIGNED_BY_ID: input.ownerExternalId
          ? id(input.ownerExternalId)
          : undefined,
      },
    });
    return ref(result, "person");
  }

  async upsertCompany(
    creds: CrmCredentials,
    input: CrmCompanyInput,
  ): Promise<CrmRecordRef> {
    const website =
      safeHttpUrl(input.website) ??
      (input.domain ? safeHttpUrl("https://" + input.domain) : null);
    const domains = website
      ? await this.searchCompanyByDomain(creds, website)
      : [];
    const byName = domains.length
      ? []
      : (await this.list(creds, "company", 0, { "=TITLE": input.name })).result;
    const ids = domains.length
      ? domains.map((item) => item.externalId)
      : byName
          .filter(
            (item) => item.TITLE?.toLowerCase() === input.name.toLowerCase(),
          )
          .map((item) => id(item.ID));
    if (ids.length > 1)
      throw new CrmError(
        "CONFLICT",
        false,
        "Bitrix24 company match is ambiguous",
      );
    const web = website ? [{ VALUE: website, VALUE_TYPE: "WORK" }] : undefined;
    const phone = input.phoneE164
      ? [{ VALUE: input.phoneE164, VALUE_TYPE: "WORK" }]
      : undefined;
    if (ids[0]) {
      const existing = await this.get(creds, "company", ids[0]);
      const fields = {
        ...(!existing.WEB?.length && web ? { WEB: web } : {}),
        ...(!existing.PHONE?.length && phone ? { PHONE: phone } : {}),
      };
      if (Object.keys(fields).length)
        await this.api(creds, "crm.company.update", { id: ids[0], fields });
      return ref(ids[0], "company");
    }
    const { result } = await this.api<number>(creds, "crm.company.add", {
      fields: { TITLE: input.name, WEB: web, PHONE: phone },
    });
    return ref(result, "company");
  }

  private async comment(
    creds: CrmCredentials,
    record: CrmRecordRef,
    text: string,
    key?: string,
    files?: string[][],
  ): Promise<Comment> {
    const entity = {
      ENTITY_TYPE: entityType(record.externalType),
      ENTITY_ID: id(record.externalId),
    };
    if (key) {
      const marker = crmActivityReference(key);
      for (let start = 0, page = 0; page < MAX_PAGES; page++) {
        const response = await this.api<Comment[]>(
          creds,
          "crm.timeline.comment.list",
          { order: { ID: "DESC" }, filter: entity, start },
        );
        const existing = response.result.find((item) =>
          item.COMMENT?.includes(marker),
        );
        if (existing) return existing;
        if (response.next == null) break;
        if (page === MAX_PAGES - 1)
          throw new CrmError(
            "CONFLICT",
            false,
            "Bitrix24 comment lookup exceeded the reconciliation limit",
          );
        start = response.next;
      }
    }
    const body = noteBody(text, key);
    const { result } = await this.api<number>(
      creds,
      "crm.timeline.comment.add",
      { fields: { ...entity, COMMENT: body, FILES: files } },
    );
    return { ID: id(result), COMMENT: body };
  }

  async addNote(creds: CrmCredentials, input: CrmNoteInput) {
    const record = ref(input.recordId, input.recordType);
    const comment = await this.comment(
      creds,
      record,
      [input.title, input.body].filter(Boolean).join("\n\n"),
      input.idempotencyKey,
    );
    return ref(comment.ID, record.externalType);
  }

  private activityOwner(record: CrmRecordRef) {
    return {
      OWNER_TYPE_ID: classId(record.externalType),
      OWNER_ID: id(record.externalId),
    };
  }

  private async currentActivity(
    creds: CrmCredentials,
    record: CrmRecordRef,
    key: string,
  ): Promise<Activity | undefined> {
    const { result } = await this.api<Activity[]>(creds, "crm.activity.list", {
      filter: {
        ...this.activityOwner(record),
        "=ORIGINATOR_ID": "ringee",
        "=ORIGIN_ID": crmActivityReference(key),
      },
      select: ["ID", "DESCRIPTION"],
    });
    return result[0];
  }

  private communication(record: CrmRecordRef, value: string) {
    return [
      {
        VALUE: value,
        ENTITY_TYPE_ID: classId(record.externalType),
        ENTITY_ID: id(record.externalId),
      },
    ];
  }

  async logCall(
    creds: CrmCredentials,
    input: CrmCallLogInput,
  ): Promise<CrmCallLogResult> {
    const records = [...input.linkedRecords];
    if (!records.length && input.needsPersonCreation)
      records.push(
        await this.upsertPerson(creds, {
          ...input.needsPersonCreation,
          ownerExternalId: input.ownerExternalId,
        }),
      );
    const record = target(records);
    const existing = await this.currentActivity(
      creds,
      record,
      input.idempotencyKey,
    );
    if (existing) return { record, activityId: id(existing.ID) };
    const number = input.direction === "inbound" ? input.from : input.to;
    const body = [
      input.startedAt.toISOString(),
      input.from,
      input.to,
      input.outcomeLabel,
      input.dispositionName,
      safeHttpUrl(input.meetingUrl),
      input.notes,
      input.summary,
      safeHttpUrl(input.recordingUrl),
      input.transcript,
    ]
      .filter(Boolean)
      .join("\n\n");
    if (!number) {
      const comment = await this.comment(
        creds,
        record,
        body,
        input.idempotencyKey,
      );
      return {
        record,
        activityId: id(comment.ID),
        dispositionApplied:
          comment.COMMENT === noteBody(body, input.idempotencyKey),
      };
    }
    const { result } = await this.api<number>(creds, "crm.activity.add", {
      fields: {
        ...this.activityOwner(record),
        TYPE_ID: 2,
        DIRECTION: input.direction === "inbound" ? 1 : 2,
        COMPLETED: "Y",
        SUBJECT: "Ringee " + input.direction + " call",
        START_TIME: input.startedAt.toISOString(),
        END_TIME: (input.endedAt ?? input.startedAt).toISOString(),
        DESCRIPTION: noteBody(body, input.idempotencyKey),
        DESCRIPTION_TYPE: 1,
        RESPONSIBLE_ID: id(
          input.ownerExternalId ?? creds.providerMetadata?.userId,
        ),
        COMMUNICATIONS: this.communication(record, number),
        ORIGINATOR_ID: "ringee",
        ORIGIN_ID: crmActivityReference(input.idempotencyKey),
      },
    });
    return { record, activityId: id(result), dispositionApplied: true };
  }

  async upsertMeeting(
    creds: CrmCredentials,
    input: CrmMeetingInput,
  ): Promise<CrmMeetingSyncResult> {
    const record = target(input.linkedRecords);
    const existing = await this.currentActivity(
      creds,
      record,
      input.idempotencyKey,
    );
    const data = await this.get(creds, record.externalType, record.externalId);
    const comm = data.EMAIL?.[0]?.VALUE ?? data.PHONE?.[0]?.VALUE;
    const body = [
      input.title,
      input.description,
      input.startAt.toISOString(),
      input.endAt.toISOString(),
      safeHttpUrl(input.meetingUrl),
    ]
      .filter(Boolean)
      .join("\n\n");
    if (!comm && !existing) {
      const comment = await this.comment(
        creds,
        record,
        body,
        input.idempotencyKey,
      );
      return {
        ref: ref(comment.ID, record.externalType),
        syncMode: "bitrix24_comment",
      };
    }
    const fields = {
      SUBJECT: input.title,
      START_TIME: input.startAt.toISOString(),
      END_TIME: input.endAt.toISOString(),
      DESCRIPTION: noteBody(body, input.idempotencyKey),
      DESCRIPTION_TYPE: 1,
    };
    if (existing) {
      await this.api(creds, "crm.activity.update", {
        id: id(existing.ID),
        fields,
      });
      return {
        ref: ref(existing.ID, record.externalType),
        syncMode: "bitrix24_activity",
      };
    }
    const { result } = await this.api<number>(creds, "crm.activity.add", {
      fields: {
        ...fields,
        ...this.activityOwner(record),
        TYPE_ID: 1,
        COMPLETED: "N",
        RESPONSIBLE_ID: id(creds.providerMetadata?.userId),
        COMMUNICATIONS: this.communication(record, comm!),
        ORIGINATOR_ID: "ringee",
        ORIGIN_ID: crmActivityReference(input.idempotencyKey),
      },
    });
    return {
      ref: ref(result, record.externalType),
      syncMode: "bitrix24_activity",
    };
  }

  async createTask(
    creds: CrmCredentials,
    input: CrmTaskInput,
  ): Promise<CrmRecordRef> {
    const record = target(input.linkedRecords);
    const body = noteBody(input.body || input.title, input.idempotencyKey);
    if (input.idempotencyKey) {
      const marker = crmActivityReference(input.idempotencyKey);
      const { result } = await this.api<Activity[]>(
        creds,
        "crm.activity.list",
        {
          filter: { ...this.activityOwner(record), "%DESCRIPTION": marker },
          select: ["ID", "DESCRIPTION"],
        },
      );
      const existing = result.find((task) =>
        task.DESCRIPTION?.includes(marker),
      );
      if (existing) return ref(existing.ID, record.externalType);
    }
    const email = input.assigneeEmail?.trim().toLowerCase();
    const candidates = email
      ? (await this.userPage(creds, { EMAIL: email })).result.filter(
          (user) => user.EMAIL?.toLowerCase() === email,
        )
      : [];
    const { result } = await this.api<{ id: number }>(
      creds,
      "crm.activity.todo.add",
      {
        ownerTypeId: classId(record.externalType),
        ownerId: Number(id(record.externalId)),
        title: input.title,
        description: body,
        deadline: (input.dueAt ?? new Date()).toISOString(),
        responsibleId:
          candidates.length === 1
            ? Number(id(candidates[0].ID))
            : Number(id(creds.providerMetadata?.userId)),
      },
    );
    return ref(result.id, record.externalType);
  }

  async uploadRecording(
    creds: CrmCredentials,
    input: CrmRecordingUploadInput,
  ): Promise<CrmRecordingUploadResult> {
    if (input.fileBuffer.length > MAX_ATTACHMENT_BYTES)
      throw new CrmError(
        "VALIDATION",
        false,
        "Bitrix24 recording exceeds the supported attachment size",
      );
    const record = target(input.linkedRecords);
    const extension = /\.[a-z0-9]{1,8}$/i.exec(input.fileName)?.[0] ?? ".mp3";
    const filename =
      crmActivityReference(input.idempotencyKey).replace(/ /g, "-") + extension;
    const comment = await this.comment(
      creds,
      record,
      "Ringee recording",
      input.idempotencyKey,
      [[filename, input.fileBuffer.toString("base64")]],
    );
    return {
      ref: record,
      externalFileId: comment.FILES?.[0] ? id(comment.FILES[0].ID) : null,
      syncMode: "file_upload",
    };
  }
}
