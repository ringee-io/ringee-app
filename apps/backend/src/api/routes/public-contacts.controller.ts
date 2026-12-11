import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Logger,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Contact } from "@ringee/database";
import {
  CreateContactDto,
  Public,
  PublicAddContactNoteDto,
  PublicUpdateContactDto,
} from "@ringee/platform";
import { ContactService } from "@ringee/services";
import type { Response } from "express";
import { toContactNote, toContactSummary } from "../contact.views";
import {
  CustomIntegrationApiKeyGuard,
  type CustomIntegrationApiRequest,
} from "../guards/custom-integration-api-key.guard";
import { PublicApiRateLimitGuard } from "../guards/public-api-rate-limit.guard";
import { parsePagination } from "./public-api.query";

/**
 * The server-to-server contact API (HOOK-009), for workflow tools and scripts.
 *
 * Authentication is the Custom Integration key; the workspace comes from the
 * stored integration, never from the request. Every handler delegates to
 * `ContactService`, which checks that the contact belongs to that workspace.
 */
@Public()
@UseGuards(CustomIntegrationApiKeyGuard, PublicApiRateLimitGuard)
@Controller("v1/contacts")
export class PublicContactsController {
  private readonly logger = new Logger(PublicContactsController.name);

  constructor(private readonly contacts: ContactService) {}

  @Get()
  async list(
    @Req() request: CustomIntegrationApiRequest,
    @Query("query") query?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
  ) {
    const paging = parsePagination(page, limit, { maxLimit: 100 });
    const { data, meta } = await this.contacts.listContacts(
      request.executionContext,
      query,
      undefined,
      paging.page ?? 1,
      paging.limit ?? 20,
    );
    return {
      data: data.map(toPublicContact),
      total: meta.total,
      page: meta.page,
      limit: meta.limit,
      totalPages: meta.totalPages,
    };
  }

  @Get(":contactId")
  async get(
    @Req() request: CustomIntegrationApiRequest,
    @Param("contactId", ParseUUIDPipe) contactId: string,
  ) {
    return toPublicContact(
      await this.contacts.getContactById(request.executionContext, contactId),
    );
  }

  /** Creates a contact; a number that already has one is refused. */
  @Post()
  async create(
    @Req() request: CustomIntegrationApiRequest,
    @Body() dto: CreateContactDto,
  ) {
    const { integration } = request.customIntegrationAuth;
    const contact = await this.contacts.createContact(
      request.executionContext,
      dto,
    );
    this.logger.log(`contact.created integration=${integration.id}`);
    return toPublicContact(contact);
  }

  /**
   * Creates the contact for the number, or updates the one that has it. The
   * number is the key, so a retry is safe: `201` when it created one, `200`
   * when it found one. A contact this creates says it came from the API; one
   * that already exists keeps its own source unless the request names one.
   */
  @Put()
  async upsert(
    @Req() request: CustomIntegrationApiRequest,
    @Body() dto: CreateContactDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { integration } = request.customIntegrationAuth;
    const { contact, created } = await this.contacts.upsertContact(
      request.executionContext,
      dto,
    );
    response.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    this.logger.log(
      `contact.${created ? "created" : "updated"} integration=${integration.id}`,
    );
    return { ...toPublicContact(contact), created };
  }

  @Patch(":contactId")
  async update(
    @Req() request: CustomIntegrationApiRequest,
    @Param("contactId", ParseUUIDPipe) contactId: string,
    @Body() dto: PublicUpdateContactDto,
  ) {
    const { integration } = request.customIntegrationAuth;
    const contact = await this.contacts.updateContact(
      request.executionContext,
      contactId,
      {
        ...dto,
        // The patch may omit the number, and `null` would clear a required column.
        phoneNumber: dto.phoneNumber ?? undefined,
      },
    );
    this.logger.log(`contact.updated integration=${integration.id}`);
    return toPublicContact(contact);
  }

  @Post(":contactId/notes")
  async addNote(
    @Req() request: CustomIntegrationApiRequest,
    @Param("contactId", ParseUUIDPipe) contactId: string,
    @Body() dto: PublicAddContactNoteDto,
  ) {
    return toContactNote(
      await this.contacts.addNoteForOwner(
        request.executionContext,
        contactId,
        dto,
      ),
    );
  }

  /**
   * Soft-deletes a contact. Destructive, so the caller must send the contact's
   * own number as `confirm_phone_number`; an id alone is not enough.
   */
  @Delete(":contactId")
  async remove(
    @Req() request: CustomIntegrationApiRequest,
    @Param("contactId", ParseUUIDPipe) contactId: string,
    @Query("confirm_phone_number") confirmPhoneNumber?: string,
  ) {
    const { integration } = request.customIntegrationAuth;
    const deleted = await this.contacts.deleteConfirmed(
      request.executionContext,
      contactId,
      confirmPhoneNumber,
    );
    this.logger.log(`contact.deleted integration=${integration.id}`);
    return { deleted: true, id: deleted.id };
  }
}

/** The contact as the public API shows it: no ownership or provider columns. */
export function toPublicContact(contact: Contact) {
  return {
    ...toContactSummary(contact),
    source: contact.source,
    lastCallAt: contact.lastCallAt,
    createdAt: contact.createdAt,
    updatedAt: contact.updatedAt,
  };
}
