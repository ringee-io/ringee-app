import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import type { RedisService } from "../../../redis/redis.service";
import {
  AbstractCrmProvider,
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

const ISSUER = "https://auth.monday.com";
const TOKEN_URL = ISSUER + "/oauth_ms/oauth/token";
const API_URL = "https://api.monday.com/v2";
const API_VERSION = "2026-10";
const PAGE_SIZE = 50;
const MAX_LOOKUP_PAGES = 10;
const NOTE_LIMIT = 12_000;
const RATE_LIMIT = { seconds: 60, requests: 300 };

type Column = { id: string; title: string; type: string; archived: boolean };
type Board = { id: string; access_level: string; columns: Column[] };
type Columns = {
  phone?: string;
  email?: string;
  website?: string;
  title?: string;
  relation?: string;
  date?: string;
  people?: string;
};
type Value = {
  id: string;
  text: string | null;
  phone?: string;
  email?: string;
  url?: string;
  linked_items?: Item[];
};
type Item = {
  id: string;
  name: string;
  board: { id: string };
  column_values: Value[];
};
type Boards = {
  contactBoardId: string;
  companyBoardId: string;
  taskBoardId?: string;
};
type ItemPage = { items: Item[]; cursor: string | null };
type Update = {
  id: string;
  body: string;
  assets: { id: string; name: string }[];
};
type GraphError = {
  extensions?: {
    code?: string;
    retry_in_seconds?: number;
    status_code?: number;
  };
  retry_in_seconds?: number;
};
type GraphResponse<T> = { data?: T; errors?: GraphError[] };

const ITEM =
  "id name board { id } column_values { id text ... on PhoneValue { phone } ... on EmailValue { email } ... on LinkValue { url } ... on BoardRelationValue { linked_items { id board { id } } } }";

function id(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9]\d{0,19}$/.test(value))
    throw new CrmError("VALIDATION", false, "invalid monday identifier");
  return value;
}

function selectedBoards(input?: Record<string, unknown>): Boards {
  try {
    const contactBoardId = id(input?.contactBoardId);
    const companyBoardId = id(input?.companyBoardId);
    const taskBoardId = input?.taskBoardId ? id(input.taskBoardId) : undefined;
    if (new Set([contactBoardId, companyBoardId, taskBoardId]).size !== 3)
      throw new Error("duplicate board");
    return { contactBoardId, companyBoardId, taskBoardId };
  } catch {
    throw new BadRequestException(
      "Select distinct monday CRM board IDs for contacts, accounts and optional tasks",
    );
  }
}

function ref(itemId: string, type: CrmRecordRef["externalType"]): CrmRecordRef {
  return { externalId: id(itemId), externalType: type };
}

function target(records: CrmRecordRef[]): CrmRecordRef {
  const record =
    records.find((item) => item.externalType === "person") ??
    records.find((item) => item.externalType === "company");
  if (!record)
    throw new CrmError(
      "VALIDATION",
      false,
      "monday activity requires a linked item",
    );
  return record;
}

function value(item: Item, columnId?: string) {
  return item.column_values.find((column) => column.id === columnId);
}

function phoneColumnValue(phone: string) {
  const countryShortName = parsePhoneNumberFromString(phone)?.country;
  return { phone, countryShortName };
}

function columnText(item: Item, columnId?: string): string | null {
  const column = value(item, columnId);
  return column?.phone || column?.email || column?.url || column?.text || null;
}

function websiteDomain(website?: string | null): string | null {
  const url = website
    ? safeHttpUrl(website.includes("://") ? website : "https://" + website)
    : null;
  return url ? new URL(url).hostname.replace(/^www\./, "") : null;
}

function noteBody(text: string, key?: string) {
  const marker = key ? "\n\n" + crmActivityReference(key) : "";
  return fitWithin(text, (value) => markdownToHtml(value + marker), NOTE_LIMIT);
}

export class MondayProvider extends AbstractCrmProvider {
  readonly type = "monday" as const;
  readonly requiresPkce = true;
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
    rateLimit: { requestsPerMinute: RATE_LIMIT.requests, burst: 40 },
  };

  constructor(
    private readonly config: { clientId?: string; clientSecret?: string },
    private readonly redis: Pick<RedisService, "getOrSet"> & CrmRateLimitCache,
  ) {
    super();
  }

  private assertConfigured() {
    if (!this.config.clientId || !this.config.clientSecret)
      throw new ServiceUnavailableException("monday OAuth is not configured");
  }

  getAuthorizationUrl(params: CrmAuthorizeParams): string {
    this.assertConfigured();
    selectedBoards(params.providerMetadata);
    if (!params.codeChallenge)
      throw new BadRequestException("monday OAuth requires PKCE");
    const url = new URL("/oauth2/authorize", ISSUER);
    url.search = new URLSearchParams({
      client_id: this.config.clientId!,
      redirect_uri: params.redirectUri,
      state: params.state,
      code_challenge: params.codeChallenge,
      code_challenge_method: "S256",
    }).toString();
    return url.toString();
  }

  async exchangeCode(params: CrmExchangeParams): Promise<CrmTokenSet> {
    if (params.providerMetadata?.issuer !== ISSUER || !params.codeVerifier)
      throw CrmError.auth("invalid monday OAuth response");
    const boards = selectedBoards(params.providerMetadata);
    const tokens = await this.token({
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: params.redirectUri,
      code_verifier: params.codeVerifier,
    });
    return { ...tokens, providerMetadata: boards };
  }

  refreshToken(refreshToken: string) {
    return this.token({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
  }

  isRefreshFailureTerminal(error: CrmError) {
    return error.code === "AUTH_REVOKED";
  }

  private async token(params: Record<string, string>): Promise<CrmTokenSet> {
    this.assertConfigured();
    const response = await this.request<{
      access_token: string;
      refresh_token: string;
      expires_in: number;
      scope?: string;
    }>({
      method: "POST",
      url: TOKEN_URL,
      redirect: "error",
      body: {
        ...params,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
      },
    });
    if (
      !response?.access_token ||
      !response.refresh_token ||
      !Number.isFinite(response.expires_in) ||
      response.expires_in <= 0
    ) {
      throw new CrmError(
        "VALIDATION",
        false,
        "monday returned an incomplete token response",
      );
    }
    return {
      accessToken: response.access_token,
      refreshToken: response.refresh_token,
      expiresAt: new Date(Date.now() + response.expires_in * 1000),
      scopes: response.scope?.split(/\s+/),
    };
  }

  protected classifyHttpError(
    status: number,
    body?: unknown,
    retryAfter?: string | null,
  ): CrmError {
    if ((body as { error?: string } | undefined)?.error === "invalid_grant")
      return CrmError.auth("monday OAuth grant was rejected");
    return status === 403
      ? new CrmError("VALIDATION", false, "monday permission denied")
      : CrmError.fromHttp(status, undefined, retryAfter);
  }

  private graphData<T>(result: GraphResponse<T>): T {
    if (result.errors?.length) {
      const errors = result.errors;
      const retry = errors.find((error) =>
        Number.isFinite(
          error.extensions?.retry_in_seconds ?? error.retry_in_seconds,
        ),
      );
      if (retry) {
        const seconds =
          retry.extensions?.retry_in_seconds ?? retry.retry_in_seconds ?? 60;
        throw new CrmError(
          "RATE_LIMITED",
          true,
          "monday API rate limited",
          Math.max(seconds, 1) * 1000,
        );
      }
      const status = errors[0].extensions?.status_code;
      throw this.classifyHttpError(status ?? 400);
    }
    if (!result.data)
      throw new CrmError(
        "TRANSIENT",
        true,
        "monday returned an empty response",
      );
    return result.data;
  }

  private headers(creds: CrmCredentials, key?: string) {
    return {
      ...this.authHeaders(creds.accessToken),
      "API-Version": API_VERSION,
      ...(key
        ? { "Idempotency-Key": crmActivityReference(key).replace(/ /g, "-") }
        : {}),
    };
  }

  private graph<T>(
    creds: CrmCredentials,
    query: string,
    variables: Record<string, unknown> = {},
    key?: string,
  ): Promise<T> {
    return this.withRateLimit(
      this.redis,
      creds.accountId || "oauth",
      RATE_LIMIT,
      async () =>
        this.graphData(
          await this.request<GraphResponse<T>>({
            method: "POST",
            url: API_URL,
            redirect: "error",
            headers: this.headers(creds, key),
            body: { query, variables },
          }),
        ),
    );
  }

  private boardId(
    creds: CrmCredentials,
    type: CrmRecordRef["externalType"],
  ): string {
    if (type === "list")
      throw new CrmError(
        "VALIDATION",
        false,
        "monday activities require a contact or account",
      );
    return id(
      creds.providerMetadata?.[
        type === "person" ? "contactBoardId" : "companyBoardId"
      ],
    );
  }

  private columns(
    creds: CrmCredentials,
    type: "person" | "company" | "task",
  ): Columns {
    return (
      (
        creds.providerMetadata?.columns as Record<string, Columns> | undefined
      )?.[type] ?? {}
    );
  }

  async getWorkspaceInfo(creds: CrmCredentials): Promise<CrmWorkspaceInfo> {
    const selection = selectedBoards(creds.providerMetadata);
    const ids = [
      selection.contactBoardId,
      selection.companyBoardId,
      selection.taskBoardId,
    ].filter(Boolean);
    const data = await this.graph<{
      me: { account: { id: string; name: string } };
      boards: Board[];
    }>(
      creds,
      "query ($ids:[ID!]) { me { account { id name } } boards(ids:$ids) { id access_level columns { id type title archived } } }",
      { ids },
    );
    const boardColumns = (boardId: string): Columns => {
      const board = data.boards.find(
        (item) => item.id === boardId && item.access_level === "edit",
      );
      if (!board)
        throw new CrmError(
          "VALIDATION",
          false,
          "monday authorization must grant edit access to each selected board",
        );
      const available = board.columns.filter((item) => !item.archived);
      const unique = (type: string) => {
        const matches = available.filter((item) => item.type === type);
        return matches.length === 1 ? matches[0].id : undefined;
      };
      return {
        phone: unique("phone"),
        email: unique("email"),
        website: unique("link"),
        title: available.find(
          (item) => item.type === "text" && /^job title$/i.test(item.title),
        )?.id,
        relation: unique("board_relation"),
        date: unique("date"),
        people: unique("people"),
      };
    };
    const person = boardColumns(selection.contactBoardId);
    const company = boardColumns(selection.companyBoardId);
    const task = selection.taskBoardId
      ? boardColumns(selection.taskBoardId)
      : undefined;
    if (!person.phone || !person.email || (task && !task.date)) {
      throw new CrmError(
        "VALIDATION",
        false,
        "monday needs one Phone and Email column on Contacts and one Date column on Tasks",
      );
    }
    const account = data.me?.account;
    return {
      accountId: id(account?.id),
      accountName: account?.name ?? null,
      capabilities: { supportsTasks: !!task },
      metadata: { ...selection, columns: { person, company, task } },
    };
  }

  async listMembers(creds: CrmCredentials): Promise<CrmOwnerRef[]> {
    const { users } = await this.graph<{
      users: Array<{ id: string; name: string; email: string }>;
    }>(
      creds,
      "query { users(limit:200,status:[ACTIVE],kind:non_guests) { id name email } }",
    );
    return users.map((user) => ({
      externalId: id(user.id),
      name: user.name,
      email: user.email,
    }));
  }

  async listLists(creds: CrmCredentials): Promise<CrmListRef[]> {
    const { boards } = await this.graph<{
      boards: Array<{ groups: Array<{ id: string; title: string }> }>;
    }>(
      creds,
      "query ($ids:[ID!]) { boards(ids:$ids) { groups { id title } } }",
      { ids: [this.boardId(creds, "person")] },
    );
    return (boards[0]?.groups ?? []).map((group) => ({
      externalId: group.id,
      name: group.title,
    }));
  }

  private async item(
    creds: CrmCredentials,
    externalId: string,
    type: CrmRecordRef["externalType"],
  ): Promise<Item> {
    const { items } = await this.graph<{ items: Item[] }>(
      creds,
      "query ($ids:[ID!]) { items(ids:$ids) { " + ITEM + " } }",
      { ids: [id(externalId)] },
    );
    const item = items.find(
      (entry) =>
        entry.id === externalId &&
        entry.board?.id === this.boardId(creds, type),
    );
    if (!item)
      throw new CrmError(
        "NOT_FOUND",
        false,
        "monday item was not found on the selected board",
      );
    return item;
  }

  private match(
    creds: CrmCredentials,
    item: Item,
    matchedOn: CrmRecordMatch["matchedOn"],
  ): CrmRecordMatch {
    const columns = this.columns(creds, "person");
    const phone = columnText(item, columns.phone);
    const email = columnText(item, columns.email);
    return {
      ...ref(item.id, "person"),
      displayName: item.name,
      phoneNumbers: phone ? [phone] : [],
      emails: email ? [email] : [],
      matchedOn,
    };
  }

  private person(creds: CrmCredentials, item: Item): CrmContactSyncResult {
    const columns = this.columns(creds, "person");
    const match = this.match(creds, item, "phone_exact");
    const linked = value(item, columns.relation)?.linked_items?.find(
      (entry) => entry.board?.id === this.boardId(creds, "company"),
    );
    return {
      contact: ref(item.id, "person"),
      displayName: item.name,
      phones: match.phoneNumbers,
      emails: match.emails,
      firstName: null,
      lastName: null,
      jobTitle: columnText(item, columns.title),
      owner: null,
      company: linked ? ref(linked.id, "company") : null,
      customFields: this.customFields(item, columns),
      raw: item,
    };
  }

  private company(creds: CrmCredentials, item: Item): CrmCompanySyncResult {
    const columns = this.columns(creds, "company");
    const website = columnText(item, columns.website);
    return {
      company: ref(item.id, "company"),
      name: item.name,
      website,
      domain: websiteDomain(website),
      phone: columnText(item, columns.phone),
      size: null,
      industry: null,
      customFields: this.customFields(item, columns),
      raw: item,
    };
  }

  private customFields(item: Item, columns: Columns): Record<string, unknown> {
    const standard = new Set(Object.values(columns));
    return Object.fromEntries(
      item.column_values
        .filter((entry) => entry.text != null && !standard.has(entry.id))
        .map((entry) => [entry.id, entry.text]),
    );
  }

  async fetchPerson(creds: CrmCredentials, externalId: string) {
    return this.person(creds, await this.item(creds, externalId, "person"));
  }
  async fetchCompany(creds: CrmCredentials, externalId: string) {
    return this.company(creds, await this.item(creds, externalId, "company"));
  }

  private async list(
    creds: CrmCredentials,
    board: string,
    cursor?: string | null,
    limit = PAGE_SIZE,
  ): Promise<ItemPage> {
    if (cursor) {
      const { next_items_page } = await this.graph<{
        next_items_page: ItemPage;
      }>(
        creds,
        "query ($cursor:String!,$limit:Int!) { next_items_page(cursor:$cursor,limit:$limit) { cursor items { " +
          ITEM +
          " } } }",
        { cursor, limit },
      );
      return {
        ...next_items_page,
        items: next_items_page.items.filter((item) => item.board?.id === board),
      };
    }
    const { boards } = await this.graph<{
      boards: Array<{ items_page: ItemPage }>;
    }>(
      creds,
      "query ($board:[ID!],$limit:Int!) { boards(ids:$board) { items_page(limit:$limit) { cursor items { " +
        ITEM +
        " } } } }",
      { board: [board], limit },
    );
    if (!boards[0])
      throw new CrmError("NOT_FOUND", false, "monday CRM board was not found");
    return {
      ...boards[0].items_page,
      items: boards[0].items_page.items.filter(
        (item) => item.board?.id === board,
      ),
    };
  }

  async listPersons(
    creds: CrmCredentials,
    token?: string | null,
    limit?: number,
  ): Promise<CrmPagedResult<CrmContactSyncResult>> {
    const result = await this.list(
      creds,
      this.boardId(creds, "person"),
      token,
      limit,
    );
    return {
      data: result.items.map((item) => this.person(creds, item)),
      nextPageToken: result.cursor,
    };
  }

  async listCompanies(
    creds: CrmCredentials,
    token?: string | null,
    limit?: number,
  ): Promise<CrmPagedResult<CrmCompanySyncResult>> {
    const result = await this.list(
      creds,
      this.boardId(creds, "company"),
      token,
      limit,
    );
    return {
      data: result.items.map((item) => this.company(creds, item)),
      nextPageToken: result.cursor,
    };
  }

  private async findByColumn(
    creds: CrmCredentials,
    board: string,
    column: string | undefined,
    values: string[],
  ): Promise<Item[]> {
    if (!column) return [];
    const { items_page_by_column_values: page } = await this.graph<{
      items_page_by_column_values: ItemPage;
    }>(
      creds,
      "query ($board:ID!,$columns:[ItemsPageByColumnValuesQuery!]) { items_page_by_column_values(board_id:$board,columns:$columns,limit:100) { cursor items { " +
        ITEM +
        " } } }",
      { board, columns: [{ column_id: column, column_values: values }] },
    );
    if (page.cursor)
      throw new CrmError(
        "CONFLICT",
        false,
        "monday field search exceeded 100 candidates",
      );
    return page.items.filter((item) => item.board?.id === board);
  }

  async searchByPhone(
    creds: CrmCredentials,
    input: string,
    opts?: { limit?: number },
  ) {
    const phone = normalizePhoneE164(input);
    if (!phone) return [];
    const digits = phoneNationalNumber(phone) ?? phone.slice(1);
    const items = await this.findByColumn(
      creds,
      this.boardId(creds, "person"),
      this.columns(creds, "person").phone,
      [digits],
    );
    return items
      .flatMap((item) => {
        const result = this.match(creds, item, "phone_exact");
        if (
          result.phoneNumbers.some(
            (number) => normalizePhoneE164(number) === phone,
          )
        )
          return [result];
        return result.phoneNumbers.some((number) =>
          phoneMatchesSuffix(number, phone),
        )
          ? [{ ...result, matchedOn: "phone_suffix" as const }]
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
    const items = await this.findByColumn(
      creds,
      this.boardId(creds, "person"),
      this.columns(creds, "person").email,
      [email],
    );
    return items
      .map((item) => this.match(creds, item, "phone_exact"))
      .filter((item) =>
        item.emails.some((address) => address.toLowerCase() === email),
      )
      .slice(0, opts?.limit ?? 10);
  }

  private async findCompany(
    creds: CrmCredentials,
    domain: string | null,
    name?: string,
  ): Promise<Item[]> {
    const board = this.boardId(creds, "company");
    const website = this.columns(creds, "company").website;
    const byDomain: Item[] = [];
    const byName: Item[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_LOOKUP_PAGES; page++) {
      const result = await this.list(creds, board, cursor, 100);
      byDomain.push(
        ...result.items.filter(
          (item) =>
            domain && websiteDomain(columnText(item, website)) === domain,
        ),
      );
      byName.push(
        ...result.items.filter(
          (item) => name && item.name.trim().toLowerCase() === name,
        ),
      );
      if (!result.cursor) return byDomain.length ? byDomain : byName;
      cursor = result.cursor;
    }
    throw new CrmError(
      "CONFLICT",
      false,
      "monday account search exceeded 1000 items",
    );
  }

  async searchCompanyByDomain(
    creds: CrmCredentials,
    input: string,
  ): Promise<CrmCompanyMatch[]> {
    const domain = websiteDomain(input);
    if (!domain || !this.columns(creds, "company").website) return [];
    return (await this.findCompany(creds, domain)).map((item) => ({
      ...ref(item.id, "company"),
      name: item.name,
      domain,
      matchedOn: "domain_exact",
    }));
  }

  private async createItem(
    creds: CrmCredentials,
    board: string,
    name: string,
    values: Record<string, unknown>,
    key?: string,
  ): Promise<string> {
    const { create_item: item } = await this.graph<{
      create_item: { id: string };
    }>(
      creds,
      "mutation ($board:ID!,$name:String!,$values:JSON!) { create_item(board_id:$board,item_name:$name,column_values:$values) { id } }",
      { board, name: name.slice(0, 255), values: JSON.stringify(values) },
      key,
    );
    return id(item?.id);
  }

  private async updateColumns(
    creds: CrmCredentials,
    item: Item,
    values: Record<string, unknown>,
  ): Promise<void> {
    if (!Object.keys(values).length) return;
    await this.graph(
      creds,
      "mutation ($board:ID!,$item:ID!,$values:JSON!) { change_multiple_column_values(board_id:$board,item_id:$item,column_values:$values) { id } }",
      { board: item.board.id, item: item.id, values: JSON.stringify(values) },
    );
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
        "monday contact match is ambiguous",
      );
    const columns = this.columns(creds, "person");
    const existing = matches[0]
      ? await this.item(creds, matches[0].externalId, "person")
      : null;
    const values: Record<string, unknown> = {};
    if (columns.phone && (!existing || !columnText(existing, columns.phone)))
      values[columns.phone] = phoneColumnValue(input.phoneE164);
    if (
      columns.email &&
      input.email &&
      (!existing || !columnText(existing, columns.email))
    )
      values[columns.email] = { email: input.email, text: input.email };
    if (
      columns.title &&
      input.jobTitle &&
      (!existing || !columnText(existing, columns.title))
    )
      values[columns.title] = input.jobTitle;
    if (existing) {
      await this.updateColumns(creds, existing, values);
      return ref(existing.id, "person");
    }
    const name =
      input.displayName ||
      [input.firstName, input.lastName].filter(Boolean).join(" ") ||
      input.phoneE164;
    return ref(
      await this.createItem(
        creds,
        this.boardId(creds, "person"),
        name,
        values,
        input.idempotencyKey,
      ),
      "person",
    );
  }

  async upsertCompany(
    creds: CrmCredentials,
    input: CrmCompanyInput,
  ): Promise<CrmRecordRef> {
    const website =
      safeHttpUrl(input.website) ??
      (input.domain ? safeHttpUrl("https://" + input.domain) : null);
    const matches = await this.findCompany(
      creds,
      websiteDomain(website),
      input.name.trim().toLowerCase(),
    );
    if (matches.length > 1)
      throw new CrmError(
        "CONFLICT",
        false,
        "monday account match is ambiguous",
      );
    const company = matches[0];
    const columns = this.columns(creds, "company");
    const values: Record<string, unknown> = {};
    if (
      columns.website &&
      website &&
      (!company || !columnText(company, columns.website))
    )
      values[columns.website] = { url: website, text: website };
    if (
      columns.phone &&
      input.phoneE164 &&
      (!company || !columnText(company, columns.phone))
    )
      values[columns.phone] = phoneColumnValue(input.phoneE164);
    if (company) {
      await this.updateColumns(creds, company, values);
      return ref(company.id, "company");
    }
    return ref(
      await this.createItem(
        creds,
        this.boardId(creds, "company"),
        input.name,
        values,
        input.idempotencyKey,
      ),
      "company",
    );
  }

  private async findUpdate(
    creds: CrmCredentials,
    itemId: string,
    key: string,
  ): Promise<Update | undefined> {
    const marker = crmActivityReference(key);
    for (let page = 1; page <= MAX_LOOKUP_PAGES; page++) {
      const { items } = await this.graph<{
        items: Array<{ updates: Update[] }>;
      }>(
        creds,
        "query ($ids:[ID!],$page:Int) { items(ids:$ids) { updates(limit:50,page:$page) { id body assets { id name } } } }",
        { ids: [itemId], page },
      );
      const updates = items[0]?.updates ?? [];
      const existing = updates.find((update) => update.body.includes(marker));
      if (existing || updates.length < PAGE_SIZE) return existing;
    }
    throw new CrmError(
      "CONFLICT",
      false,
      "monday update lookup exceeded the reconciliation limit",
    );
  }

  private async writeUpdate(
    creds: CrmCredentials,
    record: CrmRecordRef,
    text: string,
    key?: string,
    replace = false,
  ): Promise<Update> {
    const item = await this.item(creds, record.externalId, record.externalType);
    const existing = key
      ? await this.findUpdate(creds, item.id, key)
      : undefined;
    const body = noteBody(text, key);
    if (existing) {
      if (replace && existing.body !== body) {
        await this.graph(
          creds,
          "mutation ($id:ID!,$body:String!) { edit_update(id:$id,body:$body) { id } }",
          { id: existing.id, body },
        );
      }
      return existing;
    }
    const { create_update: created } = await this.graph<{
      create_update: { id: string };
    }>(
      creds,
      "mutation ($id:ID!,$body:String!) { create_update(item_id:$id,body:$body) { id } }",
      { id: item.id, body },
      key,
    );
    return { id: id(created?.id), body, assets: [] };
  }

  async addNote(
    creds: CrmCredentials,
    input: CrmNoteInput,
  ): Promise<CrmRecordRef> {
    const update = await this.writeUpdate(
      creds,
      ref(input.recordId, input.recordType),
      [input.title, input.body].filter(Boolean).join("\n\n"),
      input.idempotencyKey,
    );
    return ref(update.id, input.recordType);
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
          idempotencyKey: input.idempotencyKey + ":person",
        }),
      );
    const record = target(records);
    const body = [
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
    const update = await this.writeUpdate(
      creds,
      record,
      body,
      input.idempotencyKey,
    );
    return {
      record,
      activityId: update.id,
      dispositionApplied: update.body === noteBody(body, input.idempotencyKey),
    };
  }

  async upsertMeeting(
    creds: CrmCredentials,
    input: CrmMeetingInput,
  ): Promise<CrmMeetingSyncResult> {
    const record = target(input.linkedRecords);
    const body = [
      input.title,
      input.description,
      input.startAt.toISOString(),
      input.endAt.toISOString(),
      safeHttpUrl(input.meetingUrl),
    ]
      .filter(Boolean)
      .join("\n\n");
    const update = await this.writeUpdate(
      creds,
      record,
      body,
      input.idempotencyKey,
      true,
    );
    return {
      ref: ref(update.id, record.externalType),
      syncMode: "monday_update",
    };
  }

  async createTask(
    creds: CrmCredentials,
    input: CrmTaskInput,
  ): Promise<CrmRecordRef> {
    const record = target(input.linkedRecords);
    const source = await this.item(
      creds,
      record.externalId,
      record.externalType,
    );
    const board = id(creds.providerMetadata?.taskBoardId);
    const columns = this.columns(creds, "task");
    const name = input.idempotencyKey
      ? input.title.slice(0, 190) +
        " " +
        crmActivityReference(input.idempotencyKey)
      : input.title;
    let taskId: string | undefined;
    let cursor: string | null = null;
    if (input.idempotencyKey) {
      for (let page = 0; page < MAX_LOOKUP_PAGES; page++) {
        const result = await this.list(creds, board, cursor, 100);
        const existing = result.items.find((item) => item.name === name);
        if (existing) {
          taskId = id(existing.id);
          break;
        }
        if (!result.cursor) break;
        if (page === MAX_LOOKUP_PAGES - 1)
          throw new CrmError(
            "CONFLICT",
            false,
            "monday task lookup exceeded the reconciliation limit",
          );
        cursor = result.cursor;
      }
    }
    if (!taskId) {
      const values: Record<string, unknown> = {};
      if (columns.date && input.dueAt)
        values[columns.date] = { date: input.dueAt.toISOString().slice(0, 10) };
      const email = input.assigneeEmail?.toLowerCase();
      if (columns.people && email) {
        const { users } = await this.graph<{ users: Array<{ id: string }> }>(
          creds,
          "query ($emails:[String!]) { users(emails:$emails,status:[ACTIVE]) { id } }",
          { emails: [email] },
        );
        const assigned = users.length === 1 ? Number(id(users[0].id)) : 0;
        if (Number.isSafeInteger(assigned) && assigned > 0)
          values[columns.people] = {
            personsAndTeams: [{ id: assigned, kind: "person" }],
          };
      }
      taskId = await this.createItem(
        creds,
        board,
        name,
        values,
        input.idempotencyKey,
      );
    }
    const detailKey = input.idempotencyKey
      ? input.idempotencyKey + ":detail"
      : undefined;
    if (detailKey && (await this.findUpdate(creds, taskId, detailKey)))
      return ref(taskId, record.externalType);
    const taskBody = ["Related CRM item: " + source.name, input.body]
      .filter(Boolean)
      .join("\n\n");
    await this.graph(
      creds,
      "mutation ($id:ID!,$body:String!) { create_update(item_id:$id,body:$body) { id } }",
      { id: taskId, body: noteBody(taskBody, detailKey) },
      detailKey,
    );
    return ref(taskId, record.externalType);
  }

  async uploadRecording(
    creds: CrmCredentials,
    input: CrmRecordingUploadInput,
  ): Promise<CrmRecordingUploadResult> {
    const record = target(input.linkedRecords);
    const update = await this.writeUpdate(
      creds,
      record,
      "Ringee recording",
      input.idempotencyKey,
    );
    const extension = /\.[a-z0-9]{1,8}$/i.exec(input.fileName)?.[0] ?? ".mp3";
    const filename =
      crmActivityReference(input.idempotencyKey).replace(/ /g, "-") + extension;
    const formData = new FormData();
    const existing = update.assets.find((asset) => asset.name === filename);
    if (existing)
      return {
        ref: record,
        externalFileId: id(existing.id),
        syncMode: "file_upload",
      };
    formData.set(
      "query",
      "mutation ($id:ID!,$file:File!) { add_file_to_update(update_id:$id,file:$file) { id } }",
    );
    formData.set("variables", JSON.stringify({ id: update.id }));
    formData.set("map", JSON.stringify({ file: "variables.file" }));
    formData.set(
      "file",
      new Blob([Uint8Array.from(input.fileBuffer)], {
        type: input.fileMimeType,
      }),
      filename,
    );
    const asset = await this.withRateLimit(
      this.redis,
      creds.accountId,
      RATE_LIMIT,
      async () =>
        this.graphData(
          await this.requestMultipart<
            GraphResponse<{ add_file_to_update: { id: string } }>
          >({
            method: "POST",
            url: API_URL + "/file",
            redirect: "error",
            headers: this.headers(creds, input.idempotencyKey + ":file"),
            formData,
          }),
        ),
    );
    return {
      ref: record,
      externalFileId: id(asset.add_file_to_update?.id),
      syncMode: "file_upload",
    };
  }
}
