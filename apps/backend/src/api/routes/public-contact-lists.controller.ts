import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { Public } from "@ringee/platform";
import { contactListReadActor, ContactListService } from "@ringee/services";
import {
  CustomIntegrationApiKeyGuard,
  type CustomIntegrationApiRequest,
} from "../guards/custom-integration-api-key.guard";
import { PublicApiRateLimitGuard } from "../guards/public-api-rate-limit.guard";
import { toContactListView } from "../programmable.views";
import { optionalText } from "./history.query";
import { parsePagination } from "./public-api.query";

@Public()
@UseGuards(CustomIntegrationApiKeyGuard, PublicApiRateLimitGuard)
@Controller("v1/contact-lists")
export class PublicContactListsController {
  constructor(private readonly lists: ContactListService) {}

  @Get()
  async list(
    @Req() request: CustomIntegrationApiRequest,
    @Query("search") search?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
  ) {
    const { page: pageNumber = 1, limit: pageSize = 10 } = parsePagination(
      page,
      limit,
      { maxLimit: 50 },
    );
    const { data, meta } = await this.lists.list(
      contactListReadActor(request.executionContext),
      {
        page: pageNumber,
        limit: pageSize,
        search: optionalText(search, "search", 100),
      },
    );
    return { ...meta, lists: data.map(toContactListView) };
  }

  @Get(":listId")
  async get(
    @Req() request: CustomIntegrationApiRequest,
    @Param("listId", ParseUUIDPipe) listId: string,
  ) {
    return toContactListView(
      await this.lists.get(
        contactListReadActor(request.executionContext),
        listId,
      ),
    );
  }

  @Get(":listId/contacts")
  async entries(
    @Req() request: CustomIntegrationApiRequest,
    @Param("listId", ParseUUIDPipe) listId: string,
    @Query("search") search?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
  ) {
    const { page: pageNumber = 1, limit: pageSize = 10 } = parsePagination(
      page,
      limit,
      { maxLimit: 50 },
    );
    const { data, meta } = await this.lists.listContacts(
      contactListReadActor(request.executionContext),
      listId,
      {
        page: pageNumber,
        limit: pageSize,
        search: optionalText(search, "search", 100),
      },
    );
    return { ...meta, listId, contacts: data };
  }
}
