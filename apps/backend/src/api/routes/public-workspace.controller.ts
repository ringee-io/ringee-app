import { Controller, Get, Req, UseGuards } from "@nestjs/common";
import { Public } from "@ringee/platform";
import {
  DispositionService,
  PersonalApiKeyService,
  TagService,
} from "@ringee/services";
import {
  CustomIntegrationApiKeyGuard,
  type CustomIntegrationApiRequest,
} from "../guards/custom-integration-api-key.guard";
import { PublicApiRateLimitGuard } from "../guards/public-api-rate-limit.guard";
import { toDispositionView, toTagView } from "../programmable.views";

@Public()
@UseGuards(CustomIntegrationApiKeyGuard, PublicApiRateLimitGuard)
@Controller("v1")
export class PublicWorkspaceController {
  constructor(
    private readonly tags: TagService,
    private readonly dispositions: DispositionService,
    private readonly identity: PersonalApiKeyService,
  ) {}

  @Get("me")
  whoAmI(@Req() request: CustomIntegrationApiRequest) {
    return this.identity.describeCaller(request.executionContext);
  }

  @Get("tags")
  async listTags(@Req() request: CustomIntegrationApiRequest) {
    return {
      tags: (await this.tags.listTags(request.executionContext)).map(toTagView),
    };
  }

  @Get("dispositions")
  async listDispositions(@Req() request: CustomIntegrationApiRequest) {
    return {
      dispositions: (
        await this.dispositions.listActive(request.executionContext)
      ).map(toDispositionView),
    };
  }
}
