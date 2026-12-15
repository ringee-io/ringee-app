import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { Public } from "@ringee/platform";
import { ComplianceService } from "@ringee/services";
import { z } from "zod";
import {
  AddToDncSchema,
  CheckDncShape,
} from "../../generated/agent-contracts/schemas";
import {
  CustomIntegrationApiKeyGuard,
  type CustomIntegrationApiRequest,
} from "../guards/custom-integration-api-key.guard";
import { PublicApiRateLimitGuard } from "../guards/public-api-rate-limit.guard";
import { toDncCheck, toDncView } from "../programmable.views";
import { optionalText } from "./history.query";
import { parsePagination, parsePublicInput } from "./public-api.query";

@Public()
@UseGuards(CustomIntegrationApiKeyGuard, PublicApiRateLimitGuard)
@Controller("v1/dnc")
export class PublicDncController {
  constructor(private readonly compliance: ComplianceService) {}

  @Get()
  async list(
    @Req() request: CustomIntegrationApiRequest,
    @Query("search") search?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
  ) {
    const paging = parsePagination(page, limit, { maxLimit: 50 });
    const { data, meta } = await this.compliance.listDNC(
      request.executionContext,
      {
        search: optionalText(search, "search", 50),
        page: paging.page ?? 1,
        limit: paging.limit ?? 10,
      },
    );
    return { ...meta, entries: data.map(toDncView) };
  }

  @Get("check")
  async check(
    @Req() request: CustomIntegrationApiRequest,
    @Query("phone_number") phoneValue: unknown,
  ) {
    const { phoneNumber } = parsePublicInput(
      z.object(CheckDncShape),
      { phoneNumber: phoneValue },
      "query",
    );
    return toDncCheck(
      phoneNumber,
      await this.compliance.findOnDNC(request.executionContext, phoneNumber),
    );
  }

  @Post()
  async add(
    @Req() request: CustomIntegrationApiRequest,
    @Body() body: unknown,
  ) {
    return this.compliance.addNumbersToDNC(
      request.executionContext,
      parsePublicInput(AddToDncSchema, body),
      "api",
    );
  }
}
