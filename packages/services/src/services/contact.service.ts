import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  Call,
  CallOutcome,
  CompanyRepository,
  Contact,
  ContactAffiliationRepository,
  ContactNote,
  ContactRepository,
  CrmConnection,
  Prisma,
  TagRepository,
} from "@ringee/database";
import {
  AddNoteDto,
  CreateContactDto,
  type ExecutionContext,
  UpdateContactDto,
  OwnershipContext,
  CSV_IMPORT_CONFIG,
  CsvContactRow,
  CsvImportFormat,
  CsvImportResult,
  CsvRowError,
  normalizePhoneE164,
  readCsvHeader,
  splitCsvRecords,
  validateCsvRow,
} from "@ringee/platform";
import { CustomIntegrationOutboundService } from "./custom-integrations/custom-integration-outbound.service";
import { buildNoteEventData } from "./custom-integrations/custom-integration-event-builders";
import { CrmConnectionService } from "./crm/crm-connection.service";
import { CrmContactSyncService } from "./crm/crm-contact-sync.service";
import { CrmMatchingService } from "./crm/crm-matching.service";

/**
 * How long the dialer waits on the CRM before falling back to a bare contact.
 * A slow or degraded CRM must never delay placing a call; the contact created
 * on timeout is enriched and linked by the next sync pass anyway.
 */
const CRM_LOOKUP_TIMEOUT_MS = 4000;

/** `Contact.email` is a `VarChar(100)`; a longer address would fail the insert. */
const EMAIL_MAX = 100;

/**
 * How many times an upsert resolves its number again when the contact it found
 * had its number changed before the update. Two edits racing each other settle
 * well within this; a contact that keeps moving is answered with a conflict.
 */
const UPSERT_RESOLVE_ATTEMPTS = 3;

type ContactContext = OwnershipContext &
  Partial<Pick<ExecutionContext, "credential" | "memberScopeUserId">>;

/** The default attribution for a new contact created by a programmable client. */
function programmableContactSource(ctx: ContactContext) {
  switch (ctx.credential?.method) {
    case "integration_key":
      return "api";
    case "personal_key":
    case "oauth":
      return "mcp";
  }
}

export class ContactDeleteConfirmationError extends BadRequestException {
  constructor(
    readonly reason: "flag" | "phone",
    message: string,
  ) {
    super(message);
  }
}

/**
 * What a calling surface already knows about the person it is about to dial.
 *
 * Everything is optional and nothing is authoritative: it fills blanks on the
 * contact, it never overwrites what somebody typed or what a CRM synced.
 */
export interface ContactIdentityHint {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  /** Attribution for a contact this hint creates, e.g. `ai-voice-agent`. */
  source?: string;
}

/** A hint reduced to the columns a contact actually stores. */
interface ContactIdentity {
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
}

/** A contacts CSV, read and checked but not written yet. */
export interface ParsedContactsCsv {
  /** Data rows in the file, header excluded. */
  totalRows: number;
  /** The valid rows in file order; a number repeated in the file only once. */
  rows: CsvContactRow[];
  errors: CsvRowError[];
}

/** What importing a CSV did, plus every contact its valid rows resolved to. */
export interface ContactsCsvImport {
  result: CsvImportResult;
  /** One per valid row, in file order: created now or already there. */
  contactIds: string[];
}

@Injectable()
export class ContactService {
  constructor(
    private readonly repo: ContactRepository,
    private readonly tagRepo: TagRepository,
    private readonly companyRepo: CompanyRepository,
    private readonly affiliationRepo: ContactAffiliationRepository,
    private readonly customIntegrationOutbound: CustomIntegrationOutboundService,
    private readonly crmConnections: CrmConnectionService,
    private readonly crmMatching: CrmMatchingService,
    private readonly crmContactSync: CrmContactSyncService,
  ) {}

  async createContact(
    ctx: ContactContext,
    dto: CreateContactDto,
  ): Promise<Contact> {
    const exists = await this.repo.findByPhone(ctx, dto.phoneNumber);

    if (exists) {
      throw new BadRequestException("Contact already exists");
    }

    const tagIds = await this.validateOwnedTagIds(ctx, dto.tagIds);

    // The look-up above is only the fast answer. The write is the same locked
    // find-or-create the upsert uses, so a create racing another create or an
    // upsert for the number cannot leave the workspace two live contacts:
    // finding one there is the same refusal.
    const { contact, created } = await this.repo.createUnlessPhoneTaken(
      ctx,
      dto.phoneNumber,
      this.contactCreateInput(ctx, dto, tagIds),
    );
    if (!created) throw new BadRequestException("Contact already exists");
    return contact;
  }

  /** The columns, first note and tags a new contact is written with. */
  private contactCreateInput(
    ctx: ContactContext,
    dto: CreateContactDto,
    tagIds: string[],
  ) {
    return {
      name: dto.name,
      firstName: dto.firstName,
      lastName: dto.lastName,
      phoneNumber: dto.phoneNumber,
      email: dto.email,
      company: dto.organization,
      jobTitle: dto.jobTitle,
      locationRegion: dto.state,
      websiteUrl: dto.website,
      revenue: dto.revenue,
      companySize: dto.companySize,
      source: dto.source ?? programmableContactSource(ctx),
      notes: dto.note
        ? {
            create: {
              content: dto.note,
              user: { connect: { id: ctx.userId } },
            },
          }
        : undefined,
      tags:
        tagIds.length > 0
          ? {
              create: tagIds.map((tagId) => ({
                tag: { connect: { id: tagId } },
              })),
            }
          : undefined,
    };
  }

  /** The contact with its history, when it belongs to the workspace. */
  async getContactById(
    ctx: ContactContext,
    id: string,
    memberUserId?: string,
  ): Promise<Contact> {
    const contact = await this.repo.findDetailForOwner(
      ctx,
      id,
      ctx.memberScopeUserId ?? memberUserId,
    );
    if (!contact) throw new NotFoundException("Contact not found");
    return contact;
  }

  async findContactByIdForOwner(
    ctx: OwnershipContext,
    id: string,
  ): Promise<Contact | null> {
    return this.repo.findByIdForOwner(ctx, id);
  }

  async listContacts(
    ctx: ContactContext,
    search?: string,
    sort?: string,
    page = 1,
    limit = 10,
    tagIds?: string[],
    memberUserId?: string,
  ) {
    const programmable = programmableContactSource(ctx) !== undefined;
    const query = programmable ? search?.trim() : search;
    return this.repo.listByOwner(ctx, {
      search: programmable && (!query || query === "*") ? undefined : query,
      sort,
      page,
      limit,
      tagIds,
      memberUserId: ctx.memberScopeUserId ?? memberUserId,
    });
  }

  /**
   * Find contacts whose calls reached one of the given outcomes (conversion /
   * engagement signals). Read-only; powers ICP learning from who already
   * bought or engaged. See {@link ContactRepository.listByCallOutcome} for the
   * `match` ("any" | "last") and reachability semantics.
   */
  async findContactsByCallOutcome(
    ctx: OwnershipContext,
    options: {
      outcomes: CallOutcome[];
      match?: "any" | "last";
      includeUnreachable?: boolean;
      page?: number;
      limit?: number;
      /** Authenticated member scope, as for call history (WRK-003). */
      memberUserId?: string;
    },
  ) {
    return this.repo.listByCallOutcome(ctx, options);
  }

  async updateContact(
    ctx: OwnershipContext,
    id: string,
    dto: Partial<UpdateContactDto>,
  ): Promise<Contact> {
    await this.ensureOwned(ctx, id);
    const tagIds = dto.tagIds
      ? await this.validateOwnedTagIds(ctx, dto.tagIds)
      : undefined;

    if (dto.phoneNumber) {
      // Every number sent is checked and written in one step, under the lock a
      // create or an upsert takes on the number, so a move racing either — or
      // another move — cannot leave two live contacts with it. That includes
      // the number the contact had when it was read: it may have been moved
      // since and the number given to another contact.
      const saved = await this.repo.updateUnlessPhoneTaken(
        ctx,
        id,
        dto.phoneNumber,
        this.contactUpdateData(dto),
        tagIds,
      );
      if (saved === "taken") {
        throw new BadRequestException("Contact already exists");
      }
      if (!saved) throw new NotFoundException("Contact not found");
      return saved;
    }

    const saved = await this.repo.updateForOwner(
      ctx,
      id,
      { ...this.contactUpdateData(dto), phoneNumber: undefined },
      tagIds,
    );
    if (!saved) throw new NotFoundException("Contact not found");
    return saved;
  }

  /** A configured qualification action changes only the contact's CRM status. */
  async updateQualificationStatus(
    ctx: OwnershipContext,
    id: string,
    status: string,
  ): Promise<Contact> {
    await this.ensureOwned(ctx, id);
    if (typeof status !== "string" || !status.trim() || status.length > 60)
      throw new BadRequestException(
        "Choose a contact status of at most 60 characters.",
      );
    return this.repo.update(id, { status: status.trim() });
  }

  /** The contact columns a change writes; a key left out is left alone. */
  private contactUpdateData(dto: Partial<UpdateContactDto>) {
    return {
      name: dto.name,
      firstName: dto.firstName,
      lastName: dto.lastName,
      phoneNumber: dto.phoneNumber,
      email: dto.email,
      company: dto.organization,
      jobTitle: dto.jobTitle,
      locationRegion: dto.state,
      websiteUrl: dto.website,
      revenue: dto.revenue,
      companySize: dto.companySize,
      source: dto.source,
    };
  }

  /**
   * Creates the contact for a phone number, or updates the one that already has
   * it (HOOK-009). The number is the key, so a request is safe to send twice —
   * a workflow that reads the same sheet row again, a CRM that re-fires.
   *
   * Only what the caller actually supplied is written: a blank, `null` or
   * absent value never erases what is stored, and `note` is recorded when the
   * contact is created and never again, so a retry does not stack the same
   * note. A new contact's source defaults to its credential's attribution;
   * an existing contact keeps its source unless the caller names another.
   */
  async upsertContact(
    ctx: ContactContext,
    dto: CreateContactDto,
  ): Promise<{ contact: Contact; created: boolean }> {
    // Validated before the write takes its lock, so a bad tag never holds one.
    const tagIds = await this.validateOwnedTagIds(ctx, dto.tagIds);
    const createInput = this.contactCreateInput(ctx, dto, tagIds);
    // The number is the key. The contact found for it is updated only while
    // it still has that number: one whose number was changed in between is no
    // longer this request's contact, so the number is resolved again.
    for (let attempt = 0; attempt < UPSERT_RESOLVE_ATTEMPTS; attempt++) {
      // Find-or-create in one step: two requests for a new number settle on
      // one contact (the repository serialises them).
      const { contact, created } = await this.repo.createUnlessPhoneTaken(
        ctx,
        dto.phoneNumber,
        createInput,
      );
      if (created) return { contact, created: true };
      const updated = await this.updateSuppliedFields(
        ctx,
        contact,
        dto,
        tagIds,
      );
      if (updated) return { contact: updated, created: false };
    }
    throw new ConflictException(
      "The contact for this number kept changing while it was being saved. Send the request again.",
    );
  }

  /**
   * Writes what the caller supplied onto the contact found for the number,
   * only while it still has that number. `null` when it no longer does. Tags
   * the request names are replaced in the same transaction, on that contact.
   */
  private async updateSuppliedFields(
    ctx: OwnershipContext,
    existing: Contact,
    dto: CreateContactDto,
    tagIds: string[],
  ): Promise<Contact | null> {
    const supplied = Object.fromEntries(
      Object.entries(dto).filter(
        ([key, value]) =>
          key !== "note" &&
          key !== "tagIds" &&
          value !== null &&
          value !== undefined &&
          (typeof value !== "string" || value.trim() !== ""),
      ),
    ) as Partial<CreateContactDto>;
    return this.repo.updateForOwner(
      ctx,
      existing.id,
      // The number is the key: it is matched, never written here.
      { ...this.contactUpdateData(supplied), phoneNumber: undefined },
      dto.tagIds ? tagIds : undefined,
      existing.phoneNumber,
    );
  }

  /**
   * Deletes a contact after matching its phone number (HOOK-009). Personal
   * key and OAuth callers also send an explicit confirmation (MCP-002).
   */
  async deleteConfirmed(
    ctx: ContactContext,
    contactId: string,
    confirmPhoneNumber: string | undefined,
    confirm?: boolean,
  ): Promise<Contact> {
    const contact = await this.ensureOwned(ctx, contactId);
    const requiresFlag =
      ctx.credential?.method === "personal_key" ||
      ctx.credential?.method === "oauth";
    if (requiresFlag && confirm !== true) {
      throw new ContactDeleteConfirmationError(
        "flag",
        "confirm must be the literal boolean true to delete a contact.",
      );
    }
    if (!confirmPhoneNumber || confirmPhoneNumber !== contact.phoneNumber) {
      throw new ContactDeleteConfirmationError(
        "phone",
        "confirm_phone_number must be the contact's phone number. Read the contact first and send its phoneNumber to delete it.",
      );
    }
    // The delete itself is conditional on what was confirmed: a contact whose
    // number changed, or that was deleted, since it was read is left alone.
    const deleted = await this.repo.softDeleteIfPhone(
      ctx,
      contact.id,
      confirmPhoneNumber,
    );
    if (!deleted) {
      throw new BadRequestException(
        "The contact changed since it was read, so it was not deleted. Read it again and send its current phoneNumber as confirm_phone_number.",
      );
    }
    return deleted;
  }

  async addNoteToContact(userId: string, contactId: string, dto: AddNoteDto) {
    const contact = await this.ensureExists(contactId);
    const note = await this.repo.addNote(contactId, userId, dto.content);
    this.publishNoteCreated(note, contact);
    return note;
  }

  private publishNoteCreated(
    note: ContactNote,
    contact: Pick<
      Contact,
      "id" | "userId" | "organizationId" | "phoneNumber" | "fullName" | "email"
    >,
  ) {
    void this.customIntegrationOutbound.enqueue({
      // The contact's workspace receives it; in an organization the event
      // names the member who wrote the note, not whoever created the contact.
      ctx: contact.organizationId
        ? { userId: note.userId, organizationId: contact.organizationId }
        : { userId: contact.userId, organizationId: null },
      eventEnum: "note_created",
      subjectId: note.id,
      data: buildNoteEventData(note, contact),
    });
  }

  /** A note the caller writes on one of their workspace's contacts. */
  async addNoteForOwner(
    ctx: OwnershipContext,
    contactId: string,
    dto: AddNoteDto,
  ) {
    const saved = await this.repo.addNoteForOwner(ctx, contactId, dto.content);
    if (!saved) throw new NotFoundException("Contact not found");
    this.publishNoteCreated(saved.note, saved.contact);
    return saved.note;
  }

  /**
   * A note an agent wrote with a call's outcome — the post-call view, a
   * campaign wrap-up, a magic-link session — is also a note on the call's
   * contact, the way the mobile app has always saved its call notes. That puts
   * it in front of whoever calls the contact next and publishes it as
   * `note.created`.
   *
   * Idempotent on the note actually stored, not on the call's own copy of it:
   * the call's `outcomeNote` is written first, so a save whose note failed
   * here would otherwise look done to its retry. A note this author already
   * left on the contact since the call began is not added again.
   *
   * `call.contactId` is read off a call its caller already scoped to the
   * workspace, never taken from a client.
   */
  async addCallNote(
    userId: string,
    call: Pick<Call, "contactId" | "createdAt">,
    note: string | null | undefined,
  ): Promise<ContactNote | null> {
    const content = note?.trim();
    if (!content || !call.contactId) return null;
    if (
      await this.repo.hasNoteSince(
        call.contactId,
        userId,
        content,
        call.createdAt,
      )
    )
      return null;
    return this.addNoteToContact(userId, call.contactId, { content });
  }

  async updateLastCall(contactId: string, date: Date): Promise<Contact> {
    await this.ensureExists(contactId);
    return this.repo.updateLastCall(contactId, date);
  }

  async deleteContact(
    ctx: OwnershipContext,
    contactId: string,
  ): Promise<Contact> {
    await this.ensureOwned(ctx, contactId);
    return this.repo.deleteContact(contactId);
  }

  /**
   * Takes back a contact that was just created. False, and nothing deleted,
   * once somebody used it or changed it after `asOf`.
   */
  deleteUnused(
    ctx: OwnershipContext,
    contactId: string,
    asOf: Date,
  ): Promise<boolean> {
    return this.repo.softDeleteIfUnused(ctx, contactId, asOf);
  }

  async deleteNote(ctx: OwnershipContext, contactId: string, noteId: string) {
    await this.ensureOwned(ctx, contactId);
    return this.repo.deleteNote(contactId, noteId);
  }

  /**
   * Get a contact's recent activities: calls, notes, meetings, and tags.
   */
  async getContactActivities(
    ctx: ContactContext,
    contactId: string,
    memberUserId?: string,
  ): Promise<Contact> {
    return this.getContactById(ctx, contactId, memberUserId);
  }

  async findByPhone(
    ctx: OwnershipContext,
    phoneNumber: string,
  ): Promise<Contact | null> {
    return this.repo.findByPhone(ctx, phoneNumber);
  }

  /**
   * Find the contact for a dialed number, pulling it from a connected CRM when
   * Ringee doesn't have it yet.
   *
   * The dialer used to auto-create a bare "Unknown" row here, so a call to a
   * number that the CRM knows perfectly well landed against a nameless contact
   * with no link back to the CRM record — the call history showed "Unknown"
   * and nothing ever reconciled it. Now an exact phone match in the CRM is
   * synced in first, which carries the name, email and the external link.
   *
   * Falls back to a bare contact (blank name, so the UI shows the number) when
   * there is no CRM connection, no match, or the CRM is too slow to wait on.
   *
   * A surface that already knows who it is dialing — an AI voice agent is given
   * the person's name per call — passes a {@link ContactIdentityHint} so the
   * contact it leaves behind in Ringee is a named one instead of a bare number.
   */
  async findOrCreateByPhone(
    ctx: OwnershipContext,
    phoneNumber: string,
    hint?: ContactIdentityHint,
  ): Promise<Contact> {
    const identity = this.readIdentity(hint);

    const existing = await this.repo.findByPhone(ctx, phoneNumber);
    if (existing) return this.fillBlanks(existing, identity);

    phoneNumber = normalizePhoneE164(phoneNumber) ?? phoneNumber;
    const fromCrm = await this.findOrCreateFromCrm(ctx, phoneNumber);
    if (fromCrm) return this.fillBlanks(fromCrm, identity);

    // The CRM path writes the contact row before it resolves the campaign the
    // record named, so it can return null here with the row already persisted
    // — a campaign write that failed, or a sync that ran past the timeout and
    // landed afterwards. Creating blind would leave the workspace two contacts
    // for one number, and the dialer keys on that number.
    const persisted = await this.repo.findByPhone(ctx, phoneNumber);
    if (persisted) return this.fillBlanks(persisted, identity);

    const { contact } = await this.repo.createUnlessPhoneTaken(
      ctx,
      phoneNumber,
      {
        name: identity.name,
        firstName: identity.firstName,
        lastName: identity.lastName,
        fullName: identity.name,
        email: identity.email,
        phoneNumber,
        source: hint?.source ?? "dialer",
      },
    );
    return this.fillBlanks(contact, identity);
  }

  /**
   * Normalizes a caller's hint into the columns a contact actually has.
   * `name` is what every list and call screen renders, so it is composed here
   * rather than left to each surface.
   */
  private readIdentity(hint?: ContactIdentityHint): ContactIdentity {
    const firstName = hint?.firstName?.trim() || null;
    const lastName = hint?.lastName?.trim() || null;
    const email = hint?.email?.trim().slice(0, EMAIL_MAX) || null;
    const name = [firstName, lastName].filter(Boolean).join(" ") || null;
    return { name, firstName, lastName, email };
  }

  /**
   * Writes the hint onto an existing contact, but only where the contact has
   * nothing. A number dialed by an agent is often a contact somebody already
   * curated — or one a CRM owns — and a per-call variable is the weaker source
   * of truth, so it may add a missing name, never replace a present one.
   */
  private async fillBlanks(
    contact: Contact,
    identity: ContactIdentity,
  ): Promise<Contact> {
    const patch: Prisma.ContactUpdateInput = {};
    if (!contact.name && identity.name) patch.name = identity.name;
    if (!contact.fullName && identity.name) patch.fullName = identity.name;
    if (!contact.firstName && identity.firstName) {
      patch.firstName = identity.firstName;
    }
    if (!contact.lastName && identity.lastName) {
      patch.lastName = identity.lastName;
    }
    if (!contact.email && identity.email) patch.email = identity.email;

    if (Object.keys(patch).length === 0) return contact;
    return this.repo.update(contact.id, patch);
  }

  /**
   * Resolve a phone number against every active CRM connection and sync the
   * matched person into Ringee. Best-effort: any failure returns null so the
   * caller falls back to a bare contact rather than failing the call.
   */
  private async findOrCreateFromCrm(
    ctx: OwnershipContext,
    phoneNumber: string,
  ): Promise<Contact | null> {
    const connections = await this.crmConnections
      .listActive(ctx)
      .catch(() => [] as CrmConnection[]);

    for (const connection of connections) {
      const contact = await this.withTimeout(
        this.syncPersonByPhone(connection, ctx, phoneNumber),
      ).catch(() => null);
      if (contact) return contact;
    }

    return null;
  }

  private async syncPersonByPhone(
    connection: CrmConnection,
    ctx: OwnershipContext,
    phoneNumber: string,
  ): Promise<Contact | null> {
    const match = await this.crmMatching.resolveByPhone(
      connection,
      phoneNumber,
    );
    // Only an unambiguous person match is safe to auto-create from; company
    // matches and multi-candidate results stay unlinked for the user to resolve.
    if (match.link?.externalType !== "person") return null;

    const synced = await this.crmContactSync.syncFromCrm(
      connection,
      match.link.externalId,
      ctx,
    );
    if (!synced.contactId) return null;

    return this.repo.findById(synced.contactId);
  }

  private withTimeout<T>(promise: Promise<T>): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), CRM_LOOKUP_TIMEOUT_MS);
    });
    return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
  }

  /**
   * Import contacts from CSV data
   */
  async importContacts(
    ctx: OwnershipContext,
    csvContent: string,
    tagIds?: string[],
    format?: CsvImportFormat,
  ): Promise<CsvImportResult> {
    const validatedTagIds = await this.validateOwnedTagIds(ctx, tagIds);
    const parsed = this.parseContactsCsv(csvContent, format);
    const { result, insertedPhones } = await this.writeImportedRows(
      ctx,
      parsed,
      { resolveContactIds: false },
    );

    // Assign tags to imported contacts if tagIds provided
    if (validatedTagIds.length > 0 && insertedPhones.length > 0) {
      const newContactIds = await this.repo.findContactIdsByPhoneNumbers(
        ctx,
        insertedPhones,
      );
      if (newContactIds.length > 0) {
        await this.tagRepo.assignTagsToContacts(newContactIds, validatedTagIds);
      }
    }

    return result;
  }

  /**
   * Imports rows that {@link parseContactsCsv} already read, exactly as
   * {@link importContacts} does, and also returns the contact each valid row
   * resolved to — created now or already in the workspace — in file order.
   * The contact-list import files them into a list (LIST-003).
   */
  async importParsedContacts(
    ctx: OwnershipContext,
    parsed: ParsedContactsCsv,
  ): Promise<ContactsCsvImport> {
    const { result, contactIds } = await this.writeImportedRows(ctx, parsed, {
      resolveContactIds: true,
    });
    return { result, contactIds };
  }

  /**
   * Reads a contacts CSV without writing anything. A file that cannot be
   * imported at all — empty, too long, missing a required column — throws; a
   * bad row only comes back as an error, so one typo does not sink the file.
   *
   * `format` says which tool wrote the file: Ringee's template, or an Apollo
   * or Prospeo export read through that tool's own columns.
   */
  parseContactsCsv(
    csvContent: string,
    format: CsvImportFormat = "ringee",
  ): ParsedContactsCsv {
    const records = splitCsvRecords(csvContent).filter((record) =>
      record.some((value) => value.trim()),
    );

    if (records.length === 0) {
      throw new BadRequestException("CSV file is empty");
    }

    if (records.length > CSV_IMPORT_CONFIG.MAX_ROWS + 1) {
      throw new BadRequestException(
        `CSV file exceeds maximum of ${CSV_IMPORT_CONFIG.MAX_ROWS} rows`,
      );
    }

    const header = readCsvHeader(records[0], format);
    if (!header.ok) {
      throw new BadRequestException(header.message);
    }

    const errors: CsvRowError[] = [];
    const validContacts: CsvContactRow[] = [];
    const seenPhones = new Set<string>();

    // Parse and validate each row
    for (let i = 1; i < records.length; i++) {
      const rowNum = i + 1;
      const validation = validateCsvRow(header.readRow(records[i]), rowNum);

      if (!validation.valid) {
        errors.push(...validation.errors);
        continue;
      }

      // Check for duplicates within the same file
      const phone = validation.data!.phoneNumber;
      if (seenPhones.has(phone)) {
        continue; // Skip duplicate in same file silently
      }
      seenPhones.add(phone);

      validContacts.push(validation.data!);
    }

    return { totalRows: records.length - 1, rows: validContacts, errors };
  }

  private async writeImportedRows(
    ctx: OwnershipContext,
    parsed: ParsedContactsCsv,
    options: { resolveContactIds: boolean },
  ): Promise<{
    result: CsvImportResult;
    contactIds: string[];
    insertedPhones: string[];
  }> {
    const validContacts = parsed.rows;

    // Process in batches
    let inserted = 0;
    let duplicatesSkipped = 0;
    const insertedPhones: string[] = [];
    const contactIds: string[] = [];

    for (
      let i = 0;
      i < validContacts.length;
      i += CSV_IMPORT_CONFIG.BATCH_SIZE
    ) {
      const batch = validContacts.slice(i, i + CSV_IMPORT_CONFIG.BATCH_SIZE);
      const phonesBatch = batch.map((c) => c.phoneNumber);

      // Check existing in DB
      const existingPhones = await this.repo.findByPhoneNumbers(
        ctx,
        phonesBatch,
      );
      const existingSet = new Set(existingPhones);

      await this.repo.updateImportedSalesProperties(
        ctx,
        batch.filter((contact) => existingSet.has(contact.phoneNumber)),
      );

      // Filter out existing
      const newContacts = batch.filter((c) => !existingSet.has(c.phoneNumber));
      duplicatesSkipped += batch.length - newContacts.length;

      if (newContacts.length > 0) {
        const count = await this.repo.createMany(ctx, newContacts);
        inserted += count;
        // Track inserted phone numbers for tag assignment
        insertedPhones.push(...newContacts.map((c) => c.phoneNumber));
      }

      await this.syncImportedCompanyLinkedinProfiles(ctx, batch);

      if (options.resolveContactIds) {
        contactIds.push(...(await this.resolveImportedIds(ctx, phonesBatch)));
      }
    }

    return {
      result: {
        success: true,
        summary: {
          totalRows: parsed.totalRows,
          inserted,
          duplicatesSkipped,
          invalidRows: parsed.errors.length,
          errors: parsed.errors.slice(0, 50), // Limit errors returned
        },
      },
      contactIds,
      insertedPhones,
    };
  }

  /**
   * The contact behind each imported number, in the order given. A workspace
   * that already holds two contacts for one number gets one of them, the same
   * way `findByPhone` resolves it.
   */
  private async resolveImportedIds(
    ctx: OwnershipContext,
    phoneNumbers: string[],
  ): Promise<string[]> {
    const targets = await this.repo.findImportTargetsByPhoneNumbers(
      ctx,
      phoneNumbers,
    );
    const idByPhone = new Map<string, string>();
    for (const target of targets) {
      if (!idByPhone.has(target.phoneNumber)) {
        idByPhone.set(target.phoneNumber, target.id);
      }
    }
    return phoneNumbers.flatMap((phone) => idByPhone.get(phone) ?? []);
  }

  /**
   * Persist the company LinkedIn column through Ringee's canonical Company +
   * ContactAffiliation models. A missing value is ignored, and a CSV import
   * never clears an existing company profile.
   */
  async syncImportedCompanyLinkedinProfiles(
    ctx: OwnershipContext,
    rows: CsvContactRow[],
  ): Promise<void> {
    const rowsWithCompanyLinkedin = rows.filter(
      (row) => row.companyLinkedinUrl,
    );
    if (rowsWithCompanyLinkedin.length === 0) return;

    const contacts = await this.repo.findImportTargetsByPhoneNumbers(
      ctx,
      rowsWithCompanyLinkedin.map((row) => row.phoneNumber),
    );
    const contactByPhone = new Map(
      contacts.map((contact) => [contact.phoneNumber, contact]),
    );

    const companyInputs = new Map<
      string,
      { name: string; linkedinUrl: string; website?: string }
    >();

    for (const row of rowsWithCompanyLinkedin) {
      const contact = contactByPhone.get(row.phoneNumber);
      const companyName = row.company?.trim() || contact?.company?.trim();
      const linkedinUrl = row.companyLinkedinUrl?.trim();
      if (!contact || !companyName || !linkedinUrl) continue;

      companyInputs.set(companyName.toLowerCase(), {
        name: companyName,
        linkedinUrl,
        website: row.website,
      });
    }

    const companyByName = new Map<
      string,
      Awaited<ReturnType<CompanyRepository["upsertActiveByName"]>>
    >();

    for (const [normalizedName, input] of companyInputs) {
      const company = await this.companyRepo.upsertActiveByName(ctx, {
        name: input.name,
        website: input.website ?? null,
        linkedinUrl: input.linkedinUrl,
        source: "csv_import",
      });
      companyByName.set(normalizedName, company);
    }

    await Promise.all(
      rowsWithCompanyLinkedin.map(async (row) => {
        const contact = contactByPhone.get(row.phoneNumber);
        const companyName = row.company?.trim() || contact?.company?.trim();
        if (!contact || !companyName) return;

        const company = companyByName.get(companyName.toLowerCase());
        if (!company) return;

        await this.affiliationRepo.upsert({
          contactId: contact.id,
          companyId: company.id,
          role: row.jobTitle ?? contact.jobTitle,
          isPrimary: true,
        });
      }),
    );
  }

  private async validateOwnedTagIds(
    ctx: OwnershipContext,
    tagIds?: string[],
  ): Promise<string[]> {
    const uniqueTagIds = [...new Set(tagIds ?? [])];
    if (uniqueTagIds.length === 0) return [];

    const ownedTagIds = await this.tagRepo.findOwnedIds(ctx, uniqueTagIds);
    if (ownedTagIds.length !== uniqueTagIds.length) {
      throw new BadRequestException(
        "One or more tags are invalid or do not belong to this workspace",
      );
    }

    return uniqueTagIds;
  }

  async deleteContactsByTags(ctx: OwnershipContext, tagIds: string[]) {
    return this.repo.deleteByTags(ctx, tagIds);
  }

  private async ensureExists(id: string) {
    const exists = await this.repo.findById(id);
    if (!exists) throw new NotFoundException("Contact not found");
    return exists;
  }

  private async ensureOwned(ctx: OwnershipContext, id: string) {
    const contact = await this.repo.findByIdForOwner(ctx, id);
    if (!contact) throw new NotFoundException("Contact not found");
    return contact;
  }
}
