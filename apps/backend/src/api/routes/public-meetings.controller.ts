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
import { Public } from "@ringee/platform";
import { MeetingService } from "@ringee/services";
import { z } from "zod";
import {
  CancelMeetingShape,
  ListMeetingsShape,
  ScheduleMeetingSchema,
  UpdateMeetingShape,
} from "../../generated/agent-contracts/schemas";
import {
  CustomIntegrationApiKeyGuard,
  type CustomIntegrationApiRequest,
} from "../guards/custom-integration-api-key.guard";
import { PublicApiRateLimitGuard } from "../guards/public-api-rate-limit.guard";
import { toMeetingState, toMeetingView } from "../programmable.views";
import { parsePagination, parsePublicInput } from "./public-api.query";

const meetingQuery = z
  .object(ListMeetingsShape)
  .omit({ page: true, limit: true });
const updateBody = z.object(UpdateMeetingShape).omit({ meetingId: true });
const cancelBody = z.object({ confirm: CancelMeetingShape.confirm });

@Public()
@UseGuards(CustomIntegrationApiKeyGuard, PublicApiRateLimitGuard)
@Controller("v1/meetings")
export class PublicMeetingsController {
  constructor(private readonly meetings: MeetingService) {}

  @Get()
  async list(
    @Req() request: CustomIntegrationApiRequest,
    @Query() query: Record<string, string>,
  ) {
    const paging = parsePagination(query.page, query.limit, { maxLimit: 50 });
    const { from, to, ...filters } = parsePublicInput(
      meetingQuery,
      {
        status: query.status,
        calendarId: query.calendar_id,
        search: query.search,
        from: query.date_from,
        to: query.date_to,
      },
      "query",
    );
    const { data, meta } = await this.meetings.listMeetings(
      request.executionContext,
      {
        ...filters,
        page: paging.page ?? 1,
        limit: paging.limit ?? 10,
        scheduledFrom: from ? new Date(from) : undefined,
        scheduledTo: to ? new Date(to) : undefined,
      },
    );
    return { ...meta, meetings: data.map(toMeetingView) };
  }

  @Get(":meetingId")
  async get(
    @Req() request: CustomIntegrationApiRequest,
    @Param("meetingId", ParseUUIDPipe) meetingId: string,
  ) {
    return toMeetingView(
      await this.meetings.getMeetingById(request.executionContext, meetingId),
    );
  }

  @Post()
  async schedule(
    @Req() request: CustomIntegrationApiRequest,
    @Body() body: unknown,
  ) {
    const input = parsePublicInput(ScheduleMeetingSchema, body);
    return toMeetingState(
      await this.meetings.createMeeting(request.executionContext, input),
    );
  }

  @Patch(":meetingId")
  async update(
    @Req() request: CustomIntegrationApiRequest,
    @Param("meetingId", ParseUUIDPipe) meetingId: string,
    @Body() body: unknown,
  ) {
    return toMeetingView(
      await this.meetings.updateMeeting(
        request.executionContext,
        meetingId,
        parsePublicInput(updateBody, body),
      ),
    );
  }

  @Patch(":meetingId/cancel")
  async cancel(
    @Req() request: CustomIntegrationApiRequest,
    @Param("meetingId", ParseUUIDPipe) meetingId: string,
    @Body() body: unknown,
  ) {
    const { confirm } = parsePublicInput(cancelBody, body);
    return toMeetingView(
      await this.meetings.cancelConfirmed(
        request.executionContext,
        meetingId,
        confirm,
      ),
    );
  }
}
