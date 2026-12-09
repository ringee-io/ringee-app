import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from "@nestjs/common";
import {
  CallShareSettingsDto,
  CurrentUser,
  type CurrentUserData,
  createOwnershipContext,
  resolveMemberFilter,
} from "@ringee/platform";
import {
  CallShareService,
  type CallShareSettingsPatch,
} from "@ringee/services";

/** The settings a request names, read field by field — never the body itself. */
function settingsFrom(body: CallShareSettingsDto): CallShareSettingsPatch {
  return {
    showRecording: body.showRecording,
    showTranscript: body.showTranscript,
    showOutcome: body.showOutcome,
    showContact: body.showContact,
    showAgent: body.showAgent,
    showNotes: body.showNotes,
    showPhones: body.showPhones,
    allowDownload: body.allowDownload,
    expiresInDays: body.expiresInDays,
  };
}

/**
 * A call's public link (CALL-017), as the Activities detail manages it.
 *
 * Whoever may open the call may share it: an organization member only their
 * own calls, an admin any call in the workspace — the scoping the call detail
 * and the history screens apply (CALL-016). Another workspace's call, or a
 * teammate's for a member, is a 404, like a call that does not exist.
 */
@Controller("telephony/calls")
export class CallShareController {
  constructor(private readonly shares: CallShareService) {}

  @Get(":id/share")
  async get(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.shares.getForCall(createOwnershipContext(user), id, {
      filterUserId: resolveMemberFilter(user),
    });
  }

  @Post(":id/share")
  async create(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: CallShareSettingsDto,
  ) {
    return this.shares.create(
      createOwnershipContext(user),
      id,
      settingsFrom(body),
      user.id,
      { filterUserId: resolveMemberFilter(user) },
    );
  }

  @Patch(":id/share")
  async update(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: CallShareSettingsDto,
  ) {
    return this.shares.update(
      createOwnershipContext(user),
      id,
      settingsFrom(body),
      { filterUserId: resolveMemberFilter(user) },
    );
  }

  @Delete(":id/share")
  async revoke(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.shares.revoke(createOwnershipContext(user), id, user.id, {
      filterUserId: resolveMemberFilter(user),
    });
  }
}
