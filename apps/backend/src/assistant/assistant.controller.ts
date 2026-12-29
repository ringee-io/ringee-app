import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from "@nestjs/common";
import {
  CurrentUser,
  type CurrentUserData,
  fromClerkUser,
  signSseTicket,
  toOwnershipContext,
} from "@ringee/platform";
import {
  AssistantService,
  AssistantSuggestionsService,
  type AssistantPageHint,
} from "@ringee/services";

interface SendBody {
  conversationId?: unknown;
  text?: unknown;
  timeZone?: unknown;
  page?: unknown;
}

/**
 * The floating assistant of the dashboard. The person, their workspace and
 * their role come from the session alone (`fromClerkUser`); what the browser
 * says about the page is only a hint, checked against the workspace.
 *
 * The answer streams through `/ai/conversations/:id/stream`, the route AI
 * Agents uses, which asks the same service who may read a conversation.
 */
@Controller("assistant")
export class AssistantController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly suggestions: AssistantSuggestionsService,
  ) {}

  /** Whether the bar is shown, and whether a message can be sent. */
  @Get("access")
  access(@CurrentUser() user: CurrentUserData) {
    return this.assistant.access(fromClerkUser(user));
  }

  /** What the person could ask now, from their own day. Costs no tokens. */
  @Get("suggestions")
  async listSuggestions(
    @CurrentUser() user: CurrentUserData,
    @Query("timeZone") timeZone?: string,
    @Query("contactId") contactId?: string,
  ) {
    return {
      suggestions: await this.suggestions.list(fromClerkUser(user), {
        timeZone,
        contactId,
      }),
    };
  }

  /**
   * Sends a message, in a new conversation or an existing one. The ticket
   * opens the conversation's stream at once, without asking for it apart.
   */
  @Post("messages")
  @HttpCode(202)
  async send(@CurrentUser() user: CurrentUserData, @Body() body: SendBody) {
    if (typeof body?.text !== "string")
      throw new BadRequestException("text is required");
    const conversationId = body.conversationId ?? null;
    if (conversationId !== null && typeof conversationId !== "string")
      throw new BadRequestException("conversationId must be a string");
    const execution = fromClerkUser(user);
    const sent = await this.assistant.send(execution, {
      conversationId: conversationId && requireUuid(conversationId),
      text: body.text,
      timeZone: body.timeZone,
      page: pageHint(body.page),
    });
    return {
      ...sent,
      ticket: signSseTicket(
        `ai:${sent.conversation.id}`,
        toOwnershipContext(execution),
      ),
    };
  }

  @Get("conversations")
  async list(@CurrentUser() user: CurrentUserData) {
    return { conversations: await this.assistant.list(fromClerkUser(user)) };
  }

  @Get("conversations/:id")
  thread(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.assistant.thread(fromClerkUser(user), id);
  }

  @Post("conversations/:id/stop")
  @HttpCode(200)
  stop(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.assistant.stop(fromClerkUser(user), id);
  }

  @Post("conversations/:id/rename")
  @HttpCode(200)
  rename(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: { title?: unknown },
  ) {
    if (typeof body?.title !== "string")
      throw new BadRequestException("title is required");
    return this.assistant.rename(fromClerkUser(user), id, body.title);
  }

  @Post("conversations/:id/archive")
  @HttpCode(200)
  async archive(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    await this.assistant.archive(fromClerkUser(user), id);
    return { archived: true };
  }

  /** One card as it stands now: an AI call keeps moving after its approval. */
  @Get("conversations/:id/actions/:actionId")
  action(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("actionId", ParseUUIDPipe) actionId: string,
  ) {
    return this.assistant.action(fromClerkUser(user), id, actionId);
  }

  /** The person's OK, or their no. Only an explicit `true` approves. */
  @Post("conversations/:id/actions/:actionId/decision")
  @HttpCode(200)
  decide(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("actionId", ParseUUIDPipe) actionId: string,
    @Body() body: { accepted?: unknown },
  ) {
    if (typeof body?.accepted !== "boolean")
      throw new BadRequestException("accepted must be true or false");
    return this.assistant.decide(
      fromClerkUser(user),
      id,
      actionId,
      body.accepted,
    );
  }

  @Post("conversations/:id/actions/:actionId/undo")
  @HttpCode(200)
  undo(
    @CurrentUser() user: CurrentUserData,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("actionId", ParseUUIDPipe) actionId: string,
  ) {
    return this.assistant.undo(fromClerkUser(user), id, actionId);
  }
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function requireUuid(value: string): string {
  if (!UUID.test(value))
    throw new BadRequestException("conversationId must be a UUID");
  return value;
}

/** Named fields only: nothing else the browser sends goes any further. */
function pageHint(value: unknown): AssistantPageHint | null {
  if (!value || typeof value !== "object") return null;
  const page = value as Record<string, unknown>;
  const text = (key: string) =>
    typeof page[key] === "string" ? (page[key] as string) : undefined;
  return {
    path: text("path"),
    contactId: text("contactId"),
    callId: text("callId"),
    campaignId: text("campaignId"),
  };
}
