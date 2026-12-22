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
import { safeHttpUrl } from "../../html";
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

const DC = {
  us: { accounts: "accounts.zoho.com", api: "zohoapis.com" },
  eu: { accounts: "accounts.zoho.eu", api: "zohoapis.eu" },
  au: { accounts: "accounts.zoho.com.au", api: "zohoapis.com.au" },
  in: { accounts: "accounts.zoho.in", api: "zohoapis.in" },
  cn: { accounts: "accounts.zoho.com.cn", api: "zohoapis.com.cn" },
  jp: { accounts: "accounts.zoho.jp", api: "zohoapis.jp" },
  ca: { accounts: "accounts.zohocloud.ca", api: "zohoapis.ca" },
} as const;
type Region = keyof typeof DC;
type Module = "Contacts" | "Accounts" | "Calls" | "Events" | "Tasks" | "Notes";
type RecordData = { id: string } & Record<string, unknown>;
type Page<T> = {
  data?: T[];
  info?: { more_records?: boolean; next_page_token?: string | null };
};
type WriteResult = {
  data: Array<{ status: string; code: string; details?: { id?: string } }>;
};
const SCOPES = [
  "ZohoSearch.securesearch.READ",
  "ZohoCRM.org.READ",
  "ZohoCRM.users.READ",
  "ZohoCRM.settings.fields.READ",
  "ZohoCRM.settings.custom_views.READ",
  ...[
    "contacts",
    "accounts",
    "calls",
    "events",
    "tasks",
    "notes",
    "attachments",
  ].flatMap((module) =>
    ["READ", "CREATE", "UPDATE"]
      .filter((operation) => operation !== "UPDATE" || module !== "attachments")
      .map((operation) => `ZohoCRM.modules.${module}.${operation}`),
  ),
];
const PERSON_FIELDS =
  "First_Name,Last_Name,Full_Name,Phone,Mobile,Email,Secondary_Email,Title,Account_Name,Owner";
const COMPANY_FIELDS = "Account_Name,Website,Industry,Employees,Phone";
const NOTE_LIMIT = 10_000;
const RATE_WINDOW = { seconds: 1, requests: 5 };

function region(value: unknown): Region {
  if (
    typeof value !== "string" ||
    !Object.prototype.hasOwnProperty.call(DC, value)
  )
    throw new CrmError("VALIDATION", false, "unsupported Zoho data center");
  return value as Region;
}

function zohoOrigin(value: unknown, dc: Region): string {
  const suffix = DC[dc].api;
  const allowed = ["www", "sandbox", "developer"].map(
    (subdomain) => `https://${subdomain}.${suffix}`,
  );
  if (typeof value !== "string" || !allowed.includes(value))
    throw CrmError.auth("Zoho API domain did not match the data center");
  return value;
}

function id(value: unknown): string {
  if (typeof value !== "string" || !/^\d{1,24}$/.test(value))
    throw new CrmError("VALIDATION", false, "invalid Zoho CRM record id");
  return value;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function lookup(
  value: unknown,
): { id: string; name: string | null; email: string | null } | null {
  if (!value || typeof value !== "object" || !("id" in value)) return null;
  const item = value as RecordData;
  return { id: id(item.id), name: text(item.name), email: text(item.email) };
}

function phones(item: RecordData): string[] {
  return [text(item.Phone), text(item.Mobile)].filter(
    (value): value is string => !!value,
  );
}
function emails(item: RecordData): string[] {
  return [text(item.Email), text(item.Secondary_Email)].filter(
    (value): value is string => !!value,
  );
}

function websiteDomain(value: string | null | undefined): string | null {
  if (!value) return null;
  const website = safeHttpUrl(
    value.includes("://") ? value : `https://${value.trim()}`,
  );
  return website ? new URL(website).hostname.replace(/^www\./, "") : null;
}

function target(records: CrmRecordRef[]) {
  const record =
    records.find((item) => item.externalType === "person") ??
    records.find((item) => item.externalType === "company");
  if (!record)
    throw new CrmError(
      "VALIDATION",
      false,
      "Zoho activity requires a linked contact or account",
    );
  const externalId = id(record.externalId);
  return {
    record,
    externalId,
    module: record.externalType === "person" ? "Contacts" : "Accounts",
  };
}

function associations(records: CrmRecordRef[]) {
  const person = records.find((record) => record.externalType === "person");
  const company = records.find((record) => record.externalType === "company");
  return {
    Who_Id: person ? { id: id(person.externalId) } : undefined,
    What_Id: company ? { id: id(company.externalId) } : undefined,
    $se_module: company ? "Accounts" : undefined,
  };
}

function criterion(field: string, value: string): string {
  return `(${field}:equals:${value.replace(/[\\(),]/g, "\\$&")})`;
}

function subject(title: string, key?: string) {
  const suffix = key ? ` · ${crmActivityReference(key)}` : "";
  return title.trim().slice(0, 160 - suffix.length) + suffix;
}

export class ZohoProvider extends AbstractCrmProvider {
  readonly type = "zoho" as const;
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
    maxNoteLength: NOTE_LIMIT,
    rateLimit: { requestsPerMinute: 300, burst: 5 },
  };

  constructor(
    private readonly config: {
      clientId?: string;
      clientSecret?: string;
      regionalSecrets: Partial<Record<Region, string>>;
      authorizationRegion: string;
    },
    private readonly redis: Pick<RedisService, "getOrSet"> & CrmRateLimitCache,
  ) {
    super();
  }

  getAuthorizationUrl(params: CrmAuthorizeParams): string {
    const dc = region(this.config.authorizationRegion);
    this.clientSecret(dc);
    const url = new URL(`https://${DC[dc].accounts}/oauth/v2/auth`);
    url.search = new URLSearchParams({
      client_id: this.config.clientId!,
      response_type: "code",
      access_type: "offline",
      prompt: "consent",
      scope: SCOPES.join(","),
      redirect_uri: params.redirectUri,
      state: params.state,
    }).toString();
    return url.toString();
  }

  exchangeCode(params: CrmExchangeParams): Promise<CrmTokenSet> {
    const dc = region(
      params.providerMetadata?.location ?? this.config.authorizationRegion,
    );
    return this.token(dc, {
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: params.redirectUri,
    });
  }

  refreshToken(
    refreshToken: string,
    credentials?: CrmCredentials,
  ): Promise<CrmTokenSet> {
    const dc = region(credentials?.providerMetadata?.region);
    return this.token(dc, {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
  }

  private clientSecret(dc: Region): string {
    const secret = this.config.regionalSecrets[dc] || this.config.clientSecret;
    if (!this.config.clientId || !secret)
      throw new ServiceUnavailableException(
        "Zoho CRM OAuth is not configured for this data center",
      );
    return secret;
  }

  private async token(
    dc: Region,
    fields: Record<string, string>,
  ): Promise<CrmTokenSet> {
    const data = await this.request<{
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      api_domain?: string;
      error?: string;
    }>({
      url: `https://${DC[dc].accounts}/oauth/v2/token`,
      method: "POST",
      redirect: "error",
      body: new URLSearchParams({
        client_id: this.config.clientId!,
        client_secret: this.clientSecret(dc),
        ...fields,
      }),
    });
    if (data.error === "invalid_code" && fields.grant_type === "refresh_token")
      throw CrmError.auth("Zoho refresh token was rejected");
    if (!data.access_token || !data.expires_in || !data.api_domain)
      throw new CrmError(
        "VALIDATION",
        false,
        "Zoho OAuth token exchange was rejected",
      );
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: new Date(Date.now() + data.expires_in * 1000),
      providerMetadata: {
        region: dc,
        apiOrigin: zohoOrigin(data.api_domain, dc),
      },
    };
  }

  isRefreshFailureTerminal(error: CrmError): boolean {
    return error.code === "AUTH_REVOKED";
  }

  protected classifyHttpError(
    status: number,
    body?: unknown,
    retryAfter?: string | null,
  ): CrmError {
    const { code } = (body ?? {}) as { code?: string };
    if (status === 403 || code === "OAUTH_SCOPE_MISMATCH")
      return new CrmError("VALIDATION", false, "Zoho CRM permission denied");
    if (code === "TOO_MANY_REQUESTS")
      return CrmError.fromHttp(429, undefined, retryAfter ?? "30");
    return CrmError.fromHttp(status, undefined, retryAfter);
  }

  private origin(creds: CrmCredentials): string {
    return zohoOrigin(
      creds.providerMetadata?.apiOrigin,
      region(creds.providerMetadata?.region),
    );
  }

  private headers(creds: CrmCredentials) {
    return { Authorization: `Zoho-oauthtoken ${creds.accessToken}` };
  }

  private api<T>(
    creds: CrmCredentials,
    method: CrmHttpRequest["method"],
    path: string,
    query?: CrmHttpRequest["query"],
    body?: unknown,
  ): Promise<T> {
    const origin = this.origin(creds);
    return this.withRateLimit(
      this.redis,
      `${origin}:${creds.accountId}`,
      RATE_WINDOW,
      () =>
        this.request<T>({
          method,
          body,
          query,
          url: `${origin}/crm/v8/${path}`,
          headers: this.headers(creds),
          redirect: "error",
        }),
    );
  }

  async getWorkspaceInfo(creds: CrmCredentials): Promise<CrmWorkspaceInfo> {
    const { org } = await this.api<{
      org: { id: string; company_name?: string }[];
    }>(creds, "GET", "org");
    const account = org?.[0];
    if (!account || org.length !== 1)
      throw CrmError.auth("Zoho OAuth did not return one CRM organization");
    return {
      accountId: id(account.id),
      accountName: account.company_name ?? null,
      metadata: creds.providerMetadata,
    };
  }

  async listMembers(creds: CrmCredentials): Promise<CrmOwnerRef[]> {
    const result: CrmOwnerRef[] = [];
    for (let page = 1; page <= 10; page++) {
      const response = await this.api<{
        users: Array<{ id: string; full_name: string; email: string }>;
        info?: { more_records: boolean };
      }>(creds, "GET", "users", { type: "ActiveUsers", per_page: 200, page });
      result.push(
        ...(response?.users ?? []).map((user) => ({
          externalId: id(user.id),
          name: user.full_name ?? null,
          email: user.email ?? null,
        })),
      );
      if (!response?.info?.more_records) break;
    }
    return result;
  }

  async listLists(creds: CrmCredentials): Promise<CrmListRef[]> {
    const { custom_views } = await this.api<{
      custom_views: Array<{ id: string; display_value: string }>;
    }>(creds, "GET", "settings/custom_views", { module: "Contacts" });
    return (custom_views ?? []).map((view) => ({
      externalId: id(view.id),
      name: view.display_value,
    }));
  }

  private async getRecord(
    creds: CrmCredentials,
    module: Module,
    value: string,
  ): Promise<RecordData> {
    const result = await this.api<Page<RecordData>>(
      creds,
      "GET",
      `${module}/${id(value)}`,
    );
    const record = result?.data?.[0];
    if (!record || id(record.id) !== id(value))
      throw new CrmError("NOT_FOUND", false, "Zoho CRM record not found");
    return record;
  }

  private async search(
    creds: CrmCredentials,
    module: Module,
    fields: string,
    params: CrmHttpRequest["query"],
  ): Promise<RecordData[]> {
    const response = await this.api<Page<RecordData>>(
      creds,
      "GET",
      `${module}/search`,
      { ...params, fields, per_page: 30 },
    );
    return response?.data ?? [];
  }

  private contactMatch(
    item: RecordData,
    matchedOn: CrmRecordMatch["matchedOn"],
  ): CrmRecordMatch {
    return {
      externalId: id(item.id),
      externalType: "person",
      displayName: text(item.Full_Name) ?? text(item.Last_Name) ?? "",
      phoneNumbers: phones(item),
      emails: emails(item),
      matchedOn,
    };
  }

  async searchByPhone(
    creds: CrmCredentials,
    value: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]> {
    const phone = normalizePhoneE164(value);
    if (!phone) return [];
    const results = new Map<string, CrmRecordMatch>();
    const terms = [phone, phoneNationalNumber(phone)].filter(
      (term): term is string => !!term,
    );
    for (const term of new Set(terms)) {
      for (const item of await this.search(creds, "Contacts", PERSON_FIELDS, {
        phone: term,
      })) {
        const numbers = phones(item);
        const exact = numbers.some(
          (number) => normalizePhoneE164(number) === phone,
        );
        if (
          exact ||
          numbers.some((number) => phoneMatchesSuffix(number, phone))
        )
          results.set(
            item.id,
            this.contactMatch(item, exact ? "phone_exact" : "phone_suffix"),
          );
      }
    }
    return [...results.values()]
      .sort(
        (a, b) =>
          Number(b.matchedOn === "phone_exact") -
          Number(a.matchedOn === "phone_exact"),
      )
      .slice(0, opts?.limit ?? 10);
  }

  async searchByEmail(
    creds: CrmCredentials,
    email: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return [];
    const items = await this.search(creds, "Contacts", PERSON_FIELDS, {
      email: normalized,
    });
    return items
      .filter((item) =>
        emails(item).some((value) => value.toLowerCase() === normalized),
      )
      .slice(0, opts?.limit ?? 10)
      .map((item) => this.contactMatch(item, "phone_exact"));
  }

  async searchCompanyByDomain(
    creds: CrmCredentials,
    value: string,
  ): Promise<CrmCompanyMatch[]> {
    const domain = websiteDomain(value);
    if (!domain) return [];
    const items = await this.search(creds, "Accounts", COMPANY_FIELDS, {
      criteria: criterion("Website", domain),
    });
    return items
      .filter((item) => websiteDomain(text(item.Website)) === domain)
      .map((item) => ({
        externalId: id(item.id),
        externalType: "company",
        name: text(item.Account_Name) ?? "",
        domain,
        matchedOn: "domain_exact",
      }));
  }

  private async campaignField(
    creds: CrmCredentials,
  ): Promise<{ code: string; label: string } | null> {
    return this.redis.getOrSet(
      `crm:zoho:campaign-field:${creds.connectionId}`,
      async () => {
        const { fields } = await this.api<{
          fields: Array<{ api_name: string; field_label: string }>;
        }>(creds, "GET", "settings/fields", { module: "Contacts" });
        const field = fields.find(
          (item) =>
            /^[\da-zA-Z_]{1,100}$/.test(item.api_name) &&
            readCrmCampaignField({ [item.field_label]: item.api_name }),
        );
        return field
          ? { code: field.api_name, label: field.field_label }
          : null;
      },
      300_000,
    );
  }

  private personView(
    item: RecordData,
    field?: { code: string; label: string } | null,
  ): CrmContactSyncResult {
    const owner = lookup(item.Owner);
    const account = lookup(item.Account_Name);
    return {
      contact: { externalId: id(item.id), externalType: "person" },
      phones: phones(item),
      emails: emails(item),
      firstName: text(item.First_Name),
      lastName: text(item.Last_Name),
      displayName: text(item.Full_Name),
      jobTitle: text(item.Title),
      owner: owner
        ? { externalId: owner.id, email: owner.email, name: owner.name }
        : null,
      company: account
        ? { externalId: account.id, externalType: "company" }
        : null,
      customFields: field ? { [field.label]: item[field.code] } : {},
      raw: item,
    };
  }

  private companyView(item: RecordData): CrmCompanySyncResult {
    return {
      company: { externalId: id(item.id), externalType: "company" },
      name: text(item.Account_Name) ?? "",
      phone: text(item.Phone),
      website: text(item.Website),
      domain: websiteDomain(text(item.Website)),
      industry: text(item.Industry),
      size:
        typeof item.Employees === "number"
          ? String(item.Employees)
          : text(item.Employees),
      customFields: {},
      raw: item,
    };
  }

  async fetchPerson(creds: CrmCredentials, externalId: string) {
    return this.personView(
      await this.getRecord(creds, "Contacts", externalId),
      await this.campaignField(creds),
    );
  }
  async fetchCompany(creds: CrmCredentials, externalId: string) {
    return this.companyView(
      await this.getRecord(creds, "Accounts", externalId),
    );
  }

  private async list(
    creds: CrmCredentials,
    module: "Contacts" | "Accounts",
    fields: string,
    token?: string | null,
    limit = 200,
  ): Promise<CrmPagedResult<RecordData>> {
    const page = await this.api<Page<RecordData>>(creds, "GET", module, {
      fields,
      per_page: Math.min(limit, 200),
      page_token: token ?? undefined,
    });
    return {
      data: page?.data ?? [],
      nextPageToken: page?.info?.more_records
        ? (page.info.next_page_token ?? null)
        : null,
    };
  }

  async listPersons(
    creds: CrmCredentials,
    token?: string | null,
    limit?: number,
  ): Promise<CrmPagedResult<CrmContactSyncResult>> {
    const field = await this.campaignField(creds);
    const page = await this.list(
      creds,
      "Contacts",
      [PERSON_FIELDS, field?.code].filter(Boolean).join(","),
      token,
      limit,
    );
    return {
      data: page.data.map((item) => this.personView(item, field)),
      nextPageToken: page.nextPageToken,
    };
  }

  async listCompanies(
    creds: CrmCredentials,
    token?: string | null,
    limit?: number,
  ): Promise<CrmPagedResult<CrmCompanySyncResult>> {
    const page = await this.list(
      creds,
      "Accounts",
      COMPANY_FIELDS,
      token,
      limit,
    );
    return {
      data: page.data.map((item) => this.companyView(item)),
      nextPageToken: page.nextPageToken,
    };
  }

  private async write(
    creds: CrmCredentials,
    path: string,
    body: Record<string, unknown>,
    existingId?: string,
  ): Promise<string> {
    const result = await this.api<WriteResult>(
      creds,
      existingId ? "PUT" : "POST",
      existingId ? `${path}/${id(existingId)}` : path,
      undefined,
      { data: [body], trigger: [] },
    );
    const item = result?.data?.[0];
    if (
      item?.code === "DUPLICATE_DATA" &&
      item.details?.id &&
      (path === "Contacts" || path === "Accounts")
    )
      return id(item.details.id);
    if (item?.status !== "success" || !item.details?.id)
      throw new CrmError(
        "VALIDATION",
        false,
        "Zoho rejected the CRM record write",
      );
    return id(item.details.id);
  }

  async upsertPerson(
    creds: CrmCredentials,
    input: CrmPersonInput,
  ): Promise<CrmRecordRef> {
    const candidates = await this.searchByPhone(creds, input.phoneE164);
    const exact = candidates.filter((item) => item.matchedOn === "phone_exact");
    const matches = exact.length
      ? exact
      : input.email
        ? await this.searchByEmail(creds, input.email)
        : [];
    if (matches.length > 1 || (!matches.length && candidates.length))
      throw new CrmError("CONFLICT", false, "Zoho contact match is ambiguous");
    const data = {
      First_Name: input.firstName,
      Last_Name: input.lastName || input.displayName || input.phoneE164,
      Email: input.email,
      Phone: input.phoneE164,
      Title: input.jobTitle,
      Mailing_City: input.city,
      Mailing_State: input.region,
      Mailing_Zip: input.postalCode,
      Mailing_Country: input.country,
    };
    if (matches[0]) {
      const record = await this.getRecord(
        creds,
        "Contacts",
        matches[0].externalId,
      );
      const patch = Object.fromEntries(
        Object.entries(data).filter(([key, value]) => value && !record[key]),
      );
      if (Object.keys(patch).length)
        await this.write(creds, "Contacts", patch, record.id);
      return { externalId: record.id, externalType: "person" };
    }
    const create = Object.fromEntries(
      Object.entries(data).filter(([, value]) => value),
    );
    const externalId = await this.write(creds, "Contacts", {
      ...create,
      Owner: input.ownerExternalId
        ? { id: id(input.ownerExternalId) }
        : undefined,
    });
    return { externalId, externalType: "person" };
  }

  async upsertCompany(
    creds: CrmCredentials,
    input: CrmCompanyInput,
  ): Promise<CrmRecordRef> {
    const domain = websiteDomain(input.website ?? input.domain);
    const identified = domain
      ? await this.searchCompanyByDomain(creds, domain)
      : [];
    const matches = identified.length
      ? identified.map((item) => item.externalId)
      : (
          await this.search(creds, "Accounts", COMPANY_FIELDS, {
            criteria: criterion("Account_Name", input.name),
          })
        )
          .filter(
            (item) =>
              text(item.Account_Name)?.toLowerCase() ===
              input.name.toLowerCase(),
          )
          .map((item) => item.id);
    if (matches.length > 1)
      throw new CrmError("CONFLICT", false, "Zoho account match is ambiguous");
    const data = {
      Account_Name: input.name,
      Website:
        safeHttpUrl(input.website) ??
        (domain ? `https://${domain}` : undefined),
      Phone: input.phoneE164 ?? undefined,
    };
    if (matches[0]) {
      const existing = await this.getRecord(creds, "Accounts", matches[0]);
      const patch = Object.fromEntries(
        Object.entries(data).filter(([key, value]) => value && !existing[key]),
      );
      if (Object.keys(patch).length)
        await this.write(creds, "Accounts", patch, existing.id);
      return { externalId: existing.id, externalType: "company" };
    }
    return {
      externalId: await this.write(creds, "Accounts", data),
      externalType: "company",
    };
  }

  private async existingActivity(
    creds: CrmCredentials,
    module: Module,
    field: string,
    title: string,
  ): Promise<RecordData | undefined> {
    const items = await this.search(creds, module, field, {
      criteria: criterion(field, title),
    });
    return items.find((item) => item[field] === title);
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
    const { record } = target(records);
    const title = subject(
      input.direction === "inbound"
        ? "Ringee inbound call"
        : "Ringee outbound call",
      input.idempotencyKey,
    );
    const prior = await this.existingActivity(creds, "Calls", "Subject", title);
    if (prior) return { record, activityId: id(prior.id) };
    const seconds = Math.max(1, Math.round(input.durationSeconds ?? 0));
    const duration = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
    const activityId = await this.write(creds, "Calls", {
      ...associations(records),
      Subject: title,
      Call_Type: input.direction === "inbound" ? "Inbound" : "Outbound",
      Call_Start_Time: input.startedAt.toISOString(),
      Call_Duration: duration,
      Owner: input.ownerExternalId
        ? { id: id(input.ownerExternalId) }
        : undefined,
      Description: [
        input.from && `From: ${input.from}`,
        input.to && `To: ${input.to}`,
        input.outcomeLabel,
        input.dispositionName,
        safeHttpUrl(input.meetingUrl),
        input.notes,
        input.summary,
        safeHttpUrl(input.recordingUrl),
        input.transcript,
      ]
        .filter(Boolean)
        .join("\n\n")
        .slice(0, NOTE_LIMIT),
    });
    return { record, activityId, dispositionApplied: true };
  }

  async addNote(
    creds: CrmCredentials,
    input: CrmNoteInput,
  ): Promise<CrmRecordRef> {
    const linked = target([
      { externalId: input.recordId, externalType: input.recordType },
    ]);
    const title = subject(input.title || "Ringee note", input.idempotencyKey);
    const path = `${linked.module}/${linked.externalId}/Notes`;
    if (input.idempotencyKey) {
      const result = await this.api<Page<RecordData>>(creds, "GET", path, {
        fields: "Note_Title",
        per_page: 200,
      });
      const existing = result?.data?.find((item) => item.Note_Title === title);
      if (existing)
        return {
          externalId: id(existing.id),
          externalType: linked.record.externalType,
        };
      if (result?.info?.more_records)
        throw new CrmError(
          "CONFLICT",
          false,
          "Zoho note lookup exceeded the reconciliation limit",
        );
    }
    const externalId = await this.write(creds, path, {
      Note_Title: title,
      Note_Content: input.body.slice(0, NOTE_LIMIT),
    });
    return { externalId, externalType: linked.record.externalType };
  }

  async createTask(
    creds: CrmCredentials,
    input: CrmTaskInput,
  ): Promise<CrmRecordRef> {
    const linked = target(input.linkedRecords);
    const title = subject(input.title, input.idempotencyKey);
    const existing = input.idempotencyKey
      ? await this.existingActivity(creds, "Tasks", "Subject", title)
      : undefined;
    if (existing)
      return {
        externalId: id(existing.id),
        externalType: linked.record.externalType,
      };
    const email = input.assigneeEmail?.toLowerCase();
    const owner =
      email &&
      (await this.listMembers(creds)).find(
        (item) => item.email?.toLowerCase() === email,
      );
    const externalId = await this.write(creds, "Tasks", {
      ...associations(input.linkedRecords),
      Subject: title,
      Description: input.body?.slice(0, NOTE_LIMIT),
      Due_Date: input.dueAt?.toISOString().slice(0, 10),
      Owner: owner ? { id: id(owner.externalId) } : undefined,
      Send_Notification_Email: false,
    });
    return { externalId, externalType: linked.record.externalType };
  }

  async upsertMeeting(
    creds: CrmCredentials,
    input: CrmMeetingInput,
  ): Promise<CrmMeetingSyncResult> {
    const linked = target(input.linkedRecords);
    const title = subject(input.title, input.idempotencyKey);
    const existing = await this.existingActivity(
      creds,
      "Events",
      "Event_Title",
      title,
    );
    const externalId = await this.write(
      creds,
      "Events",
      {
        ...associations(input.linkedRecords),
        Event_Title: title,
        Start_DateTime: input.startAt.toISOString(),
        End_DateTime: input.endAt.toISOString(),
        Description: [
          input.description,
          safeHttpUrl(input.meetingUrl),
          safeHttpUrl(input.ringeeMeetingUrl),
        ]
          .filter(Boolean)
          .join("\n\n")
          .slice(0, NOTE_LIMIT),
        send_notification: false,
      },
      existing?.id,
    );
    return {
      ref: { externalId, externalType: linked.record.externalType },
      syncMode: "zoho_event",
    };
  }

  async uploadRecording(
    creds: CrmCredentials,
    input: CrmRecordingUploadInput,
  ): Promise<CrmRecordingUploadResult> {
    const linked = target(input.linkedRecords);
    const path = `${linked.module}/${linked.externalId}/Attachments`;
    const name = `${crmActivityReference(input.idempotencyKey).replace(/ /g, "-")}.mp3`;
    const attachments = await this.api<Page<RecordData>>(creds, "GET", path, {
      fields: "id,File_Name",
      per_page: 200,
    });
    const existing = attachments?.data?.find((item) => item.File_Name === name);
    if (existing)
      return {
        ref: linked.record,
        externalFileId: id(existing.id),
        syncMode: "file_upload",
      };
    if (attachments?.info?.more_records)
      throw new CrmError(
        "CONFLICT",
        false,
        "Zoho attachment lookup exceeded the reconciliation limit",
      );
    const form = new FormData();
    form.set(
      "file",
      new Blob([Uint8Array.from(input.fileBuffer)], {
        type: input.fileMimeType,
      }),
      name,
    );
    const origin = this.origin(creds);
    const upload = await this.withRateLimit(
      this.redis,
      `${origin}:${creds.accountId}`,
      RATE_WINDOW,
      () =>
        this.requestMultipart<WriteResult>({
          method: "POST",
          url: `${origin}/crm/v8/${path}`,
          formData: form,
          headers: this.headers(creds),
          redirect: "error",
        }),
    );
    const item = upload?.data?.[0];
    if (item?.status !== "success")
      throw new CrmError(
        "VALIDATION",
        false,
        "Zoho rejected the recording attachment",
      );
    return {
      ref: linked.record,
      externalFileId: id(item.details?.id),
      syncMode: "file_upload",
    };
  }
}
