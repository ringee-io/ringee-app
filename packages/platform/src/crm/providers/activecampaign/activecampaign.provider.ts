import type { RedisService } from "../../../redis/redis.service";
import {
  AbstractCrmProvider,
  type CrmHttpRequest,
  type CrmRateLimitCache,
} from "../../abstract-provider";
import { crmActivityReference } from "../../activity-reference";
import { CrmError } from "../../errors";
import { safeHttpUrl } from "../../html";
import { normalizePhoneE164, phoneMatchesSuffix } from "../../phone";
import type {
  CrmCallLogInput,
  CrmCallLogResult,
  CrmCapabilities,
  CrmCompanyInput,
  CrmCompanyMatch,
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
  CrmTaskInput,
  CrmTokenSet,
  CrmWorkspaceInfo,
} from "../../types";

const HOST =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:api-us1\.com|api-eu1\.com|activehosted\.com)$/;
const PAGE_SIZE = 100;
const MAX_MATCH_PAGES = 10;
const NOTE_LIMIT = 10_000;
const RATE_LIMIT = { seconds: 1, requests: 5 };
type User = {
  id: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  localZoneid?: string;
};
type Contact = {
  id: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  email?: string;
  orgid?: string | number;
  userid?: string | number;
};
type Account = {
  id: string;
  name: string;
  accountUrl?: string;
  fields?: { customFieldId: string | number; fieldValue: unknown }[];
};
type Note = {
  id: string;
  note: string;
  relid: string | number;
  reltype: string;
};
type Task = {
  id: string;
  note: string;
  relid: string | number;
  reltype: string;
};
type TaskType = { id: string; title: string };
type FieldValue = { field: string; contact: string; value: unknown };
type Field = { id: string; title: string };
type Page<K extends string, T> = Record<K, T[]> & { meta?: { total?: string } };

function id(input: unknown): string {
  const value =
    typeof input === "number" && Number.isSafeInteger(input)
      ? String(input)
      : input;
  if (typeof value !== "string" || !/^[1-9]\d{0,15}$/.test(value))
    throw new CrmError("VALIDATION", false, "invalid ActiveCampaign record id");
  return value;
}

function apiHost(input: unknown): string {
  if (typeof input !== "string" || input.length > 253)
    throw new CrmError(
      "VALIDATION",
      false,
      "Enter the ActiveCampaign Developer API URL",
    );
  const value = input.trim();
  const host = /^https:\/\/([a-z0-9.-]+)(?:\/api\/3)?\/?$/i
    .exec(value)?.[1]
    ?.toLowerCase();
  if (!host || !HOST.test(host))
    throw new CrmError(
      "VALIDATION",
      false,
      "Enter the ActiveCampaign Developer API URL",
    );
  return host;
}

function ref(input: unknown, type: CrmRecordRef["externalType"]): CrmRecordRef {
  return { externalId: id(input), externalType: type };
}

function target(records: CrmRecordRef[]): CrmRecordRef {
  const record =
    records.find((item) => item.externalType === "person") ??
    records.find((item) => item.externalType === "company");
  if (!record)
    throw new CrmError(
      "VALIDATION",
      false,
      "ActiveCampaign activity requires a linked record",
    );
  return record;
}

function relationType(
  type: CrmRecordRef["externalType"],
): "Subscriber" | "CustomerAccount" {
  if (type === "person") return "Subscriber";
  if (type === "company") return "CustomerAccount";
  throw new CrmError(
    "VALIDATION",
    false,
    "ActiveCampaign activity requires a contact or account",
  );
}

function websiteDomain(value?: string | null) {
  const url = value
    ? safeHttpUrl(value.includes("://") ? value : "https://" + value)
    : null;
  return url ? new URL(url).hostname.replace(/^www\./, "") : null;
}

function body(text: string, key?: string) {
  const suffix = key ? "\n\n" + crmActivityReference(key) : "";
  return text.slice(0, NOTE_LIMIT - suffix.length) + suffix;
}

/** The API stores task dates with the authenticated user's UTC offset. */
function taskDate(date: Date, timeZone: unknown): string {
  const options: Intl.DateTimeFormatOptions = {
    timeZone: "UTC",
    timeZoneName: "longOffset",
  };
  if (typeof timeZone === "string") options.timeZone = timeZone;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", options);
  } catch {
    return date.toISOString();
  }
  const zone = formatter
    .formatToParts(date)
    .find((part) => part.type === "timeZoneName")?.value;
  const offset = /^GMT([+-])(\d{2}):(\d{2})$/.exec(zone ?? "");
  if (!offset) return date.toISOString().replace("Z", "+00:00");
  const [, sign, hours, minutes] = offset;
  const shifted = new Date(
    date.getTime() +
      (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) * 60_000,
  );
  return shifted.toISOString().replace("Z", sign + hours + ":" + minutes);
}

export class ActiveCampaignProvider extends AbstractCrmProvider {
  readonly type = "activecampaign" as const;
  readonly acceptsApiKey = true;
  readonly capabilities: CrmCapabilities = {
    supportsCompanies: true,
    supportsTasks: true,
    supportsLists: true,
    supportsMeetings: true,
    supportsRecordingUpload: false,
    supportsRecordingUrl: true,
    supportsTranscript: true,
    supportsCallObject: false,
    supportsOwnerAssignment: false,
    maxNoteLength: NOTE_LIMIT,
    rateLimit: { requestsPerMinute: 300, burst: 5 },
  };

  constructor(
    private readonly redis: Pick<RedisService, "getOrSet"> & CrmRateLimitCache,
  ) {
    super();
  }

  getAuthorizationUrl(): string {
    throw new CrmError(
      "VALIDATION",
      false,
      "ActiveCampaign requires an API key",
    );
  }
  async exchangeCode(): Promise<CrmTokenSet> {
    throw new CrmError(
      "VALIDATION",
      false,
      "ActiveCampaign requires an API key",
    );
  }
  async refreshToken(): Promise<CrmTokenSet> {
    throw CrmError.auth("ActiveCampaign API keys cannot be refreshed");
  }

  protected classifyHttpError(
    status: number,
    response?: unknown,
    retryAfter?: string | null,
  ): CrmError {
    const code = (response as { errors?: { code?: string }[] } | undefined)
      ?.errors?.[0]?.code;
    if (status === 422 && code === "duplicate")
      return new CrmError(
        "CONFLICT",
        false,
        "ActiveCampaign contact already exists",
      );
    if (status === 403)
      return new CrmError(
        "VALIDATION",
        false,
        "ActiveCampaign permission or plan restrictions",
      );
    return CrmError.fromHttp(status, undefined, retryAfter);
  }

  private host(creds: CrmCredentials) {
    // Persist the validated API URL. A provider-supplied related-resource link is never used.
    return apiHost(creds.providerMetadata?.accountHost);
  }

  private api<T>(
    creds: CrmCredentials,
    method: CrmHttpRequest["method"],
    path: string,
    query?: CrmHttpRequest["query"],
    data?: unknown,
  ): Promise<T> {
    const host = this.host(creds);
    return this.withRateLimit(
      this.redis,
      creds.accountId || host,
      RATE_LIMIT,
      () =>
        this.request<T>({
          method,
          url: "https://" + host + "/api/3/" + path,
          query,
          body: data,
          publicNetwork: true,
          headers: { "Api-Token": creds.accessToken },
        }),
    );
  }

  private isRestricted(err: unknown) {
    return (
      err instanceof CrmError &&
      (err.code === "VALIDATION" || err.code === "NOT_FOUND")
    );
  }

  async getWorkspaceInfo(creds: CrmCredentials): Promise<CrmWorkspaceInfo> {
    const host = this.host(creds);
    const { user } = await this.api<{ user: User }>(creds, "GET", "users/me");
    await this.api(creds, "GET", "contacts", { limit: 1 });
    const companyAccess = await this.api(creds, "GET", "accounts", { limit: 1 })
      .then(() => true)
      .catch((error: unknown) => {
        if (this.isRestricted(error)) return false;
        throw error;
      });
    const taskTypes = await this.readTaskTypes(creds);
    return {
      accountId: host,
      accountName: host,
      capabilities: {
        supportsCompanies: companyAccess,
        supportsTasks: !!this.followUpType(taskTypes),
      },
      metadata: {
        accountHost: "https://" + host,
        userId: id(user.id),
        timeZone: user.localZoneid ?? "UTC",
        callTaskType:
          taskTypes.find((type) => /^call$/i.test(type.title))?.id ?? null,
        meetingTaskType:
          taskTypes.find((type) => /^meeting$/i.test(type.title))?.id ?? null,
      },
    };
  }

  private nextOffset<T>(
    rows: T[],
    total: string | undefined,
    offset: number,
    limit: number,
  ): string | null {
    return rows.length === limit &&
      (total === undefined || offset + rows.length < Number(total))
      ? String(offset + rows.length)
      : null;
  }

  private async readAll<K extends string, T>(
    creds: CrmCredentials,
    path: string,
    collection: K,
    query: CrmHttpRequest["query"] = {},
  ): Promise<T[]> {
    const results: T[] = [];
    let offset: string | null = "0";
    for (let page = 0; page < MAX_MATCH_PAGES && offset !== null; page++) {
      const response: Page<K, T> = await this.api(creds, "GET", path, {
        ...query,
        offset,
        limit: PAGE_SIZE,
      });
      results.push(...response[collection]);
      offset = this.nextOffset(
        response[collection],
        response.meta?.total,
        Number(offset),
        PAGE_SIZE,
      );
    }
    if (offset !== null)
      throw new CrmError(
        "CONFLICT",
        false,
        "ActiveCampaign result exceeds the reconciliation limit",
      );
    return results;
  }

  async listMembers(creds: CrmCredentials): Promise<CrmOwnerRef[]> {
    const users = await this.readAll<"users", User>(creds, "users", "users");
    return users.map((user) => ({
      externalId: id(user.id),
      name: [user.firstName, user.lastName].filter(Boolean).join(" ") || null,
      email: user.email ?? null,
    }));
  }

  async listLists(creds: CrmCredentials): Promise<CrmListRef[]> {
    const lists = await this.readAll<
      "lists",
      { id: string; name: string; active_subscribers?: string }
    >(creds, "lists", "lists");
    return lists.map((item) => ({
      externalId: id(item.id),
      name: item.name,
      memberCount: Number(item.active_subscribers) || undefined,
    }));
  }

  private match(
    contact: Contact,
    matchedOn: CrmRecordMatch["matchedOn"],
  ): CrmRecordMatch {
    return {
      ...ref(contact.id, "person"),
      displayName: [contact.firstName, contact.lastName]
        .filter(Boolean)
        .join(" "),
      phoneNumbers: contact.phone ? [contact.phone] : [],
      emails: contact.email ? [contact.email] : [],
      matchedOn,
    };
  }

  private person(
    contact: Contact,
    values: FieldValue[] = [],
    fieldNames?: ReadonlyMap<string, string>,
    jobTitle?: string | null,
  ): CrmContactSyncResult {
    const match = this.match(contact, "phone_exact");
    return {
      contact: ref(contact.id, "person"),
      displayName: match.displayName,
      phones: match.phoneNumbers,
      emails: match.emails,
      firstName: contact.firstName ?? null,
      lastName: contact.lastName ?? null,
      jobTitle: jobTitle ?? null,
      owner:
        contact.userid && String(contact.userid) !== "0"
          ? { externalId: id(contact.userid), name: null, email: null }
          : null,
      company:
        contact.orgid && String(contact.orgid) !== "0"
          ? ref(contact.orgid, "company")
          : null,
      customFields: Object.fromEntries(
        values.flatMap((item) => {
          const name = fieldNames?.get(String(item.field));
          return name && String(item.contact) === String(contact.id)
            ? [[name, item.value]]
            : [];
        }),
      ),
      raw: contact,
    };
  }

  private async contactFieldNames(creds: CrmCredentials) {
    const { fields } = await this.api<{ fields: Field[] }>(
      creds,
      "GET",
      "fields",
      {
        all: 1,
        exclude_field_options: 1,
        exclude_field_rel: 1,
      },
    );
    const ids = new Set(fields.map((field) => String(field.id)));
    const titles = new Map<string, number>();
    for (const { title } of fields)
      titles.set(title, (titles.get(title) ?? 0) + 1);
    return new Map(
      fields.map(({ id, title }) => [
        String(id),
        titles.get(title) === 1 && !ids.has(title) ? title : String(id),
      ]),
    );
  }

  private company(account: Account): CrmCompanySyncResult {
    const website = account.accountUrl ?? null;
    return {
      company: ref(account.id, "company"),
      name: account.name,
      website,
      domain: websiteDomain(website),
      phone: null,
      industry: null,
      size: null,
      customFields: Object.fromEntries(
        (account.fields ?? []).map((item) => [
          String(item.customFieldId),
          item.fieldValue,
        ]),
      ),
      raw: account,
    };
  }

  private async contact(creds: CrmCredentials, externalId: string) {
    const response = await this.api<{
      contact: Contact;
      fieldValues?: FieldValue[];
    }>(creds, "GET", "contacts/" + id(externalId));
    if (String(response.contact?.id) !== externalId)
      throw new CrmError(
        "NOT_FOUND",
        false,
        "ActiveCampaign contact not found",
      );
    return response;
  }

  async fetchPerson(creds: CrmCredentials, externalId: string) {
    const { contact, fieldValues } = await this.contact(creds, externalId);
    let jobTitle: string | null = null;
    if (contact.orgid && String(contact.orgid) !== "0") {
      const result = await this.api<{
        accountContacts: {
          account: string;
          contact: string;
          jobTitle?: string;
        }[];
      }>(creds, "GET", "accountContacts", {
        "filters[contact]": externalId,
        limit: 2,
      });
      jobTitle =
        result.accountContacts.find(
          (item) =>
            String(item.contact) === externalId &&
            String(item.account) === String(contact.orgid),
        )?.jobTitle ?? null;
    }
    const fieldNames = fieldValues?.length
      ? await this.contactFieldNames(creds)
      : undefined;
    return this.person(contact, fieldValues, fieldNames, jobTitle);
  }

  async fetchCompany(creds: CrmCredentials, externalId: string) {
    const { account } = await this.api<{ account: Account }>(
      creds,
      "GET",
      "accounts/" + id(externalId),
    );
    if (String(account?.id) !== externalId)
      throw new CrmError(
        "NOT_FOUND",
        false,
        "ActiveCampaign account not found",
      );
    return this.company(account);
  }

  async listPersons(
    creds: CrmCredentials,
    token?: string | null,
    limit = PAGE_SIZE,
  ): Promise<CrmPagedResult<CrmContactSyncResult>> {
    const offset = Number(token ?? 0);
    const page = await this.api<Page<"contacts", Contact>>(
      creds,
      "GET",
      "contacts",
      {
        limit,
        offset,
        "orders[id]": "ASC",
      },
    );
    const data: CrmContactSyncResult[] = [];
    let fieldNames: ReadonlyMap<string, string> | undefined;
    for (const contact of page.contacts) {
      const { fieldValues } = await this.api<{ fieldValues: FieldValue[] }>(
        creds,
        "GET",
        `contacts/${id(contact.id)}/fieldValues`,
      );
      if (fieldValues?.length)
        fieldNames ??= await this.contactFieldNames(creds);
      data.push(this.person(contact, fieldValues, fieldNames));
    }
    return {
      data,
      nextPageToken: this.nextOffset(
        page.contacts,
        page.meta?.total,
        offset,
        limit,
      ),
    };
  }

  async listCompanies(
    creds: CrmCredentials,
    token?: string | null,
    limit = PAGE_SIZE,
  ): Promise<CrmPagedResult<CrmCompanySyncResult>> {
    const offset = Number(token ?? 0);
    const page = await this.api<Page<"accounts", Account>>(
      creds,
      "GET",
      "accounts",
      { limit, offset },
    );
    return {
      data: page.accounts.map((account) => this.company(account)),
      nextPageToken: this.nextOffset(
        page.accounts,
        page.meta?.total,
        offset,
        limit,
      ),
    };
  }

  async searchByPhone(
    creds: CrmCredentials,
    input: string,
    opts?: { limit?: number },
  ) {
    const phone = normalizePhoneE164(input);
    if (!phone) return [];
    const candidates = await this.readAll<"contacts", Contact>(
      creds,
      "contacts",
      "contacts",
      { "orders[id]": "ASC" },
    );
    return candidates
      .flatMap((item) => {
        if (!item.phone) return [];
        if (normalizePhoneE164(item.phone) === phone)
          return [this.match(item, "phone_exact")];
        return phoneMatchesSuffix(item.phone, phone)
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
    const matches = await this.readAll<"contacts", Contact>(
      creds,
      "contacts",
      "contacts",
      { email },
    );
    return matches
      .filter((item) => item.email?.toLowerCase() === email)
      .slice(0, opts?.limit ?? 10)
      .map((item) => this.match(item, "phone_exact"));
  }

  async searchCompanyByDomain(
    creds: CrmCredentials,
    input: string,
  ): Promise<CrmCompanyMatch[]> {
    const domain = websiteDomain(input);
    if (!domain) return [];
    const candidates = await this.readAll<"accounts", Account>(
      creds,
      "accounts",
      "accounts",
      { search: domain },
    );
    return candidates
      .filter((item) => websiteDomain(item.accountUrl) === domain)
      .map((item) => ({
        ...ref(item.id, "company"),
        name: item.name,
        domain,
        matchedOn: "domain_exact",
      }));
  }

  async upsertPerson(
    creds: CrmCredentials,
    input: CrmPersonInput,
  ): Promise<CrmRecordRef> {
    const possible = await this.searchByPhone(creds, input.phoneE164);
    const exact = possible.filter((item) => item.matchedOn === "phone_exact");
    const matches = exact.length
      ? exact
      : input.email
        ? await this.searchByEmail(creds, input.email)
        : [];
    if (matches.length > 1 || (!matches.length && possible.length))
      throw new CrmError(
        "CONFLICT",
        false,
        "ActiveCampaign contact match is ambiguous",
      );
    if (matches[0]) {
      const { contact } = await this.contact(creds, matches[0].externalId);
      const patch = {
        ...(!contact.phone ? { phone: input.phoneE164 } : {}),
        ...(!contact.email && input.email ? { email: input.email } : {}),
      };
      if (Object.keys(patch).length)
        await this.api(creds, "PUT", "contacts/" + id(contact.id), undefined, {
          contact: patch,
        });
      return ref(contact.id, "person");
    }
    try {
      const { contact } = await this.api<{ contact: Contact }>(
        creds,
        "POST",
        "contacts",
        undefined,
        {
          contact: {
            email: input.email || undefined,
            allowNullEmail: !input.email || undefined,
            phone: input.phoneE164,
            firstName: input.firstName || input.displayName || undefined,
            lastName: input.lastName || undefined,
          },
        },
      );
      return ref(contact.id, "person");
    } catch (error) {
      if (
        !(error instanceof CrmError) ||
        error.code !== "CONFLICT" ||
        !input.email
      )
        throw error;
      const found = await this.searchByEmail(creds, input.email);
      if (found.length !== 1) throw error;
      return ref(found[0].externalId, "person");
    }
  }

  async upsertCompany(
    creds: CrmCredentials,
    input: CrmCompanyInput,
  ): Promise<CrmRecordRef> {
    const website =
      safeHttpUrl(input.website) ??
      (input.domain ? safeHttpUrl("https://" + input.domain) : null);
    const matches = website
      ? await this.searchCompanyByDomain(creds, website)
      : [];
    const names = matches.length
      ? []
      : (
          await this.readAll<"accounts", Account>(
            creds,
            "accounts",
            "accounts",
            { search: input.name },
          )
        ).filter(
          (item) => item.name.toLowerCase() === input.name.toLowerCase(),
        );
    const ids = matches.length
      ? matches.map((item) => item.externalId)
      : names.map((item) => item.id);
    if (ids.length > 1)
      throw new CrmError(
        "CONFLICT",
        false,
        "ActiveCampaign account match is ambiguous",
      );
    if (ids[0]) {
      const existing = await this.fetchCompany(creds, id(ids[0]));
      if (!existing.website && website)
        await this.api(creds, "PUT", "accounts/" + id(ids[0]), undefined, {
          account: { accountUrl: website },
        });
      return ref(ids[0], "company");
    }
    const { account } = await this.api<{ account: Account }>(
      creds,
      "POST",
      "accounts",
      undefined,
      { account: { name: input.name, accountUrl: website ?? undefined } },
    );
    return ref(account.id, "company");
  }

  private async addOrUpdateNote(
    creds: CrmCredentials,
    record: CrmRecordRef,
    text: string,
    key?: string,
    replace = false,
  ) {
    const relid = id(record.externalId);
    const reltype = relationType(record.externalType);
    const noteText = body(text, key);
    if (key) {
      const marker = crmActivityReference(key);
      let offset: string | null = "0";
      for (let page = 0; page < MAX_MATCH_PAGES && offset !== null; page++) {
        const response: Page<"notes", Note> = await this.api(
          creds,
          "GET",
          "notes",
          {
            "filters[relid]": relid,
            "filters[reltype]": reltype,
            "orders[cdate]": "DESC",
            limit: PAGE_SIZE,
            offset,
          },
        );
        const saved = response.notes.find(
          (item) =>
            String(item.relid) === relid &&
            item.reltype === reltype &&
            item.note?.includes(marker),
        );
        if (saved) {
          if (replace && saved.note !== noteText)
            await this.api(creds, "PUT", "notes/" + id(saved.id), undefined, {
              note: { note: noteText },
            });
          return {
            ref: ref(saved.id, record.externalType),
            applied: replace || saved.note === noteText,
          };
        }
        offset = this.nextOffset(
          response.notes,
          response.meta?.total,
          Number(offset),
          PAGE_SIZE,
        );
      }
      if (offset !== null)
        throw new CrmError(
          "CONFLICT",
          false,
          "ActiveCampaign note lookup exceeded the reconciliation limit",
        );
    }
    const { note } = await this.api<{ note: Note }>(
      creds,
      "POST",
      "notes",
      undefined,
      { note: { relid, reltype, note: noteText } },
    );
    return { ref: ref(note.id, record.externalType), applied: true };
  }

  async addNote(
    creds: CrmCredentials,
    input: CrmNoteInput,
  ): Promise<CrmRecordRef> {
    const note = await this.addOrUpdateNote(
      creds,
      ref(input.recordId, input.recordType),
      [input.title, input.body].filter(Boolean).join("\n\n"),
      input.idempotencyKey,
    );
    return note.ref;
  }

  async logCall(
    creds: CrmCredentials,
    input: CrmCallLogInput,
  ): Promise<CrmCallLogResult> {
    const records = [...input.linkedRecords];
    if (!records.length && input.needsPersonCreation)
      records.push(await this.upsertPerson(creds, input.needsPersonCreation));
    const record = target(records);
    const text = [
      "Ringee " + input.direction + " call",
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
    const type = creds.providerMetadata?.callTaskType;
    if (type && record.externalType === "person") {
      const activity = await this.writeActivityTask(creds, record, {
        title: "Ringee " + input.direction + " call",
        type: id(type),
        key: input.idempotencyKey,
        start: input.startedAt,
        end: input.endedAt,
        text,
        status: 1,
      });
      return {
        record,
        activityId: activity.ref.externalId,
        dispositionApplied: activity.applied,
      };
    }
    const activity = await this.addOrUpdateNote(
      creds,
      record,
      text,
      input.idempotencyKey,
    );
    return {
      record,
      activityId: activity.ref.externalId,
      dispositionApplied: activity.applied,
    };
  }

  async upsertMeeting(
    creds: CrmCredentials,
    input: CrmMeetingInput,
  ): Promise<CrmMeetingSyncResult> {
    const record = target(input.linkedRecords);
    const text = [
      input.title,
      input.description,
      input.startAt.toISOString(),
      input.endAt.toISOString(),
      safeHttpUrl(input.meetingUrl),
    ]
      .filter(Boolean)
      .join("\n\n");
    const type = creds.providerMetadata?.meetingTaskType;
    if (type && record.externalType === "person") {
      const activity = await this.writeActivityTask(creds, record, {
        title: input.title,
        type: id(type),
        key: input.idempotencyKey,
        start: input.startAt,
        end: input.endAt,
        text,
        status: 0,
      });
      return { ref: activity.ref, syncMode: "activecampaign_task" };
    }
    const activity = await this.addOrUpdateNote(
      creds,
      record,
      text,
      input.idempotencyKey,
      true,
    );
    return { ref: activity.ref, syncMode: "activecampaign_note" };
  }

  private async readTaskTypes(creds: CrmCredentials): Promise<TaskType[]> {
    try {
      const { dealTasktypes } = await this.api<{ dealTasktypes: TaskType[] }>(
        creds,
        "GET",
        "dealTasktypes",
      );
      return dealTasktypes;
    } catch (error) {
      if (this.isRestricted(error)) return [];
      throw error;
    }
  }

  private followUpType(types: TaskType[]): TaskType | undefined {
    return types.find((item) =>
      /^(task|follow[ -]?up|to[ -]?do|reminder)$/i.test(item.title),
    );
  }

  private async findTask(
    creds: CrmCredentials,
    record: CrmRecordRef,
    key: string,
  ) {
    const marker = crmActivityReference(key);
    const relid = id(record.externalId);
    const reltype = relationType(record.externalType);
    const tasks = await this.readAll<"dealTasks", Task>(
      creds,
      "dealTasks",
      "dealTasks",
      {
        "filters[relid]": relid,
        "filters[reltype]": reltype,
        "filters[note]": marker,
      },
    );
    return tasks.find(
      (item) =>
        String(item.relid) === relid &&
        item.reltype === reltype &&
        item.note?.includes(marker),
    );
  }

  private async writeActivityTask(
    creds: CrmCredentials,
    record: CrmRecordRef,
    input: {
      title: string;
      text: string;
      type: string;
      key: string;
      start: Date;
      end?: Date | null;
      status: 0 | 1;
    },
  ) {
    const existing = await this.findTask(creds, record, input.key);
    const zone = creds.providerMetadata?.timeZone;
    const fields = {
      title: input.title,
      note: body(input.text, input.key),
      duedate: taskDate(input.start, zone),
      edate:
        input.end && input.end >= input.start
          ? taskDate(input.end, zone)
          : undefined,
    };
    if (existing) {
      if (!input.status) {
        await this.api(
          creds,
          "PUT",
          "dealTasks/" + id(existing.id),
          undefined,
          {
            dealTask: fields,
          },
        );
      }
      return {
        ref: ref(existing.id, record.externalType),
        applied: !input.status || existing.note === fields.note,
      };
    }
    const { dealTask } = await this.api<{ dealTask: Task }>(
      creds,
      "POST",
      "dealTasks",
      undefined,
      {
        dealTask: {
          ...fields,
          ownerType: "contact",
          relid: id(record.externalId),
          dealTasktype: input.type,
          status: input.status,
          assignee: id(creds.providerMetadata?.userId),
        },
        shouldValidateAssignee: true,
      },
    );
    return { ref: ref(dealTask.id, record.externalType), applied: true };
  }

  async createTask(
    creds: CrmCredentials,
    input: CrmTaskInput,
  ): Promise<CrmRecordRef> {
    const record = target(input.linkedRecords);
    if (record.externalType !== "person")
      throw new CrmError(
        "VALIDATION",
        false,
        "ActiveCampaign follow-up tasks require a contact",
      );
    const relid = id(record.externalId);
    if (input.idempotencyKey) {
      const existing = await this.findTask(creds, record, input.idempotencyKey);
      if (existing) return ref(existing.id, record.externalType);
    }
    const types = await this.redis.getOrSet(
      "crm:activecampaign:task-types:" + creds.connectionId,
      () => this.readTaskTypes(creds),
      300_000,
    );
    const type = this.followUpType(types);
    if (!type)
      throw new CrmError(
        "VALIDATION",
        false,
        "ActiveCampaign needs an available Task or Follow-up type",
      );
    const email = input.assigneeEmail?.trim().toLowerCase();
    let assignee = creds.providerMetadata?.userId;
    if (email) {
      const users = await this.readAll<"users", User>(creds, "users", "users", {
        search: email,
      });
      assignee =
        users.find((item) => item.email?.toLowerCase() === email)?.id ??
        assignee;
    }
    const { dealTask } = await this.api<{ dealTask: Task }>(
      creds,
      "POST",
      "dealTasks",
      undefined,
      {
        dealTask: {
          title: input.title,
          ownerType: "contact",
          relid,
          dealTasktype: id(type.id),
          duedate: taskDate(
            input.dueAt ?? new Date(),
            creds.providerMetadata?.timeZone,
          ),
          status: 0,
          note: body(input.body || input.title, input.idempotencyKey),
          assignee: id(assignee),
        },
        shouldValidateAssignee: true,
      },
    );
    return ref(dealTask.id, record.externalType);
  }
}
