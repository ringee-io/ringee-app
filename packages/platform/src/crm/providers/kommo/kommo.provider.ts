import { ServiceUnavailableException } from "@nestjs/common";
import {
  AbstractCrmProvider,
  type CrmHttpRequest,
  type CrmRateLimitCache,
} from "../../abstract-provider";
import { crmActivityReference } from "../../activity-reference";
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
  CrmTaskInput,
  CrmTokenSet,
  CrmWorkspaceInfo,
} from "../../types";

const PAGE_SIZE = 100;
const MAX_LOOKUP_PAGES = 10;
const NOTE_LIMIT = 10_000;
const RATE_WINDOW = { requests: 7, seconds: 1 };

type Entity = "contacts" | "companies";
type Field = {
  field_code?: string | null;
  field_name?: string;
  values: Array<{ value: unknown }>;
};
type RecordData = {
  id: number;
  account_id: number;
  name: string;
  custom_fields_values?: Field[] | null;
};
type Contact = RecordData & {
  first_name?: string;
  last_name?: string;
  responsible_user_id?: number;
  _embedded?: { companies?: Array<{ id: number }> };
};
type Activity = {
  id: number;
  text?: string;
  params?: { text?: string; uniq?: string };
};
type Items<T> = {
  _links?: { next?: unknown };
  _embedded?: Record<string, T[]>;
};

function host(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.kommo\.com$/i.test(value)
  ) {
    throw new CrmError("VALIDATION", false, "invalid Kommo account host");
  }
  return value.toLowerCase();
}

function id(value: string | number): number {
  const parsed =
    typeof value === "string" && /^\d{1,16}$/.test(value)
      ? Number(value)
      : value;
  if (
    typeof parsed !== "number" ||
    !Number.isSafeInteger(parsed) ||
    parsed <= 0
  )
    throw new CrmError("VALIDATION", false, "invalid Kommo record id");
  return parsed;
}

function ref(
  value: string | number,
  externalType: CrmRecordRef["externalType"],
): CrmRecordRef {
  return { externalId: String(id(value)), externalType };
}

function values(data: RecordData, code: string): string[] {
  return (data.custom_fields_values ?? [])
    .filter((field) => field.field_code === code)
    .flatMap((field) => field.values.map(({ value }) => value))
    .filter(
      (value): value is string => typeof value === "string" && !!value.trim(),
    );
}

function textFields(record: RecordData): Record<string, unknown> {
  return Object.fromEntries(
    (record.custom_fields_values ?? [])
      .filter((field) => field.field_name)
      .map((field) => [field.field_name!, field.values[0]?.value]),
  );
}

function target(records: CrmRecordRef[]): {
  record: CrmRecordRef;
  entity: Entity;
  id: number;
} {
  const record =
    records.find((item) => item.externalType === "person") ??
    records.find((item) => item.externalType === "company");
  if (!record)
    throw new CrmError(
      "VALIDATION",
      false,
      "Kommo activity requires a linked contact or company",
    );
  return {
    record,
    id: id(record.externalId),
    entity: record.externalType === "person" ? "contacts" : "companies",
  };
}

function marked(body: string, key?: string): string {
  const suffix = key ? `\n\n${crmActivityReference(key)}` : "";
  return body.slice(0, NOTE_LIMIT - suffix.length) + suffix;
}

export class KommoProvider extends AbstractCrmProvider {
  readonly type = "kommo" as const;
  readonly capabilities: CrmCapabilities = {
    supportsCompanies: true,
    supportsTasks: true,
    supportsLists: true,
    supportsMeetings: true,
    supportsRecordingUpload: false,
    supportsRecordingUrl: true,
    supportsTranscript: true,
    supportsCallObject: true,
    supportsOwnerAssignment: true,
    maxNoteLength: NOTE_LIMIT,
    rateLimit: { requestsPerMinute: 420, burst: 7 },
  };

  constructor(
    private readonly config: {
      clientId?: string;
      clientSecret?: string;
      redirectUri: string;
    },
    private readonly redis: CrmRateLimitCache,
  ) {
    super();
  }

  private assertConfigured() {
    if (!this.config.clientId || !this.config.clientSecret)
      throw new ServiceUnavailableException("Kommo OAuth is not configured");
  }

  getAuthorizationUrl(params: CrmAuthorizeParams): string {
    this.assertConfigured();
    const url = new URL("https://www.kommo.com/oauth");
    url.search = new URLSearchParams({
      client_id: this.config.clientId!,
      state: params.state,
      mode: "popup",
    }).toString();
    return url.toString();
  }

  exchangeCode(params: CrmExchangeParams): Promise<CrmTokenSet> {
    return this.token(host(params.providerMetadata?.accountHost), {
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: params.redirectUri,
    });
  }

  refreshToken(
    refreshToken: string,
    credentials?: CrmCredentials,
  ): Promise<CrmTokenSet> {
    return this.token(host(credentials?.providerMetadata?.accountHost), {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      redirect_uri: this.config.redirectUri,
    });
  }

  private async token(
    accountHost: string,
    fields: Record<string, string>,
  ): Promise<CrmTokenSet> {
    this.assertConfigured();
    const token = await this.request<{
      access_token: string;
      refresh_token: string;
      expires_in: number;
    }>({
      url: `https://${accountHost}/oauth2/access_token`,
      method: "POST",
      publicNetwork: true,
      body: {
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        ...fields,
      },
    });
    if (
      !token?.access_token ||
      !token.refresh_token ||
      !Number.isFinite(token.expires_in) ||
      token.expires_in <= 0
    ) {
      throw new CrmError(
        "VALIDATION",
        false,
        "Kommo returned an incomplete token response",
      );
    }
    return {
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      expiresAt: new Date(Date.now() + token.expires_in * 1000),
      providerMetadata: { accountHost },
    };
  }

  protected classifyHttpError(
    status: number,
    body?: unknown,
    retryAfter?: string | null,
  ): CrmError {
    const error = body as
      | { error?: string; hint?: string; title?: string }
      | undefined;
    if (
      error?.error === "invalid_grant" ||
      error?.title === "Invalid refresh token"
    )
      return CrmError.auth("Kommo OAuth grant was rejected");
    if (status === 403)
      return new CrmError("VALIDATION", false, "Kommo permission denied");
    return CrmError.fromHttp(status, undefined, retryAfter);
  }

  isRefreshFailureTerminal(err: CrmError): boolean {
    return err.code === "AUTH_REVOKED";
  }

  private api<T>(
    credentials: CrmCredentials,
    method: CrmHttpRequest["method"],
    path: string,
    query?: CrmHttpRequest["query"],
    body?: unknown,
  ): Promise<T> {
    const accountHost = host(credentials.providerMetadata?.accountHost);
    return this.withRateLimit(this.redis, "app", RATE_WINDOW, () =>
      this.request<T>({
        method,
        url: `https://${accountHost}/api/v4/${path}`,
        query,
        body,
        publicNetwork: true,
        headers: this.authHeaders(credentials.accessToken),
      }),
    );
  }

  async getWorkspaceInfo(
    credentials: CrmCredentials,
  ): Promise<CrmWorkspaceInfo> {
    const result = await this.api<{
      id: number;
      name?: string;
      subdomain: string;
    }>(credentials, "GET", "account");
    const accountHost = host(credentials.providerMetadata?.accountHost);
    if (`${result?.subdomain}.kommo.com`.toLowerCase() !== accountHost)
      throw CrmError.auth("Kommo account did not match its OAuth subdomain");
    return {
      accountId: String(id(result.id)),
      accountName: result.name ?? null,
      metadata: { accountHost },
    };
  }

  private belongs<T extends { account_id?: number }>(
    credentials: CrmCredentials,
    record: T,
  ): T {
    if (!record || String(record.account_id) !== credentials.accountId)
      throw new CrmError(
        "NOT_FOUND",
        false,
        "Kommo record not found in this account",
      );
    return record;
  }

  private async page<T>(
    credentials: CrmCredentials,
    collection: string,
    pageNumber: number,
    query?: CrmHttpRequest["query"],
    limit = PAGE_SIZE,
    embedded = collection,
  ): Promise<CrmPagedResult<T>> {
    const data = await this.api<Items<T> | undefined>(
      credentials,
      "GET",
      collection,
      { ...query, page: pageNumber, limit },
    );
    return {
      data: data?._embedded?.[embedded] ?? [],
      nextPageToken: data?._links?.next ? String(pageNumber + 1) : null,
    };
  }

  private async collect<T>(
    credentials: CrmCredentials,
    collection: string,
  ): Promise<T[]> {
    const result: T[] = [];
    for (let page = 1; page <= MAX_LOOKUP_PAGES; page++) {
      const batch = await this.page<T>(credentials, collection, page);
      result.push(...batch.data);
      if (!batch.nextPageToken) return result;
    }
    return result;
  }

  async listLists(credentials: CrmCredentials): Promise<CrmListRef[]> {
    const lists = await this.collect<{ id: number; name: string }>(
      credentials,
      "catalogs",
    );
    return lists.map((item) => ({
      externalId: String(id(item.id)),
      name: item.name,
    }));
  }

  async listMembers(credentials: CrmCredentials): Promise<CrmOwnerRef[]> {
    const users = await this.collect<{
      id: number;
      name: string;
      email: string;
      rights?: { is_active?: boolean };
    }>(credentials, "users");
    return users
      .filter((user) => user.rights?.is_active !== false)
      .map((user) => ({
        externalId: String(id(user.id)),
        name: user.name ?? null,
        email: user.email ?? null,
      }));
  }

  private async contactMatches(
    credentials: CrmCredentials,
    terms: string[],
    limit: number,
    resolve: (contact: Contact) => CrmRecordMatch["matchedOn"] | null,
  ): Promise<CrmRecordMatch[]> {
    const matches = new Map<number, CrmRecordMatch>();
    for (const query of new Set(terms)) {
      for (let page = 1; page <= MAX_LOOKUP_PAGES; page++) {
        const batch = await this.page<Contact>(credentials, "contacts", page, {
          query,
        });
        for (const item of batch.data) {
          const record = this.belongs(credentials, item);
          const match = resolve(record);
          if (!match) continue;
          matches.set(record.id, {
            ...ref(record.id, "person"),
            displayName: record.name,
            phoneNumbers: values(record, "PHONE"),
            emails: values(record, "EMAIL"),
            matchedOn: match,
          });
        }
        if (!batch.nextPageToken) break;
        if (page === MAX_LOOKUP_PAGES)
          throw new CrmError(
            "CONFLICT",
            false,
            "Kommo contact lookup exceeded the reconciliation limit",
          );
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

  async searchByPhone(
    credentials: CrmCredentials,
    phone: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]> {
    const phoneE164 = normalizePhoneE164(phone);
    if (!phoneE164) return [];
    const terms = [phoneE164, phoneNationalNumber(phoneE164)].filter(
      (value): value is string => !!value,
    );
    return this.contactMatches(
      credentials,
      terms,
      opts?.limit ?? 10,
      (record) => {
        const numbers = values(record, "PHONE");
        if (numbers.some((number) => normalizePhoneE164(number) === phoneE164))
          return "phone_exact";
        return numbers.some((number) => phoneMatchesSuffix(number, phoneE164))
          ? "phone_suffix"
          : null;
      },
    );
  }

  async searchByEmail(
    credentials: CrmCredentials,
    email: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return [];
    return this.contactMatches(
      credentials,
      [normalized],
      opts?.limit ?? 10,
      (record) =>
        values(record, "EMAIL").some(
          (value) => value.toLowerCase() === normalized,
        )
          ? "phone_exact"
          : null,
    );
  }

  private contactView(
    credentials: CrmCredentials,
    input: Contact,
  ): CrmContactSyncResult {
    const item = this.belongs(credentials, input);
    const company = item._embedded?.companies?.[0];
    return {
      contact: ref(item.id, "person"),
      phones: values(item, "PHONE"),
      emails: values(item, "EMAIL"),
      firstName: item.first_name ?? null,
      lastName: item.last_name ?? null,
      displayName: item.name ?? null,
      jobTitle: values(item, "POSITION")[0] ?? null,
      owner: item.responsible_user_id
        ? {
            externalId: String(item.responsible_user_id),
            name: null,
            email: null,
          }
        : null,
      company: company ? ref(company.id, "company") : null,
      customFields: textFields(item),
      raw: item,
    };
  }

  private companyView(
    credentials: CrmCredentials,
    input: RecordData,
  ): CrmCompanySyncResult {
    const item = this.belongs(credentials, input);
    const website = safeHttpUrl(values(item, "WEB")[0]);
    return {
      company: ref(item.id, "company"),
      name: item.name,
      phone: values(item, "PHONE")[0] ?? null,
      website,
      domain: website ? new URL(website).hostname.replace(/^www\./, "") : null,
      industry: null,
      size: null,
      customFields: textFields(item),
      raw: item,
    };
  }

  async fetchPerson(
    credentials: CrmCredentials,
    externalId: string,
  ): Promise<CrmContactSyncResult> {
    return this.contactView(
      credentials,
      await this.api(credentials, "GET", `contacts/${id(externalId)}`),
    );
  }

  async fetchCompany(
    credentials: CrmCredentials,
    externalId: string,
  ): Promise<CrmCompanySyncResult> {
    return this.companyView(
      credentials,
      await this.api(credentials, "GET", `companies/${id(externalId)}`),
    );
  }

  async listPersons(
    credentials: CrmCredentials,
    pageToken?: string | null,
    limit = PAGE_SIZE,
  ): Promise<CrmPagedResult<CrmContactSyncResult>> {
    const batch = await this.page<Contact>(
      credentials,
      "contacts",
      Number(pageToken ?? 1),
      undefined,
      limit,
    );
    return {
      data: batch.data.map((item) => this.contactView(credentials, item)),
      nextPageToken: batch.nextPageToken,
    };
  }

  async listCompanies(
    credentials: CrmCredentials,
    pageToken?: string | null,
    limit = PAGE_SIZE,
  ): Promise<CrmPagedResult<CrmCompanySyncResult>> {
    const batch = await this.page<RecordData>(
      credentials,
      "companies",
      Number(pageToken ?? 1),
      undefined,
      limit,
    );
    return {
      data: batch.data.map((item) => this.companyView(credentials, item)),
      nextPageToken: batch.nextPageToken,
    };
  }

  private async create<T extends { id: number }>(
    credentials: CrmCredentials,
    endpoint: string,
    collection: string,
    data: Record<string, unknown>,
  ): Promise<T> {
    const response = await this.api<Items<T>>(
      credentials,
      "POST",
      endpoint,
      undefined,
      [data],
    );
    const record = response?._embedded?.[collection]?.[0];
    if (!record)
      throw new CrmError(
        "UNKNOWN",
        false,
        "Kommo did not return the created record",
      );
    return record;
  }

  private async createdRecord(
    credentials: CrmCredentials,
    collection: Entity,
    data: Record<string, unknown>,
  ): Promise<number> {
    const created = await this.create<{
      id: number;
      account_id?: number;
    }>(credentials, collection, collection, data);
    const recordId = id(created.id);
    const record = this.belongs(
      credentials,
      created.account_id == null
        ? await this.api<RecordData>(
            credentials,
            "GET",
            `${collection}/${recordId}`,
          )
        : created,
    );
    if (id(record.id) !== recordId)
      throw new CrmError(
        "NOT_FOUND",
        false,
        "Kommo record not found in this account",
      );
    return recordId;
  }

  async upsertPerson(
    credentials: CrmCredentials,
    input: CrmPersonInput,
  ): Promise<CrmRecordRef> {
    const hits = await this.searchByPhone(credentials, input.phoneE164);
    const exact = hits.filter((hit) => hit.matchedOn === "phone_exact");
    const matches = exact.length
      ? exact
      : input.email
        ? await this.searchByEmail(credentials, input.email)
        : [];
    if (matches.length > 1 || (!matches.length && hits.length))
      throw new CrmError("CONFLICT", false, "Kommo contact match is ambiguous");
    const fields = Object.entries({
      PHONE: input.phoneE164,
      EMAIL: input.email,
    })
      .filter(([, value]) => value)
      .map(([field_code, value]) => ({
        field_code,
        values: [{ value, enum_code: "WORK" }],
      }));
    if (matches[0]) {
      const recordId = id(matches[0].externalId);
      const record = this.belongs(
        credentials,
        await this.api<Contact>(credentials, "GET", `contacts/${recordId}`),
      );
      const missing = fields.filter(
        (field) => !values(record, field.field_code).length,
      );
      if (missing.length)
        await this.api(
          credentials,
          "PATCH",
          `contacts/${recordId}`,
          undefined,
          { custom_fields_values: missing },
        );
      return ref(recordId, "person");
    }
    const recordId = await this.createdRecord(credentials, "contacts", {
      name:
        input.displayName ||
        [input.firstName, input.lastName].filter(Boolean).join(" ") ||
        input.phoneE164,
      first_name: input.firstName ?? undefined,
      last_name: input.lastName ?? undefined,
      responsible_user_id: input.ownerExternalId
        ? id(input.ownerExternalId)
        : undefined,
      custom_fields_values: fields,
    });
    return ref(recordId, "person");
  }

  async upsertCompany(
    credentials: CrmCredentials,
    input: CrmCompanyInput,
  ): Promise<CrmRecordRef> {
    const lookup = await this.page<RecordData>(credentials, "companies", 1, {
      "filter[name][]": input.name,
    });
    const matches = lookup.data.filter(
      (item) => item.name.toLowerCase() === input.name.toLowerCase(),
    );
    if (matches.length > 1 || lookup.nextPageToken)
      throw new CrmError("CONFLICT", false, "Kommo company match is ambiguous");
    const website =
      safeHttpUrl(input.website) ??
      (input.domain ? safeHttpUrl(`https://${input.domain}`) : null);
    const fields = Object.entries({ WEB: website, PHONE: input.phoneE164 })
      .filter(([, value]) => value)
      .map(([field_code, value]) => ({
        field_code,
        values: [
          { value, enum_code: field_code === "PHONE" ? "WORK" : undefined },
        ],
      }));
    if (matches[0]) {
      const record = this.belongs(credentials, matches[0]);
      const missing = fields.filter(
        (field) => !values(record, field.field_code).length,
      );
      if (missing.length)
        await this.api(
          credentials,
          "PATCH",
          `companies/${id(record.id)}`,
          undefined,
          { custom_fields_values: missing },
        );
      return ref(record.id, "company");
    }
    const recordId = await this.createdRecord(credentials, "companies", {
      name: input.name,
      custom_fields_values: fields,
    });
    return ref(recordId, "company");
  }

  private async findActivity(
    credentials: CrmCredentials,
    endpoint: string,
    collection: "notes" | "tasks",
    query: CrmHttpRequest["query"],
    match: (activity: Activity) => boolean,
  ): Promise<Activity | undefined> {
    for (let page = 1; page <= MAX_LOOKUP_PAGES; page++) {
      const batch = await this.page<Activity>(
        credentials,
        endpoint,
        page,
        query,
        PAGE_SIZE,
        collection,
      );
      const existing = batch.data.find(match);
      if (existing || !batch.nextPageToken) return existing;
    }
    throw new CrmError(
      "CONFLICT",
      false,
      "Kommo activity lookup exceeded the reconciliation limit",
    );
  }

  private async note(
    credentials: CrmCredentials,
    record: CrmRecordRef,
    type: string,
    body: Record<string, unknown>,
    key?: string,
  ) {
    const linked = target([record]);
    const endpoint = `${linked.entity}/${linked.id}/notes`;
    if (key) {
      const reference = crmActivityReference(key);
      const existing = await this.findActivity(
        credentials,
        endpoint,
        "notes",
        { "filter[note_type][]": type, "order[id]": "desc" },
        (item) =>
          item.params?.uniq === reference ||
          !!item.params?.text?.includes(reference),
      );
      if (existing)
        return {
          ref: ref(existing.id, record.externalType),
          applied:
            typeof body.text === "string" &&
            existing.params?.text === body.text,
        };
    }
    const note = await this.create<Activity>(credentials, endpoint, "notes", {
      note_type: type,
      params: body,
    });
    return { ref: ref(note.id, record.externalType), applied: true };
  }

  private writeNote(credentials: CrmCredentials, input: CrmNoteInput) {
    return this.note(
      credentials,
      { externalId: input.recordId, externalType: input.recordType },
      "common",
      {
        text: marked(
          [input.title, input.body].filter(Boolean).join("\n\n"),
          input.idempotencyKey,
        ),
      },
      input.idempotencyKey,
    );
  }

  async addNote(
    credentials: CrmCredentials,
    input: CrmNoteInput,
  ): Promise<CrmRecordRef> {
    return (await this.writeNote(credentials, input)).ref;
  }

  async logCall(
    credentials: CrmCredentials,
    input: CrmCallLogInput,
  ): Promise<CrmCallLogResult> {
    const records = [...input.linkedRecords];
    if (!records.length && input.needsPersonCreation)
      records.push(
        await this.upsertPerson(credentials, {
          ...input.needsPersonCreation,
          ownerExternalId: input.ownerExternalId,
        }),
      );
    const { record } = target(records);
    const recording = safeHttpUrl(input.recordingUrl);
    const phone = input.direction === "inbound" ? input.from : input.to;
    const description = [
      input.startedAt.toISOString(),
      input.from,
      input.to,
      input.outcomeLabel,
      input.dispositionName,
      safeHttpUrl(input.meetingUrl),
      input.notes,
      input.summary,
      recording,
      input.transcript,
    ]
      .filter(Boolean)
      .join("\n\n");
    if (recording && phone) {
      const native = await this.note(
        credentials,
        record,
        input.direction === "inbound" ? "call_in" : "call_out",
        {
          uniq: crmActivityReference(input.idempotencyKey),
          duration: Math.max(0, Math.round(input.durationSeconds ?? 0)),
          source: "Ringee",
          link: recording,
          phone,
        },
        input.idempotencyKey,
      );
      const info = await this.writeNote(credentials, {
        recordId: record.externalId,
        recordType: record.externalType,
        title: "Ringee call details",
        body: description,
        idempotencyKey: input.idempotencyKey,
      });
      return {
        record,
        activityId: native.ref.externalId,
        dispositionApplied: info.applied,
      };
    }
    const info = await this.writeNote(credentials, {
      recordId: record.externalId,
      recordType: record.externalType,
      title: `Ringee ${input.direction} call`,
      body: description,
      idempotencyKey: input.idempotencyKey,
    });
    return {
      record,
      activityId: info.ref.externalId,
      dispositionApplied: info.applied,
    };
  }

  private async task(
    credentials: CrmCredentials,
    records: CrmRecordRef[],
    body: Record<string, unknown>,
    key?: string,
    update = false,
  ): Promise<CrmRecordRef> {
    const linked = target(records);
    if (key) {
      const reference = crmActivityReference(key);
      const existing = await this.findActivity(
        credentials,
        "tasks",
        "tasks",
        {
          "filter[entity_type]": linked.entity,
          "filter[entity_id][]": linked.id,
          "order[id]": "desc",
        },
        (item) => !!item.text?.includes(reference),
      );
      if (existing) {
        if (update)
          await this.api(
            credentials,
            "PATCH",
            `tasks/${id(existing.id)}`,
            undefined,
            body,
          );
        return ref(existing.id, linked.record.externalType);
      }
    }
    const task = await this.create<Activity>(credentials, "tasks", "tasks", {
      ...body,
      entity_type: linked.entity,
      entity_id: linked.id,
    });
    return ref(task.id, linked.record.externalType);
  }

  async createTask(
    credentials: CrmCredentials,
    input: CrmTaskInput,
  ): Promise<CrmRecordRef> {
    const email = input.assigneeEmail?.toLowerCase();
    const owner =
      email &&
      (await this.listMembers(credentials)).find(
        (item) => item.email?.toLowerCase() === email,
      );
    return this.task(
      credentials,
      input.linkedRecords,
      {
        task_type_id: 1,
        text: marked(
          [input.title, input.body].filter(Boolean).join("\n\n"),
          input.idempotencyKey,
        ),
        complete_till: Math.floor(
          (input.dueAt?.getTime() ?? Date.now()) / 1000,
        ),
        responsible_user_id: owner ? id(owner.externalId) : undefined,
      },
      input.idempotencyKey,
    );
  }

  async upsertMeeting(
    credentials: CrmCredentials,
    input: CrmMeetingInput,
  ): Promise<CrmMeetingSyncResult> {
    const description = [
      input.title,
      input.description,
      input.timezone,
      safeHttpUrl(input.meetingUrl),
      safeHttpUrl(input.ringeeMeetingUrl),
    ]
      .filter(Boolean)
      .join("\n\n");
    const meeting = await this.task(
      credentials,
      input.linkedRecords,
      {
        task_type_id: 2,
        text: marked(description, input.idempotencyKey),
        complete_till: Math.floor(input.startAt.getTime() / 1000),
        duration: Math.max(
          1,
          Math.round((input.endAt.getTime() - input.startAt.getTime()) / 1000),
        ),
      },
      input.idempotencyKey,
      true,
    );
    return { ref: meeting, syncMode: "kommo_meeting_task" };
  }
}
