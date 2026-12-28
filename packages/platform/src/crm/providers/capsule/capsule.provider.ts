import { ServiceUnavailableException } from "@nestjs/common";
import type { RedisService } from "../../../redis/redis.service";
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

const API = "https://api.capsulecrm.com";
const PAGE_SIZE = 100;
const ENTRY_PAGE_SIZE = 50;
const MAX_ACTIVITY_PAGES = 10;
const NOTE_LIMIT = 10_000;
const RATE_WINDOW = { requests: 4000, seconds: 3600 };

type Party = {
  id: number;
  type: "person" | "organisation";
  name?: string;
  firstName?: string;
  lastName?: string;
  jobTitle?: string;
  phoneNumbers?: Array<{ number: string }>;
  emailAddresses?: Array<{ address: string }>;
  websites?: Array<{ url: string }>;
  organisation?: { id: number };
  fields?: Array<{ definition?: { name?: string }; value: unknown }>;
};
type Entry = {
  id: number;
  content?: string;
  attachments?: Array<{ id: number; filename: string }>;
};
type Task = { id: number; detail?: string; party?: { id: number } };

function id(value: number | string): number {
  const result =
    typeof value === "string" && /^\d{1,16}$/.test(value)
      ? Number(value)
      : value;
  if (typeof result !== "number" || !Number.isSafeInteger(result) || result < 1)
    throw new CrmError("VALIDATION", false, "invalid Capsule record id");
  return result;
}

function ref(
  value: number,
  externalType: CrmRecordRef["externalType"],
): CrmRecordRef {
  return { externalId: String(id(value)), externalType };
}

function domain(website?: string | null): string | null {
  const url = website
    ? safeHttpUrl(website.includes("://") ? website : `https://${website}`)
    : null;
  return url ? new URL(url).hostname.replace(/^www\./, "") : null;
}

function target(records: CrmRecordRef[]): CrmRecordRef {
  const item =
    records.find((record) => record.externalType === "person") ??
    records.find((record) => record.externalType === "company");
  if (!item)
    throw new CrmError(
      "VALIDATION",
      false,
      "Capsule activity requires a linked party",
    );
  return item;
}

function content(text: string, key?: string) {
  const suffix = key ? `\n\n${crmActivityReference(key)}` : "";
  return text.slice(0, NOTE_LIMIT - suffix.length) + suffix;
}

function fields(party: Party): Record<string, unknown> {
  return Object.fromEntries(
    (party.fields ?? [])
      .filter((item) => item.definition?.name)
      .map((item) => [item.definition!.name!, item.value]),
  );
}

export class CapsuleProvider extends AbstractCrmProvider {
  readonly type = "capsule" as const;
  readonly capabilities: CrmCapabilities = {
    supportsCompanies: true,
    supportsTasks: true,
    supportsLists: true,
    supportsMeetings: true,
    supportsRecordingUpload: true,
    supportsRecordingUrl: true,
    supportsTranscript: true,
    supportsCallObject: false,
    supportsOwnerAssignment: false,
    maxNoteLength: NOTE_LIMIT,
    rateLimit: { requestsPerMinute: 4000 / 60, burst: 60 },
  };

  constructor(
    private readonly config: { clientId?: string; clientSecret?: string },
    private readonly redis: Pick<RedisService, "getOrSet"> & CrmRateLimitCache,
  ) {
    super();
  }

  private assertConfigured() {
    if (!this.config.clientId || !this.config.clientSecret)
      throw new ServiceUnavailableException("Capsule OAuth is not configured");
  }

  getAuthorizationUrl(params: CrmAuthorizeParams): string {
    this.assertConfigured();
    const url = new URL("/oauth/authorise", API);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: this.config.clientId!,
      redirect_uri: params.redirectUri,
      scope: "read write",
      state: params.state,
    }).toString();
    return url.toString();
  }

  exchangeCode(params: CrmExchangeParams) {
    return this.token({ grant_type: "authorization_code", code: params.code });
  }
  async refreshToken(refreshToken: string, creds?: CrmCredentials) {
    const tokens = await this.token({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
    if (
      creds?.accountId &&
      tokens.providerMetadata?.subdomain !== creds.accountId
    ) {
      throw CrmError.auth("Capsule refresh returned a different account");
    }
    return tokens;
  }
  isRefreshFailureTerminal(error: CrmError) {
    return error.code === "AUTH_REVOKED";
  }

  private async token(data: Record<string, string>): Promise<CrmTokenSet> {
    this.assertConfigured();
    const result = await this.request<{
      access_token: string;
      refresh_token?: string;
      expires_in: number;
      scope?: string;
      subdomain?: string;
    }>({
      method: "POST",
      url: `${API}/oauth/token`,
      redirect: "error",
      body: {
        ...data,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
      },
    });
    if (
      !result?.access_token ||
      !Number.isFinite(result.expires_in) ||
      result.expires_in <= 0
    )
      throw new CrmError(
        "VALIDATION",
        false,
        "Capsule returned an incomplete token response",
      );
    return {
      accessToken: result.access_token,
      refreshToken: result.refresh_token,
      expiresAt: new Date(Date.now() + result.expires_in * 1000),
      scopes: result.scope?.split(/\s+/),
      providerMetadata: result.subdomain
        ? { subdomain: result.subdomain }
        : undefined,
    };
  }

  protected classifyHttpError(
    status: number,
    body?: unknown,
    retryAfter?: string | null,
  ): CrmError {
    if ((body as { error?: string } | undefined)?.error === "invalid_grant")
      return CrmError.auth("Capsule OAuth grant was rejected");
    if (status === 403)
      return new CrmError("VALIDATION", false, "Capsule permission denied");
    return CrmError.fromHttp(status, undefined, retryAfter);
  }

  protected retryAfter(headers: Headers): string | null {
    const reset = headers.get("x-ratelimit-reset");
    return (
      super.retryAfter(headers) ??
      (reset && /^\d+$/.test(reset)
        ? String(Math.max(1, Number(reset) - Math.floor(Date.now() / 1000)))
        : null)
    );
  }

  private api<T>(
    creds: CrmCredentials,
    method: CrmHttpRequest["method"],
    path: string,
    query?: CrmHttpRequest["query"],
    body?: unknown,
    headers?: CrmHttpRequest["headers"],
  ): Promise<T> {
    return this.withRateLimit(
      this.redis,
      creds.accountId || "oauth",
      RATE_WINDOW,
      () =>
        this.request<T>({
          method,
          url: `${API}/api/v2/${path}`,
          query,
          body,
          redirect: "error",
          headers: { ...this.authHeaders(creds.accessToken), ...headers },
        }),
    );
  }

  async getWorkspaceInfo(creds: CrmCredentials): Promise<CrmWorkspaceInfo> {
    const { site } = await this.api<{
      site: { subdomain: string; name: string };
    }>(creds, "GET", "site");
    if (
      !site?.subdomain ||
      (creds.providerMetadata?.subdomain &&
        creds.providerMetadata.subdomain !== site.subdomain)
    )
      throw CrmError.auth("Capsule workspace did not match OAuth account");
    return {
      accountId: site.subdomain,
      accountName: site.name ?? null,
      metadata: { subdomain: site.subdomain },
    };
  }

  async listMembers(creds: CrmCredentials): Promise<CrmOwnerRef[]> {
    const { users } = await this.api<{
      users: Array<{
        id: number;
        name?: string;
        email?: string;
        active?: boolean;
      }>;
    }>(creds, "GET", "users");
    return (users ?? [])
      .filter((user) => user.active !== false)
      .map((user) => ({
        externalId: String(id(user.id)),
        name: user.name ?? null,
        email: user.email ?? null,
      }));
  }

  async listLists(creds: CrmCredentials): Promise<CrmListRef[]> {
    const result: CrmListRef[] = [];
    for (let page = 1; page <= MAX_ACTIVITY_PAGES; page++) {
      const { tags } = await this.api<{ tags: { id: number; name: string }[] }>(
        creds,
        "GET",
        "parties/tags",
        { page, perPage: PAGE_SIZE },
      );
      result.push(
        ...tags.map((tag) => ({
          externalId: String(id(tag.id)),
          name: tag.name,
        })),
      );
      if (tags.length < PAGE_SIZE) return result;
    }
    throw new CrmError(
      "CONFLICT",
      false,
      "Capsule tag listing exceeded the pagination limit",
    );
  }

  private async findParties(
    creds: CrmCredentials,
    q: string,
  ): Promise<Party[]> {
    const matches: Party[] = [];
    for (let page = 1; page <= MAX_ACTIVITY_PAGES; page++) {
      const { parties } = await this.api<{ parties: Party[] }>(
        creds,
        "GET",
        "parties/search",
        { q, page, perPage: PAGE_SIZE },
      );
      matches.push(...parties);
      if (parties.length < PAGE_SIZE) return matches;
    }
    throw new CrmError(
      "CONFLICT",
      false,
      "Capsule party search exceeded the reconciliation limit",
    );
  }

  private match(
    item: Party,
    matchedOn: CrmRecordMatch["matchedOn"],
  ): CrmRecordMatch {
    return {
      ...ref(item.id, "person"),
      displayName:
        item.name ?? [item.firstName, item.lastName].filter(Boolean).join(" "),
      phoneNumbers: (item.phoneNumbers ?? []).map((number) => number.number),
      emails: (item.emailAddresses ?? []).map((email) => email.address),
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
    const candidates = new Map<number, CrmRecordMatch>();
    const terms = [phone, phoneNationalNumber(phone)].filter(
      (term): term is string => !!term,
    );
    for (const term of new Set(terms)) {
      for (const item of await this.findParties(creds, term)) {
        if (item.type !== "person") continue;
        const numbers = item.phoneNumbers ?? [];
        const exact = numbers.some(
          (number) => normalizePhoneE164(number.number) === phone,
        );
        if (
          exact ||
          numbers.some((number) => phoneMatchesSuffix(number.number, phone))
        )
          candidates.set(
            item.id,
            this.match(item, exact ? "phone_exact" : "phone_suffix"),
          );
      }
    }
    return [...candidates.values()]
      .sort(
        (a, b) =>
          Number(b.matchedOn === "phone_exact") -
          Number(a.matchedOn === "phone_exact"),
      )
      .slice(0, opts?.limit ?? 10);
  }

  async searchByEmail(
    creds: CrmCredentials,
    value: string,
    opts?: { limit?: number },
  ): Promise<CrmRecordMatch[]> {
    const email = value.trim().toLowerCase();
    if (!email) return [];
    return (await this.findParties(creds, email))
      .filter(
        (item) =>
          item.type === "person" &&
          item.emailAddresses?.some(
            (entry) => entry.address.toLowerCase() === email,
          ),
      )
      .slice(0, opts?.limit ?? 10)
      .map((item) => this.match(item, "phone_exact"));
  }

  async searchCompanyByDomain(
    creds: CrmCredentials,
    value: string,
  ): Promise<CrmCompanyMatch[]> {
    const normalized = domain(value);
    if (!normalized) return [];
    return (await this.findParties(creds, normalized))
      .filter(
        (item) =>
          item.type === "organisation" &&
          item.websites?.some((website) => domain(website.url) === normalized),
      )
      .map((item) => ({
        ...ref(item.id, "company"),
        name: item.name ?? "",
        domain: normalized,
        matchedOn: "domain_exact",
      }));
  }

  private async getParty(
    creds: CrmCredentials,
    externalId: string,
    type: Party["type"],
  ) {
    const { party } = await this.api<{ party: Party }>(
      creds,
      "GET",
      `parties/${id(externalId)}`,
      { embed: "fields,organisation" },
    );
    if (party?.type !== type || party.id !== id(externalId))
      throw new CrmError("NOT_FOUND", false, "Capsule party not found");
    return party;
  }

  private personView(item: Party): CrmContactSyncResult {
    const { phoneNumbers, emails, displayName, ...contact } = this.match(
      item,
      "phone_exact",
    );
    return {
      contact: { externalId: contact.externalId, externalType: "person" },
      phones: phoneNumbers,
      emails,
      displayName,
      firstName: item.firstName ?? null,
      lastName: item.lastName ?? null,
      jobTitle: item.jobTitle ?? null,
      owner: null,
      company: item.organisation ? ref(item.organisation.id, "company") : null,
      customFields: fields(item),
      raw: item,
    };
  }

  private companyView(item: Party): CrmCompanySyncResult {
    const website = item.websites?.[0]?.url ?? null;
    return {
      company: ref(item.id, "company"),
      name: item.name ?? "",
      domain: domain(website),
      website,
      phone: item.phoneNumbers?.[0]?.number ?? null,
      industry: null,
      size: null,
      customFields: fields(item),
      raw: item,
    };
  }

  async fetchPerson(creds: CrmCredentials, externalId: string) {
    return this.personView(await this.getParty(creds, externalId, "person"));
  }
  async fetchCompany(creds: CrmCredentials, externalId: string) {
    return this.companyView(
      await this.getParty(creds, externalId, "organisation"),
    );
  }

  private async list(
    creds: CrmCredentials,
    type: Party["type"],
    token?: string | null,
    limit = PAGE_SIZE,
  ): Promise<CrmPagedResult<Party>> {
    const page = Number(token ?? 1);
    const { parties } = await this.api<{ parties: Party[] }>(
      creds,
      "GET",
      "parties",
      { page, perPage: limit, embed: "fields,organisation" },
    );
    return {
      data: parties.filter((item) => item.type === type),
      nextPageToken: parties.length === limit ? String(page + 1) : null,
    };
  }

  async listPersons(
    creds: CrmCredentials,
    token?: string | null,
    limit?: number,
  ) {
    const result = await this.list(creds, "person", token, limit);
    return {
      data: result.data.map((item) => this.personView(item)),
      nextPageToken: result.nextPageToken,
    };
  }

  async listCompanies(
    creds: CrmCredentials,
    token?: string | null,
    limit?: number,
  ) {
    const result = await this.list(creds, "organisation", token, limit);
    return {
      data: result.data.map((item) => this.companyView(item)),
      nextPageToken: result.nextPageToken,
    };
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
      throw new CrmError(
        "CONFLICT",
        false,
        "Capsule contact match is ambiguous",
      );
    const phoneNumbers = [{ type: "Work", number: input.phoneE164 }];
    const emailAddresses = input.email
      ? [{ type: "Work", address: input.email }]
      : undefined;
    if (matches[0]) {
      const existing = await this.getParty(
        creds,
        matches[0].externalId,
        "person",
      );
      const party = {
        ...(!existing.phoneNumbers?.length ? { phoneNumbers } : {}),
        ...(!existing.emailAddresses?.length && emailAddresses
          ? { emailAddresses }
          : {}),
      };
      if (Object.keys(party).length)
        await this.api(creds, "PUT", `parties/${id(existing.id)}`, undefined, {
          party,
        });
      return ref(existing.id, "person");
    }
    const { party } = await this.api<{ party: Party }>(
      creds,
      "POST",
      "parties",
      undefined,
      {
        party: {
          type: "person",
          firstName: input.firstName ?? undefined,
          lastName: input.lastName || input.displayName || input.phoneE164,
          jobTitle: input.jobTitle ?? undefined,
          phoneNumbers,
          emailAddresses,
        },
      },
    );
    return ref(party.id, "person");
  }

  async upsertCompany(
    creds: CrmCredentials,
    input: CrmCompanyInput,
  ): Promise<CrmRecordRef> {
    const website =
      safeHttpUrl(input.website) ??
      (input.domain ? safeHttpUrl(`https://${input.domain}`) : null);
    const identified = website
      ? await this.searchCompanyByDomain(creds, website)
      : [];
    const matches = identified.length
      ? identified.map((item) => item.externalId)
      : (await this.findParties(creds, input.name))
          .filter(
            (item) =>
              item.type === "organisation" &&
              item.name?.toLowerCase() === input.name.toLowerCase(),
          )
          .map((item) => String(item.id));
    if (matches.length > 1)
      throw new CrmError(
        "CONFLICT",
        false,
        "Capsule organization match is ambiguous",
      );
    const websites = website
      ? [{ type: "Work", address: website, service: "URL" }]
      : undefined;
    const phoneNumbers = input.phoneE164
      ? [{ type: "Work", number: input.phoneE164 }]
      : undefined;
    if (matches[0]) {
      const existing = await this.getParty(creds, matches[0], "organisation");
      const patch = {
        ...(!existing.websites?.length && websites ? { websites } : {}),
        ...(!existing.phoneNumbers?.length && phoneNumbers
          ? { phoneNumbers }
          : {}),
      };
      if (Object.keys(patch).length)
        await this.api(creds, "PUT", `parties/${id(existing.id)}`, undefined, {
          party: patch,
        });
      return ref(existing.id, "company");
    }
    const { party } = await this.api<{ party: Party }>(
      creds,
      "POST",
      "parties",
      undefined,
      {
        party: {
          type: "organisation",
          name: input.name,
          websites,
          phoneNumbers,
        },
      },
    );
    return ref(party.id, "company");
  }

  private async activityType(
    creds: CrmCredentials,
    name: "Call" | "Meeting",
  ): Promise<number | undefined> {
    const types = await this.redis.getOrSet(
      `crm:capsule:activity-types:${creds.accountId}`,
      async () => {
        const { activityTypes } = await this.api<{
          activityTypes: { id: number; name: string }[];
        }>(creds, "GET", "activitytypes");
        return activityTypes ?? [];
      },
      300_000,
    );
    return types.find((item) => item.name.toLowerCase() === name.toLowerCase())
      ?.id;
  }

  private async entryByReference(
    creds: CrmCredentials,
    record: CrmRecordRef,
    key: string,
  ): Promise<Entry | undefined> {
    const marker = crmActivityReference(key);
    for (let page = 1; page <= MAX_ACTIVITY_PAGES; page++) {
      const { entries } = await this.api<{ entries: Entry[] }>(
        creds,
        "GET",
        `parties/${id(record.externalId)}/entries`,
        { page, perPage: ENTRY_PAGE_SIZE },
      );
      const found = entries.find((entry) => entry.content?.includes(marker));
      if (found || entries.length < ENTRY_PAGE_SIZE) return found;
    }
    throw new CrmError(
      "CONFLICT",
      false,
      "Capsule entry lookup exceeded the reconciliation limit",
    );
  }

  private async writeEntry(
    creds: CrmCredentials,
    record: CrmRecordRef,
    data: Record<string, unknown>,
  ): Promise<Entry> {
    const { entry } = await this.api<{ entry: Entry }>(
      creds,
      "POST",
      "entries",
      undefined,
      {
        entry: { type: "note", party: { id: id(record.externalId) }, ...data },
      },
    );
    return entry;
  }

  async addNote(
    creds: CrmCredentials,
    input: CrmNoteInput,
  ): Promise<CrmRecordRef> {
    const record = target([
      { externalId: input.recordId, externalType: input.recordType },
    ]);
    const existing = input.idempotencyKey
      ? await this.entryByReference(creds, record, input.idempotencyKey)
      : undefined;
    const entry =
      existing ??
      (await this.writeEntry(creds, record, {
        content: content(
          [input.title, input.body].filter(Boolean).join("\n\n"),
          input.idempotencyKey,
        ),
      }));
    return ref(entry.id, record.externalType);
  }

  async logCall(
    creds: CrmCredentials,
    input: CrmCallLogInput,
  ): Promise<CrmCallLogResult> {
    const records = [...input.linkedRecords];
    if (!records.length && input.needsPersonCreation)
      records.push(await this.upsertPerson(creds, input.needsPersonCreation));
    const record = target(records);
    const existing = await this.entryByReference(
      creds,
      record,
      input.idempotencyKey,
    );
    if (existing) return { record, activityId: String(id(existing.id)) };
    const body = [
      `Ringee ${input.direction} call`,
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
    const entry = await this.writeEntry(creds, record, {
      content: content(body, input.idempotencyKey),
      activityType: await this.activityType(creds, "Call"),
      entryAt: input.startedAt.toISOString(),
    });
    return {
      record,
      activityId: String(id(entry.id)),
      dispositionApplied: true,
    };
  }

  async createTask(
    creds: CrmCredentials,
    input: CrmTaskInput,
  ): Promise<CrmRecordRef> {
    const record = target(input.linkedRecords);
    if (input.idempotencyKey) {
      const marker = crmActivityReference(input.idempotencyKey);
      for (let page = 1; page <= MAX_ACTIVITY_PAGES; page++) {
        const { tasks } = await this.api<{ tasks: Task[] }>(
          creds,
          "GET",
          "tasks",
          {
            page,
            perPage: PAGE_SIZE,
            embed: "party",
            status: "open,pending,completed",
          },
        );
        const existing = tasks.find(
          (task) =>
            task.party?.id === id(record.externalId) &&
            task.detail?.includes(marker),
        );
        if (existing) return ref(existing.id, record.externalType);
        if (tasks.length < PAGE_SIZE) break;
        if (page === MAX_ACTIVITY_PAGES)
          throw new CrmError(
            "CONFLICT",
            false,
            "Capsule task lookup exceeded the reconciliation limit",
          );
      }
    }
    const email = input.assigneeEmail?.toLowerCase();
    const owner =
      email &&
      (await this.listMembers(creds)).find(
        (user) => user.email?.toLowerCase() === email,
      );
    const { task } = await this.api<{ task: Task }>(
      creds,
      "POST",
      "tasks",
      undefined,
      {
        task: {
          description: input.title,
          detail: content(input.body ?? "", input.idempotencyKey),
          dueOn: (input.dueAt ?? new Date()).toISOString().slice(0, 10),
          party: { id: id(record.externalId) },
          owner: owner ? { id: id(owner.externalId) } : undefined,
        },
      },
    );
    return ref(task.id, record.externalType);
  }

  async upsertMeeting(
    creds: CrmCredentials,
    input: CrmMeetingInput,
  ): Promise<CrmMeetingSyncResult> {
    const record = target(input.linkedRecords);
    const existing = await this.entryByReference(
      creds,
      record,
      input.idempotencyKey,
    );
    const body = [
      input.title,
      input.description,
      input.startAt.toISOString(),
      input.endAt.toISOString(),
      safeHttpUrl(input.meetingUrl),
    ]
      .filter(Boolean)
      .join("\n\n");
    const data = {
      content: content(body, input.idempotencyKey),
      entryAt: input.startAt.toISOString(),
      activityType: await this.activityType(creds, "Meeting"),
    };
    if (existing) {
      await this.api(creds, "PUT", `entries/${id(existing.id)}`, undefined, {
        entry: data,
      });
      return {
        ref: ref(existing.id, record.externalType),
        syncMode: "capsule_activity",
      };
    }
    const entry = await this.writeEntry(creds, record, data);
    return {
      ref: ref(entry.id, record.externalType),
      syncMode: "capsule_activity",
    };
  }

  async uploadRecording(
    creds: CrmCredentials,
    input: CrmRecordingUploadInput,
  ): Promise<CrmRecordingUploadResult> {
    const record = target(input.linkedRecords);
    const existing = await this.entryByReference(
      creds,
      record,
      input.idempotencyKey,
    );
    if (existing?.attachments?.[0])
      return {
        ref: record,
        externalFileId: String(id(existing.attachments[0].id)),
        syncMode: "file_upload",
      };
    const extension = /\.[a-z0-9]{1,8}$/i.exec(input.fileName)?.[0] ?? ".mp3";
    const filename =
      crmActivityReference(input.idempotencyKey).replace(/ /g, "-") + extension;
    const { upload } = await this.api<{ upload: { token: string } }>(
      creds,
      "POST",
      "attachments/upload",
      undefined,
      input.fileBuffer,
      {
        "Content-Type": input.fileMimeType,
        "Content-Length": String(input.fileBuffer.length),
        "X-Attachment-Filename": encodeURIComponent(filename),
      },
    );
    const data = {
      content: content("Ringee recording", input.idempotencyKey),
      attachments: [{ token: upload.token }],
    };
    const entry = existing
      ? (
          await this.api<{ entry: Entry }>(
            creds,
            "PUT",
            `entries/${id(existing.id)}`,
            undefined,
            { entry: data },
          )
        ).entry
      : await this.writeEntry(creds, record, data);
    return {
      ref: record,
      externalFileId: entry.attachments?.[0]
        ? String(id(entry.attachments[0].id))
        : null,
      syncMode: "file_upload",
    };
  }
}
