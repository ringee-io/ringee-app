import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { CallbackStatus } from "@ringee/database";
import { Public } from "@ringee/platform";
import { CallbackService } from "@ringee/services";
import { z } from "zod";
import {
  CreateCallbackSchema,
  RescheduleCallbackShape,
} from "../../generated/agent-contracts/schemas";
import { toCallbackState, toCallbackSummary } from "../callback.views";
import {
  CustomIntegrationApiKeyGuard,
  type CustomIntegrationApiRequest,
} from "../guards/custom-integration-api-key.guard";
import { PublicApiRateLimitGuard } from "../guards/public-api-rate-limit.guard";
import { optionalChoice } from "./history.query";
import { parsePagination, parsePublicInput } from "./public-api.query";

const rescheduleBody = z.object({
  scheduledAt: RescheduleCallbackShape.scheduledAt,
});

@Public()
@UseGuards(CustomIntegrationApiKeyGuard, PublicApiRateLimitGuard)
@Controller("v1/callbacks")
export class PublicCallbacksController {
  constructor(private readonly callbacks: CallbackService) {}

  @Get()
  async list(
    @Req() request: CustomIntegrationApiRequest,
    @Query("status") rawStatus?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
  ) {
    const status = optionalChoice(
      rawStatus,
      "status",
      Object.values(CallbackStatus),
    );
    const paging = parsePagination(page, limit, { maxLimit: 50 });
    const { data, meta } = await this.callbacks.listForOwner(
      request.executionContext,
      {
        status,
        page: paging.page ?? 1,
        limit: paging.limit ?? 10,
      },
    );
    return {
      ...meta,
      status: status ?? null,
      callbacks: data.map(toCallbackSummary),
    };
  }

  @Post()
  async create(
    @Req() request: CustomIntegrationApiRequest,
    @Body() body: unknown,
  ) {
    const input = parsePublicInput(CreateCallbackSchema, body);
    const { userId, organizationId } = request.executionContext;
    return toCallbackState(
      await this.callbacks.scheduleFromContact({
        userId,
        organizationId,
        contactId: input.contactId,
        callId: input.callId,
        note: input.note,
        scheduledAt: new Date(input.scheduledAt),
      }),
    );
  }

  @Patch(":callbackId/cancel")
  async cancel(
    @Req() request: CustomIntegrationApiRequest,
    @Param("callbackId", ParseUUIDPipe) callbackId: string,
  ) {
    return toCallbackState(
      await this.callbacks.cancel(request.executionContext, callbackId),
    );
  }

  @Patch(":callbackId/reschedule")
  async reschedule(
    @Req() request: CustomIntegrationApiRequest,
    @Param("callbackId", ParseUUIDPipe) callbackId: string,
    @Body() body: unknown,
  ) {
    const { scheduledAt } = parsePublicInput(rescheduleBody, body);
    return toCallbackState(
      await this.callbacks.reschedule(
        request.executionContext,
        callbackId,
        new Date(scheduledAt),
      ),
    );
  }

  @Patch(":callbackId/complete")
  async complete(
    @Req() request: CustomIntegrationApiRequest,
    @Param("callbackId", ParseUUIDPipe) callbackId: string,
  ) {
    return toCallbackState(
      await this.callbacks.markCompleted(request.executionContext, callbackId),
    );
  }
}
