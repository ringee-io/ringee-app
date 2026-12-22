import {
  AbstractCrmProvider,
  type CrmHttpRequest,
  type CrmRateLimitCache,
} from "../../abstract-provider";
import { crmActivityReference } from "../../activity-reference";
import { CrmError } from "../../errors";
import { safeHttpUrl, textToHtml } from "../../html";
import {
  normalizePhoneE164,
  phoneMatchesSuffix,
  phoneNationalNumber,
} from "../../phone";
import type {
  CrmCallLogInput,
  CrmCallLogResult,
  CrmCapabilities,
  CrmCompanyInput,
  CrmCompanySyncResult,
  CrmContactSyncResult,
  CrmCredentials,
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
  CrmWorkspaceInfo,
} from "../../types";

const PAGE_SIZE = 100;
const MAX_SEARCH_PAGES = 10;
const NOTE_LIMIT = 10_000;
const RATE_WINDOW = { requests: 2000, seconds: 86_400 };

type User = {
  id: number;
  firstname?: string;
  lastname?: string;
  email?: string;
  is_active?: boolean;
};
type Item = {
  id: number;
  title?: string;
  name?: string;
  client_folder_id?: number;
  extended_info?: {
    fields?: Record<string, string | null>;
    fields_by_name?: Record<string, unknown>;
    owner?: User;
    user?: User;
  };
};
type Attachment = { id: number; name: string };
type Field = { name: string; type: string; is_key?: boolean };

function accountHost(value: unknown): string {
  if (typeof value !== "string")
    throw new CrmError("VALIDATION", false, "invalid noCRM.io subdomain");
  const match =
    /^(?:https:\/\/)?([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.nocrm\.io)?\/?$/i.exec(
      value,
    );
  if (
    !match ||
    (value.startsWith("https://") &&
      !value.replace(/\/$/, "").endsWith(".nocrm.io"))
  )
    throw new CrmError("VALIDATION", false, "invalid noCRM.io subdomain");
  return `${match[1].toLowerCase()}.nocrm.io`;
}

function id(value: number | string): string {
  const string = String(value);
  if (!/^\d{1,16}$/.test(string))
    throw new CrmError("VALIDATION", false, "invalid noCRM.io record id");
  return string;
}

function owner(user: User): CrmOwnerRef {
  return {
    externalId: id(user.id),
    email: user.email ?? null,
    name: [user.firstname, user.lastname].filter(Boolean).join(" ") || null,
  };
}

function lead(records: CrmRecordRef[]): CrmRecordRef {
  const record = records.find((item) => item.externalType === "person");
  if (!record)
    throw new CrmError(
      "VALIDATION",
      false,
      "noCRM.io activity requires a linked lead",
    );
  return record;
}

function fieldLines(fields: Record<string, string | null | undefined>): string {
  return Object.entries(fields)
    .filter(([, value]) => value?.trim())
    .map(([key, value]) => `${key}: ${value!.replace(/[\r\n]+/g, " ").trim()}`)
    .join("\n");
}

export class NoCrmProvider extends AbstractCrmProvider {
  readonly type = "nocrm" as const;
  readonly acceptsApiKey = true;
  readonly capabilities: CrmCapabilities;

  constructor(
    private readonly redis: CrmRateLimitCache,
    private readonly partnerKey?: string,
  ) {
    super();
    this.capabilities = {
      supportsCompanies: true,
      supportsTasks: false,
      supportsLists: true,
      supportsMeetings: true,
      supportsRecordingUpload: true,
      supportsRecordingUrl: true,
      supportsTranscript: true,
      supportsCallObject: Boolean(partnerKey),
      supportsOwnerAssignment: true,
      maxNoteLength: NOTE_LIMIT,
      rateLimit: { requestsPerMinute: 2000 / 1440, burst: 10 },
    };
  }

  getAuthorizationUrl(): never {
    throw CrmError.auth("noCRM.io uses an API key");
  }
  exchangeCode(): never {
    throw CrmError.auth("noCRM.io uses an API key");
  }
  refreshToken(): never {
    throw CrmError.auth("noCRM.io uses an API key");
  }

  protected classifyHttpError(
    status: number,
    _body?: unknown,
    retryAfter?: string | null,
  ): CrmError {
    if (status === 401) return CrmError.auth("noCRM.io API key was rejected");
    if (status === 403)
      return new CrmError(
        "VALIDATION",
        false,
        "noCRM.io permission denied or plan unsupported",
      );
    return CrmError.fromHttp(status, undefined, retryAfter ?? "3600");
  }

  private headers(creds: CrmCredentials) {
    return { "X-API-KEY": creds.accessToken };
  }

  private api<T>(
    creds: CrmCredentials,
    method: CrmHttpRequest["method"],
    path: string,
    query?: CrmHttpRequest["query"],
    body?: unknown,
    headers?: CrmHttpRequest["headers"],
  ): Promise<T> {
    const host = accountHost(creds.providerMetadata?.accountHost);
    if (creds.accountId && creds.accountId !== host)
      throw CrmError.auth("noCRM.io connection account changed");
    return this.withRateLimit(this.redis, host, RATE_WINDOW, () =>
      this.request<T>({
        method,
        url: `https://${host}/api/v2/${path}`,
        query,
        body,
        publicNetwork: true,
        headers: { ...this.headers(creds), ...headers },
      }),
    );
  }

  async getWorkspaceInfo(creds: CrmCredentials): Promise<CrmWorkspaceInfo> {
    const host = accountHost(creds.providerMetadata?.accountHost);
    const result = await this.api<unknown[]>(creds, "GET", "pipelines");
    if (!Array.isArray(result))
      throw CrmError.auth("noCRM.io did not confirm the account");
    return {
      accountId: host,
      accountName: host,
      metadata: { accountHost: host },
    };
  }

  async listMembers(creds: CrmCredentials): Promise<CrmOwnerRef[]> {
    const result = await this.api<User[]>(creds, "GET", "users");
    return (result ?? []).filter((item) => item.is_active !== false).map(owner);
  }

  async listLists(creds: CrmCredentials): Promise<CrmListRef[]> {
    const result = await this.api<{ id: number; name: string }[]>(
      creds,
      "GET",
      "spreadsheets",
    );
    return (result ?? []).map((item) => ({
      externalId: id(item.id),
      name: item.name,
    }));
  }

  private record(item: Item, type: CrmRecordRef["externalType"]): CrmRecordRef {
    if (!item?.id)
      throw new CrmError("NOT_FOUND", false, "noCRM.io record not found");
    return { externalId: id(item.id), externalType: type };
  }

  private contactView(item: Item): CrmContactSyncResult {
    const fields = item.extended_info?.fields ?? {};
    const user = item.extended_info?.owner ?? item.extended_info?.user;
    return {
      contact: this.record(item, "person"),
      phones: [fields.phone, fields.mobile].filter(
        (value): value is string => !!value,
      ),
      emails: fields.email ? [fields.email] : [],
      firstName: fields.first_name ?? null,
      lastName: fields.last_name ?? null,
      displayName: fields.full_name ?? item.title ?? null,
      jobTitle: fields.job ?? null,
      owner: user ? owner(user) : null,
      company: item.client_folder_id
        ? { externalId: id(item.client_folder_id), externalType: "company" }
        : null,
      customFields: item.extended_info?.fields_by_name ?? {},
      raw: item,
    };
  }

  private companyView(item: Item): CrmCompanySyncResult {
    const fields = item.extended_info?.fields ?? {};
    const website = safeHttpUrl(fields.web);
    return {
      company: this.record(item, "company"),
      name: item.name ?? "",
      website,
      domain: website ? new URL(website).hostname.replace(/^www\./, "") : null,
      phone: fields.phone ?? null,
      industry: null,
      size: null,
      customFields: item.extended_info?.fields_by_name ?? {},
      raw: item,
    };
  }

  async fetchPerson(creds: CrmCredentials, externalId: string) {
    const leadId = id(externalId);
    const item = await this.api<Item>(creds, "GET", `leads/${leadId}`);
    if (String(item?.id) !== leadId)
      throw new CrmError("NOT_FOUND", false, "noCRM.io lead not found");
    return this.contactView(item);
  }
  async fetchCompany(creds: CrmCredentials, externalId: string) {
    return this.companyView(
      await this.api(creds, "GET", `clients/${id(externalId)}`),
    );
  }

  private async list(
    creds: CrmCredentials,
    type: "leads" | "clients",
    token?: string | null,
    limit = PAGE_SIZE,
    filters?: CrmHttpRequest["query"],
  ): Promise<CrmPagedResult<Item>> {
    const offset = Number(token ?? 0);
    const data =
      (await this.api<Item[]>(creds, "GET", type, {
        offset,
        limit,
        direction: "asc",
        ...(type === "leads" ? { include_unassigned: true } : {}),
        ...filters,
      })) ?? [];
    return {
      data,
      nextPageToken: data.length === limit ? String(offset + limit) : null,
    };
  }

  private leadDetail(creds: CrmCredentials, item: Item) {
    return item.extended_info?.fields
      ? this.contactView(item)
      : this.fetchPerson(creds, id(item.id));
  }

  async listPersons(
    creds: CrmCredentials,
    token?: string | null,
    limit?: number,
  ) {
    const result = await this.list(creds, "leads", token, limit);
    const data: CrmContactSyncResult[] = [];
    for (const item of result.data) {
      try {
        data.push(await this.leadDetail(creds, item));
      } catch (error) {
        if (
          !(error instanceof CrmError) ||
          error.code !== "RATE_LIMITED" ||
          !data.length
        )
          throw error;
        // The collection is ordered by id. Resume at the first unread lead.
        return {
          data,
          nextPageToken: String(Number(token ?? 0) + data.length),
        };
      }
    }
    return { data, nextPageToken: result.nextPageToken };
  }

  async listCompanies(
    creds: CrmCredentials,
    token?: string | null,
    limit?: number,
  ) {
    const result = await this.list(creds, "clients", token, limit);
    return {
      data: result.data.map((item) => this.companyView(item)),
      nextPageToken: result.nextPageToken,
    };
  }

  async searchByPhone(
    creds: CrmCredentials,
    raw: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]> {
    const phone = normalizePhoneE164(raw);
    if (!phone) return [];
    const limit = opts?.limit ?? 10;
    const fields = await this.api<Field[]>(creds, "GET", "fields", {
      type: "lead",
    });
    const phoneFields = fields.filter(
      (field) => field.type === "phone" || field.type === "mobile",
    );
    // The noCRM lead filter only searches fields marked as duplicate keys.
    // An incomplete search could attach a call to the wrong lead.
    if (!phoneFields.length || phoneFields.some((field) => !field.is_key))
      throw new CrmError(
        "VALIDATION",
        false,
        "Mark noCRM.io lead phone and mobile fields as keys for duplicate detection to enable phone lookup",
      );

    const values = new Set([phone, phone.slice(1), phoneNationalNumber(phone)]);
    const visited = new Set<string>();
    const exact: CrmRecordMatch[] = [];
    const suffix: CrmRecordMatch[] = [];
    for (const field of phoneFields) {
      for (const value of values) {
        if (!value) continue;
        let token: string | null = null;
        for (let page = 0; page < MAX_SEARCH_PAGES; page++) {
          const result = await this.list(creds, "leads", token, PAGE_SIZE, {
            field_key: field.name,
            field_value: value,
          });
          for (const row of result.data) {
            const leadId = id(row.id);
            if (visited.has(leadId)) continue;
            visited.add(leadId);
            const item = await this.leadDetail(creds, row);
            const isExact = item.phones.some(
              (number) => normalizePhoneE164(number) === phone,
            );
            if (
              isExact ||
              item.phones.some((number) => phoneMatchesSuffix(number, phone))
            ) {
              (isExact ? exact : suffix).push({
                ...item.contact,
                displayName: item.displayName ?? phone,
                phoneNumbers: item.phones,
                emails: item.emails,
                matchedOn: isExact ? "phone_exact" : "phone_suffix",
              });
            }
          }
          if (exact.length >= Math.max(2, limit)) return exact.slice(0, limit);
          token = result.nextPageToken;
          if (!token) break;
        }
        if (token) {
          if (exact.length > 1) return exact.slice(0, limit);
          throw new CrmError(
            "CONFLICT",
            false,
            "noCRM.io phone search returned too many candidates",
          );
        }
      }
    }
    return [...exact, ...suffix].slice(0, limit);
  }

  async searchByEmail(
    creds: CrmCredentials,
    email: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return [];
    const items = await this.api<Item[]>(creds, "GET", "leads", {
      email: normalized,
      include_unassigned: true,
      limit: opts?.limit ?? 10,
    });
    const details: CrmContactSyncResult[] = [];
    for (const item of items ?? [])
      details.push(await this.leadDetail(creds, item));
    return details
      .filter((item) =>
        item.emails.some((value) => value.toLowerCase() === normalized),
      )
      .map((item) => ({
        ...item.contact,
        displayName: item.displayName ?? "",
        phoneNumbers: item.phones,
        emails: item.emails,
        matchedOn: "phone_exact",
      }));
  }

  async upsertPerson(
    creds: CrmCredentials,
    input: CrmPersonInput,
  ): Promise<CrmRecordRef> {
    const phone = await this.searchByPhone(creds, input.phoneE164);
    const exact = phone.filter((item) => item.matchedOn === "phone_exact");
    const results = exact.length
      ? exact
      : input.email
        ? await this.searchByEmail(creds, input.email)
        : [];
    if (results.length > 1 || (!results.length && phone.length))
      throw new CrmError("CONFLICT", false, "noCRM.io lead match is ambiguous");
    if (results[0]) {
      const match = results[0];
      const fields = {
        ...(!match.phoneNumbers.length ? { Phone: input.phoneE164 } : {}),
        ...(!match.emails.length && input.email ? { Email: input.email } : {}),
      };
      if (Object.keys(fields).length)
        await this.api(
          creds,
          "PUT",
          `leads/${id(match.externalId)}`,
          undefined,
          { fields },
        );
      return { externalId: match.externalId, externalType: "person" };
    }
    const item = await this.api<Item>(creds, "POST", "leads", undefined, {
      title:
        input.displayName ||
        [input.firstName, input.lastName].filter(Boolean).join(" ") ||
        input.phoneE164,
      description: fieldLines({
        Firstname: input.firstName,
        Lastname: input.lastName,
        Phone: input.phoneE164,
        Email: input.email,
        Job: input.jobTitle,
        Website: input.website,
        Company: input.company,
      }),
      user_id: input.ownerExternalId
        ? Number(id(input.ownerExternalId))
        : undefined,
    });
    return this.record(item, "person");
  }

  async upsertCompany(
    creds: CrmCredentials,
    input: CrmCompanyInput,
  ): Promise<CrmRecordRef> {
    let token: string | null = null;
    let company: CrmRecordRef | undefined;
    for (let page = 0; page < MAX_SEARCH_PAGES; page++) {
      const result = await this.listCompanies(creds, token);
      for (const item of result.data.filter(
        (value) => value.name.toLowerCase() === input.name.toLowerCase(),
      )) {
        if (company)
          throw new CrmError(
            "CONFLICT",
            false,
            "noCRM.io client match is ambiguous",
          );
        company = item.company;
      }
      if (!result.nextPageToken) {
        if (company) return company;
        const item = await this.api<Item>(creds, "POST", "clients", undefined, {
          name: input.name,
          description: fieldLines({
            Phone: input.phoneE164,
            Website: input.website ?? input.domain,
          }),
        });
        return this.record(item, "company");
      }
      token = result.nextPageToken;
    }
    throw new CrmError(
      "CONFLICT",
      false,
      "noCRM.io client lookup exceeded the reconciliation limit",
    );
  }

  async addNote(
    creds: CrmCredentials,
    input: CrmNoteInput,
  ): Promise<CrmRecordRef> {
    const record = lead([
      { externalId: input.recordId, externalType: input.recordType },
    ]);
    const path = `leads/${id(record.externalId)}/comments`;
    const reference = input.idempotencyKey
      ? crmActivityReference(input.idempotencyKey)
      : null;
    if (reference) {
      const notes = await this.api<Array<Item & { content: string | null }>>(
        creds,
        "GET",
        path,
      );
      const existing = notes?.find((item) => item.content?.includes(reference));
      if (existing) return this.record(existing, "person");
    }
    const body = [input.title, input.body.slice(0, NOTE_LIMIT), reference]
      .filter(Boolean)
      .join("\n\n");
    return this.record(
      await this.api(creds, "POST", path, undefined, {
        content: textToHtml(body),
      }),
      "person",
    );
  }

  async logCall(
    creds: CrmCredentials,
    input: CrmCallLogInput,
  ): Promise<CrmCallLogResult> {
    const records = [...input.linkedRecords];
    if (
      !records.some((record) => record.externalType === "person") &&
      input.needsPersonCreation
    )
      records.push(
        await this.upsertPerson(creds, {
          ...input.needsPersonCreation,
          ownerExternalId: input.ownerExternalId,
        }),
      );
    const record = lead(records);
    const startedAt = input.startedAt.toISOString();
    const body = [
      startedAt,
      input.from,
      input.to,
      input.outcomeLabel,
      input.dispositionName,
      input.notes,
      input.summary,
      input.transcript,
    ]
      .filter(Boolean)
      .join("\n\n");
    const recordingUrl = safeHttpUrl(input.recordingUrl);
    if (!this.partnerKey || !input.from || !input.to) {
      const note = await this.addNote(creds, {
        body: [recordingUrl, body].filter(Boolean).join("\n\n"),
        title: `Ringee ${input.direction} call`,
        recordId: record.externalId,
        recordType: "person",
        idempotencyKey: input.idempotencyKey,
      });
      return { record, activityId: note.externalId };
    }
    const endedAt =
      input.endedAt && input.endedAt.getTime() > input.startedAt.getTime()
        ? input.endedAt.toISOString()
        : undefined;
    const result = await this.api<{ id: number }>(
      creds,
      "POST",
      `leads/${id(record.externalId)}/call`,
      undefined,
      {
        called_number: input.to ?? undefined,
        from_number: input.from ?? undefined,
        direction: input.direction,
        started_at: startedAt,
        ended_at: endedAt,
        feedback: body.slice(0, NOTE_LIMIT),
        record_link: recordingUrl ?? undefined,
        ext_call_key: crmActivityReference(input.idempotencyKey),
        user_id: input.ownerExternalId
          ? Number(id(input.ownerExternalId))
          : undefined,
      },
      { "X-API-PARTNER-KEY": this.partnerKey },
    );
    return { record, activityId: result?.id ? id(result.id) : null };
  }

  async upsertMeeting(
    creds: CrmCredentials,
    input: CrmMeetingInput,
  ): Promise<CrmMeetingSyncResult> {
    const record = lead(input.linkedRecords);
    const note = await this.addNote(creds, {
      recordId: record.externalId,
      recordType: "person",
      title: input.title,
      body: [
        input.startAt.toISOString(),
        input.endAt.toISOString(),
        input.description,
        safeHttpUrl(input.meetingUrl),
      ]
        .filter(Boolean)
        .join("\n\n"),
      idempotencyKey: input.idempotencyKey,
    });
    return { ref: note, syncMode: "nocrm_lead_comment" };
  }

  async uploadRecording(
    creds: CrmCredentials,
    input: CrmRecordingUploadInput,
  ): Promise<CrmRecordingUploadResult> {
    const record = lead(input.linkedRecords);
    const path = `leads/${id(record.externalId)}/attachments`;
    const name = `${crmActivityReference(input.idempotencyKey).replace(/ /g, "-")}.mp3`;
    const attachments = await this.api<Attachment[]>(creds, "GET", path);
    const existing = attachments?.find((item) => item.name === name);
    if (existing)
      return {
        ref: record,
        externalFileId: id(existing.id),
        syncMode: "file_upload",
      };
    const form = new FormData();
    form.set(
      "attachment",
      new Blob([Uint8Array.from(input.fileBuffer)], {
        type: input.fileMimeType,
      }),
      name,
    );
    const host = accountHost(creds.providerMetadata?.accountHost);
    const item = await this.withRateLimit(this.redis, host, RATE_WINDOW, () =>
      this.requestMultipart<Attachment>({
        method: "POST",
        url: `https://${host}/api/v2/${path}`,
        headers: this.headers(creds),
        formData: form,
        publicNetwork: true,
      }),
    );
    return {
      ref: record,
      externalFileId: id(item.id),
      syncMode: "file_upload",
    };
  }
}
