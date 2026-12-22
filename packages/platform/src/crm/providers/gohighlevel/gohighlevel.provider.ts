import { ServiceUnavailableException } from "@nestjs/common";
import type { RedisService } from "../../../redis/redis.service";
import {
  AbstractCrmProvider,
  type CrmHttpRequest,
  type CrmRateLimitCache,
} from "../../abstract-provider";
import { crmActivityReference } from "../../activity-reference";
import { CrmError } from "../../errors";
import { fitWithin, markdownToHtml, safeHttpUrl } from "../../html";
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
  CrmMeetingInput,
  CrmMeetingSyncResult,
  CrmNoteInput,
  CrmOwnerRef,
  CrmPagedResult,
  CrmPersonInput,
  CrmRecordMatch,
  CrmRecordRef,
  CrmTaskInput,
  CrmTokenSet,
  CrmWorkspaceInfo,
} from "../../types";

const API = "https://services.leadconnectorhq.com";
const AUTHORIZE = "https://marketplace.gohighlevel.com/oauth/chooselocation";
const VERSION = "v3";
const RATE_WINDOW = { requests: 100, seconds: 10 };
const PAGE_SIZE = 100;
const MAX_BUSINESS_LOOKUP_PAGES = 30;
const NOTE_LIMIT = 10_000;

type Cursor = Array<string | number>;
type Contact = {
  id: string;
  locationId: string;
  firstName?: string | null;
  lastName?: string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  additionalPhones?: Array<string | { phone: string } | null>;
  additionalEmails?: Array<string | { email: string } | null>;
  businessId?: string | null;
  assignedTo?: string | null;
  companyName?: string | null;
  website?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  customFields?: Array<{ id: string; value?: unknown }>;
  searchAfter?: Cursor;
};
type Business = {
  id: string;
  locationId: string;
  name: string;
  phone?: string | null;
  website?: string | null;
};
type Location = { id: string; name?: string | null; companyId: string };
type TokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  locationId?: string;
  userType?: string;
  scope?: string;
};
type Note = { id: string; body?: string; bodyText?: string };

function providerId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) {
    throw new CrmError("VALIDATION", false, "invalid HighLevel record id");
  }
  return value;
}

function locationId(creds: CrmCredentials): string {
  const id = creds.providerMetadata?.locationId;
  if (!id || (creds.accountId && creds.accountId !== id)) {
    throw CrmError.auth("reconnect this HighLevel sub-account");
  }
  return providerId(id);
}

function ensureLocation<T extends { locationId: string }>(
  creds: CrmCredentials,
  item: T,
): T {
  if (item?.locationId !== locationId(creds))
    throw new CrmError(
      "NOT_FOUND",
      false,
      "HighLevel record not found in this sub-account",
    );
  return item;
}

function ref(
  id: string,
  externalType: "person" | "company" = "person",
): CrmRecordRef {
  return { externalId: providerId(id), externalType };
}

function phones(contact: Contact): string[] {
  const additional = contact.additionalPhones?.map((entry) =>
    typeof entry === "string" ? entry : entry?.phone,
  );
  return [contact.phone, ...(additional ?? [])].filter(
    (value): value is string => typeof value === "string" && !!value,
  );
}

function emails(contact: Contact): string[] {
  const additional = contact.additionalEmails?.map((entry) =>
    typeof entry === "string" ? entry : entry?.email,
  );
  return [contact.email, ...(additional ?? [])].filter(
    (value): value is string => typeof value === "string" && !!value,
  );
}

function person(records: CrmRecordRef[]): CrmRecordRef {
  const record = records.find((item) => item.externalType === "person");
  if (!record)
    throw new CrmError(
      "VALIDATION",
      false,
      "HighLevel activity requires a linked contact",
    );
  return record;
}

function domain(website?: string | null): string | null {
  if (!website?.trim()) return null;
  const parsed = safeHttpUrl(
    website.includes("://") ? website : `https://${website.trim()}`,
  );
  return parsed ? new URL(parsed).hostname.replace(/^www\./, "") : null;
}

function mapBusiness(item: Business): CrmCompanySyncResult {
  return {
    company: ref(item.id, "company"),
    name: item.name,
    phone: item.phone ?? null,
    website: item.website ?? null,
    domain: domain(item.website),
    industry: null,
    size: null,
    customFields: {},
    raw: item,
  };
}

function withReference(body: string, key?: string): string {
  const suffix = key ? `<p>${crmActivityReference(key)}</p>` : "";
  return fitWithin(
    body.slice(0, NOTE_LIMIT),
    (text) => markdownToHtml(text) + suffix,
    NOTE_LIMIT,
  );
}

export class GoHighLevelProvider extends AbstractCrmProvider {
  readonly type = "gohighlevel" as const;
  readonly capabilities: CrmCapabilities = {
    supportsCompanies: true,
    supportsTasks: true,
    supportsLists: false,
    supportsMeetings: true,
    supportsRecordingUpload: false,
    supportsRecordingUrl: true,
    supportsTranscript: true,
    supportsCallObject: false,
    supportsOwnerAssignment: true,
    maxNoteLength: NOTE_LIMIT,
    rateLimit: { requestsPerMinute: 600, burst: 100 },
  };

  constructor(
    private readonly config: {
      clientId?: string;
      clientSecret?: string;
      scopes: string[];
    },
    private readonly redis: Pick<RedisService, "getOrSet"> & CrmRateLimitCache,
  ) {
    super();
  }

  getAuthorizationUrl(params: CrmAuthorizeParams): string {
    this.assertConfigured();
    const url = new URL(AUTHORIZE);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: this.config.clientId!,
      redirect_uri: params.redirectUri,
      scope: this.config.scopes.join(" "),
      state: params.state,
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

  private assertConfigured(): void {
    if (!this.config.clientId || !this.config.clientSecret)
      throw new ServiceUnavailableException(
        "HighLevel OAuth is not configured",
      );
  }

  private async token(fields: Record<string, string>): Promise<CrmTokenSet> {
    this.assertConfigured();
    const token = await this.request<TokenResponse>({
      url: `${API}/oauth/token`,
      method: "POST",
      redirect: "error",
      headers: { Version: VERSION },
      body: new URLSearchParams({
        client_id: this.config.clientId!,
        client_secret: this.config.clientSecret!,
        user_type: "Location",
        ...fields,
      }),
    });
    if (token.userType && token.userType !== "Location") {
      throw new CrmError(
        "VALIDATION",
        false,
        "install Ringee in one HighLevel sub-account",
      );
    }
    if (
      !token.access_token ||
      !token.refresh_token ||
      !Number.isFinite(token.expires_in) ||
      token.expires_in <= 0
    ) {
      throw new CrmError(
        "VALIDATION",
        false,
        "HighLevel returned an incomplete token response",
      );
    }
    return {
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      expiresAt: new Date(Date.now() + token.expires_in * 1000),
      scopes: token.scope?.split(/\s+/).filter(Boolean),
      providerMetadata: token.locationId
        ? { locationId: providerId(token.locationId) }
        : undefined,
    };
  }

  protected classifyHttpError(
    status: number,
    body?: unknown,
    retryAfter?: string | null,
  ): CrmError {
    const data = body as
      | { error?: unknown; message?: unknown }
      | null
      | undefined;
    if (
      data?.error === "invalid_grant" ||
      (status === 400 &&
        typeof data?.message === "string" &&
        /^(?:invalid refresh token|refresh token is invalid)\.?$/i.test(
          data.message,
        ))
    ) {
      return CrmError.auth("HighLevel OAuth grant was rejected");
    }
    if (status === 403)
      return new CrmError("VALIDATION", false, "HighLevel permission denied");
    return CrmError.fromHttp(status, undefined, retryAfter);
  }

  protected retryAfter(headers: Headers): string | null {
    const explicit = super.retryAfter(headers);
    if (explicit) return explicit;
    const daily = headers.get("x-ratelimit-daily-remaining") === "0";
    const duration = daily
      ? headers.get("x-ratelimit-daily-reset")
      : headers.get("x-ratelimit-interval-milliseconds");
    if (duration && /^\d+$/.test(duration))
      return String(Math.ceil(Number(duration) / 1000));
    return daily ? "3600" : "10";
  }

  private api<T>(
    creds: CrmCredentials,
    method: CrmHttpRequest["method"],
    path: string,
    options: Pick<CrmHttpRequest, "body" | "query"> = {},
  ): Promise<T> {
    return this.withRateLimit(this.redis, locationId(creds), RATE_WINDOW, () =>
      this.request<T>({
        ...options,
        method,
        url: `${API}${path}`,
        redirect: "error",
        headers: { ...this.authHeaders(creds.accessToken), Version: VERSION },
      }),
    );
  }

  async getWorkspaceInfo(creds: CrmCredentials): Promise<CrmWorkspaceInfo> {
    const id = locationId(creds);
    const { location } = await this.api<{ location: Location }>(
      creds,
      "GET",
      `/locations/${id}`,
    );
    if (location?.id !== id)
      throw CrmError.auth("HighLevel returned a different sub-account");
    return {
      accountId: id,
      accountName: location.name ?? null,
      metadata: { locationId: id, companyId: providerId(location.companyId) },
    };
  }

  async listMembers(creds: CrmCredentials): Promise<CrmOwnerRef[]> {
    const id = locationId(creds);
    const companyId = providerId(creds.providerMetadata?.companyId);
    const results: CrmOwnerRef[] = [];
    for (
      let skip = 0;
      skip < MAX_BUSINESS_LOOKUP_PAGES * PAGE_SIZE;
      skip += PAGE_SIZE
    ) {
      const { users } = await this.api<{
        users: Array<{ id: string; name?: string; email?: string }>;
      }>(creds, "GET", "/users/search", {
        query: { locationId: id, companyId, limit: PAGE_SIZE, skip },
      });
      results.push(
        ...(users ?? []).map((user) => ({
          externalId: providerId(user.id),
          name: user.name ?? null,
          email: user.email ?? null,
        })),
      );
      if (!users || users.length < PAGE_SIZE) return results;
    }
    return results;
  }

  private async searchContacts(
    creds: CrmCredentials,
    options: { query?: string; searchAfter?: Cursor; pageLimit: number },
  ): Promise<Contact[]> {
    const { contacts } = await this.api<{ contacts: Contact[] }>(
      creds,
      "POST",
      "/contacts/search",
      {
        body: { locationId: locationId(creds), ...options },
      },
    );
    return (contacts ?? []).map((contact) => ensureLocation(creds, contact));
  }

  private match(
    contact: Contact,
    match: CrmRecordMatch["matchedOn"],
  ): CrmRecordMatch {
    return {
      ...ref(contact.id),
      displayName:
        contact.name ||
        [contact.firstName, contact.lastName].filter(Boolean).join(" "),
      phoneNumbers: phones(contact),
      emails: emails(contact),
      matchedOn: match,
    };
  }

  async searchByPhone(
    creds: CrmCredentials,
    phoneE164: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]> {
    const normalized = normalizePhoneE164(phoneE164);
    if (!normalized) return [];
    const pageLimit = opts?.limit ?? 10;
    const queries = [normalized, phoneNationalNumber(normalized)].filter(
      (item): item is string => !!item,
    );
    const matches = new Map<string, CrmRecordMatch>();
    for (const query of new Set(queries)) {
      for (const contact of await this.searchContacts(creds, {
        query,
        pageLimit,
      })) {
        const values = phones(contact);
        const exact = values.some(
          (value) => normalizePhoneE164(value) === normalized,
        );
        if (
          exact ||
          values.some((value) => phoneMatchesSuffix(value, normalized))
        ) {
          matches.set(
            contact.id,
            this.match(contact, exact ? "phone_exact" : "phone_suffix"),
          );
        }
      }
    }
    return [...matches.values()]
      .sort(
        (a, b) =>
          Number(b.matchedOn === "phone_exact") -
          Number(a.matchedOn === "phone_exact"),
      )
      .slice(0, pageLimit);
  }

  async searchByEmail(
    creds: CrmCredentials,
    email: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]> {
    const query = email.trim().toLowerCase();
    if (!query || query.length > 75) return [];
    const contacts = await this.searchContacts(creds, {
      query,
      pageLimit: opts?.limit ?? 10,
    });
    return contacts
      .filter((item) =>
        emails(item).some((value) => value.toLowerCase() === query),
      )
      .map((item) => this.match(item, "phone_exact"));
  }

  private async getContact(
    creds: CrmCredentials,
    id: string,
  ): Promise<Contact> {
    const { contact } = await this.api<{ contact: Contact }>(
      creds,
      "GET",
      `/contacts/${providerId(id)}`,
    );
    return ensureLocation(creds, contact);
  }

  async upsertPerson(
    creds: CrmCredentials,
    input: CrmPersonInput,
  ): Promise<CrmRecordRef> {
    const candidates = await this.searchByPhone(creds, input.phoneE164);
    const exact = candidates.filter(
      (candidate) => candidate.matchedOn === "phone_exact",
    );
    const matches = exact.length
      ? exact
      : input.email
        ? await this.searchByEmail(creds, input.email)
        : [];
    if (matches.length > 1 || (!matches.length && candidates.length))
      throw new CrmError(
        "CONFLICT",
        false,
        "HighLevel contact match is ambiguous",
      );
    const {
      displayName,
      firstName,
      lastName,
      email,
      company,
      website,
      city,
      region,
      postalCode,
      country,
    } = input;
    const fields = {
      name: displayName,
      firstName,
      lastName,
      email,
      phone: input.phoneE164,
      companyName: company,
      website,
      city,
      state: region,
      postalCode,
      country,
    };
    if (matches[0]) {
      const current = await this.getContact(creds, matches[0].externalId);
      const body = Object.fromEntries(
        Object.entries(fields).filter(
          ([key, value]) => value && !current[key as keyof Contact],
        ),
      );
      if (Object.keys(body).length)
        await this.api(creds, "PUT", `/contacts/${current.id}`, { body });
      return ref(current.id);
    }
    const body = {
      ...Object.fromEntries(
        Object.entries(fields).filter(([, value]) => value),
      ),
      locationId: locationId(creds),
      source: "Ringee",
      assignedTo: input.ownerExternalId
        ? providerId(input.ownerExternalId)
        : undefined,
    };
    const { contact } = await this.api<{ contact: Contact }>(
      creds,
      "POST",
      "/contacts/",
      { body },
    );
    return ref(ensureLocation(creds, contact).id);
  }

  private async fieldNames(
    creds: CrmCredentials,
  ): Promise<Record<string, string>> {
    const id = locationId(creds);
    return this.redis.getOrSet(
      `crm:gohighlevel:custom-fields:${id}`,
      async () => {
        const { customFields } = await this.api<{
          customFields: Array<{ id: string; name: string }>;
        }>(creds, "GET", `/locations/${id}/customFields`, {
          query: { model: "contact" },
        });
        return Object.fromEntries(
          (customFields ?? []).map((field) => [field.id, field.name]),
        );
      },
      300_000,
    );
  }

  private mapContact(
    contact: Contact,
    names: Record<string, string>,
  ): CrmContactSyncResult {
    return {
      contact: ref(contact.id),
      phones: phones(contact),
      emails: emails(contact),
      firstName: contact.firstName ?? null,
      lastName: contact.lastName ?? null,
      displayName: contact.name ?? null,
      jobTitle: null,
      owner: contact.assignedTo
        ? {
            externalId: providerId(contact.assignedTo),
            email: null,
            name: null,
          }
        : null,
      company: contact.businessId ? ref(contact.businessId, "company") : null,
      customFields: Object.fromEntries(
        (contact.customFields ?? []).map((item) => [
          names[item.id] ?? item.id,
          item.value,
        ]),
      ),
      raw: contact,
    };
  }

  async fetchPerson(
    creds: CrmCredentials,
    id: string,
  ): Promise<CrmContactSyncResult> {
    const contact = await this.getContact(creds, id);
    return this.mapContact(
      contact,
      contact.customFields?.length ? await this.fieldNames(creds) : {},
    );
  }

  async listPersons(
    creds: CrmCredentials,
    token?: string | null,
    limit = PAGE_SIZE,
  ): Promise<CrmPagedResult<CrmContactSyncResult>> {
    const cursor = token ? (JSON.parse(token) as Cursor) : undefined;
    const contacts = await this.searchContacts(creds, {
      searchAfter: cursor,
      pageLimit: limit,
    });
    const names = contacts.some((contact) => contact.customFields?.length)
      ? await this.fieldNames(creds)
      : {};
    const next = contacts[contacts.length - 1]?.searchAfter;
    return {
      data: contacts.map((contact) => this.mapContact(contact, names)),
      nextPageToken:
        next?.length && contacts.length === limit ? JSON.stringify(next) : null,
    };
  }

  async fetchCompany(
    creds: CrmCredentials,
    id: string,
  ): Promise<CrmCompanySyncResult> {
    const { business } = await this.api<{ business: Business }>(
      creds,
      "GET",
      `/businesses/${providerId(id)}`,
    );
    return mapBusiness(ensureLocation(creds, business));
  }

  async listCompanies(
    creds: CrmCredentials,
    token?: string | null,
    limit = PAGE_SIZE,
  ): Promise<CrmPagedResult<CrmCompanySyncResult>> {
    const skip = token ? Number(token) : 0;
    const { businesses } = await this.api<{ businesses: Business[] }>(
      creds,
      "GET",
      "/businesses",
      { query: { locationId: locationId(creds), limit, skip } },
    );
    return {
      data: (businesses ?? []).map((item) =>
        mapBusiness(ensureLocation(creds, item)),
      ),
      nextPageToken: businesses?.length === limit ? String(skip + limit) : null,
    };
  }

  private async findBusiness(
    creds: CrmCredentials,
    matches: (record: CrmCompanySyncResult) => boolean,
  ): Promise<CrmCompanySyncResult[]> {
    const found: CrmCompanySyncResult[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_BUSINESS_LOOKUP_PAGES; page++) {
      const batch = await this.listCompanies(creds, cursor);
      found.push(...batch.data.filter(matches));
      if (found.length > 1 || !batch.nextPageToken) return found;
      cursor = batch.nextPageToken;
    }
    throw new CrmError(
      "CONFLICT",
      false,
      "HighLevel business lookup exceeded the reconciliation limit",
    );
  }

  async searchCompanyByDomain(
    creds: CrmCredentials,
    value: string,
  ): Promise<CrmCompanyMatch[]> {
    const normalized = domain(value);
    if (!normalized) return [];
    const matches = await this.findBusiness(
      creds,
      (item) => item.domain === normalized,
    );
    return matches.map((item) => ({
      ...item.company,
      name: item.name,
      domain: item.domain,
      matchedOn: "domain_exact",
    }));
  }

  async upsertCompany(
    creds: CrmCredentials,
    input: CrmCompanyInput,
  ): Promise<CrmRecordRef> {
    const normalized = domain(input.domain ?? input.website);
    const name = input.name.trim().toLowerCase();
    const matches = await this.findBusiness(
      creds,
      (item) =>
        item.name.trim().toLowerCase() === name ||
        (!!normalized && item.domain === normalized),
    );
    if (matches.length > 1)
      throw new CrmError(
        "CONFLICT",
        false,
        "HighLevel business match is ambiguous",
      );
    const existing = matches[0];
    const website =
      safeHttpUrl(input.website) ??
      (normalized ? `https://${normalized}` : undefined);
    if (existing) {
      const body = {
        ...(!existing.website && website ? { website } : {}),
        ...(!existing.phone && input.phoneE164
          ? { phone: input.phoneE164 }
          : {}),
      };
      if (Object.keys(body).length)
        await this.api(
          creds,
          "PUT",
          `/businesses/${existing.company.externalId}`,
          { body },
        );
      return existing.company;
    }
    const { business, buiseness } = await this.api<{
      business?: Business;
      buiseness?: Business;
    }>(creds, "POST", "/businesses", {
      body: {
        locationId: locationId(creds),
        name: input.name,
        phone: input.phoneE164 ?? undefined,
        website,
      },
    });
    const created = business ?? buiseness;
    if (!created)
      throw new CrmError(
        "UNKNOWN",
        false,
        "HighLevel did not return the created business",
      );
    return ref(ensureLocation(creds, created).id, "company");
  }

  private async writeNote(
    creds: CrmCredentials,
    record: CrmRecordRef,
    body: string,
    key?: string,
    title?: string | null,
  ) {
    await this.getContact(creds, record.externalId);
    const path = `/contacts/${providerId(record.externalId)}/notes`;
    const content = withReference(body, key);
    if (key) {
      const { notes } = await this.api<{ notes: Note[] }>(creds, "GET", path);
      const reference = crmActivityReference(key);
      const existing = notes?.find(
        (note) =>
          note.body?.includes(reference) || note.bodyText?.includes(reference),
      );
      if (existing)
        return {
          ref: ref(existing.id),
          applied: existing.body === content || existing.bodyText === content,
        };
    }
    const { note } = await this.api<{ note: Note }>(creds, "POST", path, {
      body: { title: title ?? undefined, body: content },
    });
    return { ref: ref(note.id), applied: true };
  }

  async addNote(
    creds: CrmCredentials,
    input: CrmNoteInput,
  ): Promise<CrmRecordRef> {
    const record = person([
      { externalId: input.recordId, externalType: input.recordType },
    ]);
    const note = await this.writeNote(
      creds,
      record,
      input.body,
      input.idempotencyKey,
      input.title,
    );
    return note.ref;
  }

  async logCall(
    creds: CrmCredentials,
    input: CrmCallLogInput,
  ): Promise<CrmCallLogResult> {
    const records = [...input.linkedRecords];
    if (
      !records.some((item) => item.externalType === "person") &&
      input.needsPersonCreation
    ) {
      records.unshift(
        await this.upsertPerson(creds, {
          ...input.needsPersonCreation,
          ownerExternalId: input.ownerExternalId,
        }),
      );
    }
    const record = person(records);
    const body = [
      input.startedAt.toISOString(),
      input.from && `From: ${input.from}`,
      input.to && `To: ${input.to}`,
      input.durationSeconds != null &&
        `Duration: ${input.durationSeconds} seconds`,
      input.outcomeLabel && `Outcome: ${input.outcomeLabel}`,
      input.dispositionName && `Disposition: ${input.dispositionName}`,
      input.agentName && `Agent: ${input.agentName}`,
      input.notes,
      input.summary,
      safeHttpUrl(input.recordingUrl),
      safeHttpUrl(input.meetingUrl),
      input.transcript,
    ]
      .filter(Boolean)
      .join("\n\n");
    const note = await this.writeNote(
      creds,
      record,
      body,
      input.idempotencyKey,
      `Ringee ${input.direction} call`,
    );
    return {
      record,
      activityId: note.ref.externalId,
      dispositionApplied: note.applied,
    };
  }

  async createTask(
    creds: CrmCredentials,
    input: CrmTaskInput,
  ): Promise<CrmRecordRef> {
    const record = person(input.linkedRecords);
    await this.getContact(creds, record.externalId);
    const path = `/contacts/${providerId(record.externalId)}/tasks`;
    if (input.idempotencyKey) {
      const { tasks } = await this.api<{ tasks: Note[] }>(creds, "GET", path);
      const reference = crmActivityReference(input.idempotencyKey);
      const existing = tasks?.find((task) => task.body?.includes(reference));
      if (existing) return ref(existing.id);
    }
    const email = input.assigneeEmail?.trim().toLowerCase();
    const owner =
      email &&
      (await this.listMembers(creds)).find(
        (member) => member.email?.toLowerCase() === email,
      );
    const { task } = await this.api<{ task: { id: string } }>(
      creds,
      "POST",
      path,
      {
        body: {
          title: input.title,
          body: withReference(input.body ?? "", input.idempotencyKey),
          dueDate: (input.dueAt ?? new Date()).toISOString(),
          completed: false,
          assignedTo: owner ? owner.externalId : undefined,
        },
      },
    );
    return ref(task.id);
  }

  async upsertMeeting(
    creds: CrmCredentials,
    input: CrmMeetingInput,
  ): Promise<CrmMeetingSyncResult> {
    const record = person(input.linkedRecords);
    const body = [
      input.startAt.toISOString(),
      input.endAt.toISOString(),
      input.timezone,
      input.description,
      safeHttpUrl(input.meetingUrl),
      safeHttpUrl(input.ringeeMeetingUrl),
      safeHttpUrl(input.sourceCallUrl),
      safeHttpUrl(input.recordingUrl),
    ]
      .filter(Boolean)
      .join("\n\n");
    const note = await this.writeNote(
      creds,
      record,
      body,
      input.idempotencyKey,
      input.title,
    );
    return { ref: note.ref, syncMode: "highlevel_contact_note" };
  }
}
