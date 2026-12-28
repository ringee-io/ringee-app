import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from "@nestjs/common";
import { DemoRequestService } from "@ringee/services";
import { CreateDemoRequestDto, Public } from "@ringee/platform";
import { DemoRequestRateLimitGuard } from "../guards/demo-request-rate-limit.guard";

/**
 * Demo requests from the public marketing site (/request-demo). Public — the
 * visitor is not signed in, and nothing here signs them in: the answer says
 * whether an account was created, and only a code sent to its mailbox opens it
 * (LIFE-004). The review runs before the answer, so it takes seconds.
 */
@Controller("demo-requests")
export class DemoRequestController {
  constructor(private readonly demoRequestService: DemoRequestService) {}

  @Public()
  @UseGuards(DemoRequestRateLimitGuard)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() body: CreateDemoRequestDto) {
    return this.demoRequestService.createRequest(body);
  }
}
