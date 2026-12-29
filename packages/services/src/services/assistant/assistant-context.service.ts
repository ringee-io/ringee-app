import { HttpException, Injectable } from "@nestjs/common";
import { CallRepository } from "@ringee/database";
import type { ExecutionContext } from "@ringee/platform";
import { CampaignService } from "../campaign.service";
import { AssistantActionsService } from "./assistant-actions.service";
import { AssistantCardsService } from "./assistant-cards.service";
import { renderContext } from "./assistant-prompt";
import type {
  AssistantCardContact,
  AssistantPageHint,
} from "./assistant.types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuidOf(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}

/** The person's zone when it is a real one; UTC says nothing false. */
export function safeTimeZone(value: unknown): string {
  if (typeof value !== "string" || value.length > 64) return "UTC";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: value,
    }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

/** The dashboard section a path is in, never the path itself. */
export function pageOf(path: unknown): string | null {
  if (typeof path !== "string") return null;
  const section = /^\/dashboard\/([a-z][a-z-]{0,40})(?:[/?#]|$)/.exec(
    path.slice(0, 200),
  );
  return section ? section[1]!.replace(/-/g, " ") : null;
}

/**
 * Turns what the browser says about where the person is into what the model is
 * told. The browser only hints: every id is looked up in the caller's own
 * workspace, and one that is not there is left out as if it had not been sent.
 */
@Injectable()
export class AssistantContextService {
  constructor(
    private readonly cards: AssistantCardsService,
    private readonly calls: CallRepository,
    private readonly campaigns: CampaignService,
    private readonly actions: AssistantActionsService,
  ) {}

  async render(
    execution: ExecutionContext,
    input: {
      conversationId: string;
      lastTurnAt: Date | null;
      timeZone: unknown;
      page?: AssistantPageHint | null;
      now?: Date;
    },
  ): Promise<string> {
    const [onScreen, updates] = await Promise.all([
      this.onScreen(execution, input.page ?? {}),
      this.actions.updatesSince(
        execution,
        input.conversationId,
        input.lastTurnAt,
      ),
    ]);
    return renderContext({
      now: input.now ?? new Date(),
      timeZone: safeTimeZone(input.timeZone),
      workspace: execution.organizationId ? "organization" : "personal",
      role: execution.authority ?? "member",
      page: pageOf(input.page?.path),
      onScreen,
      updates,
    });
  }

  private async onScreen(
    execution: ExecutionContext,
    page: AssistantPageHint,
  ): Promise<Record<string, unknown>> {
    const [contact, call, campaign] = await Promise.all([
      this.contact(execution, uuidOf(page.contactId)),
      this.call(execution, uuidOf(page.callId)),
      this.campaign(execution, uuidOf(page.campaignId)),
    ]);
    return {
      ...(contact ? { contact } : {}),
      ...(call ? { call } : {}),
      ...(campaign ? { campaign } : {}),
    };
  }

  private async contact(execution: ExecutionContext, id: string | null) {
    const contact = id ? await this.cards.contactOf(execution, id) : null;
    return contact ? brief(contact) : null;
  }

  private async call(execution: ExecutionContext, id: string | null) {
    if (!id) return null;
    // A member's own calls only, as in every other list of calls (WRK-003).
    const call = await this.calls.findByIdForOwner(execution, id, {
      filterUserId: execution.memberScopeUserId,
    });
    return call
      ? {
          id: call.id,
          contactId: call.contactId ?? undefined,
          startedAt: (call.startedAt ?? call.createdAt).toISOString(),
        }
      : null;
  }

  private async campaign(execution: ExecutionContext, id: string | null) {
    if (!id || !execution.organizationId) return null;
    try {
      const campaign = await this.campaigns.getForClient(execution, id);
      return {
        id: campaign.id,
        name: campaign.name.slice(0, 120),
        status: campaign.status,
      };
    } catch (error) {
      if (error instanceof HttpException) return null;
      throw error;
    }
  }
}

function brief(contact: AssistantCardContact) {
  return {
    id: contact.id,
    name: contact.name?.slice(0, 120) ?? undefined,
    company: contact.company?.slice(0, 120) ?? undefined,
    phoneNumber: contact.phoneNumber ?? undefined,
    timezone: contact.timezone ?? undefined,
  };
}
