import { Injectable, Logger } from "@nestjs/common";
import { AiVoiceAgentStatus, AiVoiceAgentType } from "@ringee/database";
import { toOwnershipContext, type ExecutionContext } from "@ringee/platform";
import { errorKind } from "../error-kind.util";
import { MyDayService, type MyDayQueueItem } from "../my-day";
import { VoiceAgentService, voiceAgentAccess } from "../voice-agents";
import { AssistantCardsService } from "./assistant-cards.service";
import { safeTimeZone, uuidOf } from "./assistant-context.service";
import { localNow } from "./assistant-prompt";

/**
 * What the person could ask now. The interface writes the sentence; the facts
 * come from their own day, and none of it costs a token.
 */
export type AssistantSuggestion =
  | {
      type: "brief_callback" | "brief_meeting";
      contactId: string;
      name: string;
      at: string;
    }
  | { type: "brief_contact"; contactId: string; name: string }
  | { type: "return_missed_call"; contactId: string; name: string }
  | { type: "agent_call"; contactId: string; name: string }
  | { type: "today" | "week" | "who_next" | "interested" | "abilities" };

const LIMIT = 4;
const DAY_MS = 24 * 60 * 60_000;
/** For somebody whose day has nothing in it yet. */
const EXAMPLES: readonly AssistantSuggestion[] = [
  { type: "who_next" },
  { type: "week" },
  { type: "interested" },
  { type: "abilities" },
];

@Injectable()
export class AssistantSuggestionsService {
  private readonly logger = new Logger(AssistantSuggestionsService.name);

  constructor(
    private readonly myDay: MyDayService,
    private readonly agents: VoiceAgentService,
    private readonly cards: AssistantCardsService,
  ) {}

  async list(
    execution: ExecutionContext,
    input: { timeZone: unknown; contactId?: unknown; now?: Date },
  ): Promise<AssistantSuggestion[]> {
    const own = await this.fromTheirDay(execution, input).catch(
      (error: unknown) => {
        this.logger.warn(
          `Could not read the day for suggestions (${errorKind(error)})`,
        );
        return [];
      },
    );
    return [
      ...own,
      ...EXAMPLES.filter(
        (example) =>
          // "Today" already asks how it is going.
          !(example.type === "week" && own.some((s) => s.type === "today")),
      ),
    ].slice(0, LIMIT);
  }

  private async fromTheirDay(
    execution: ExecutionContext,
    input: { timeZone: unknown; contactId?: unknown; now?: Date },
  ): Promise<AssistantSuggestion[]> {
    const now = input.now ?? new Date();
    const day = localDay(now, safeTimeZone(input.timeZone));
    const ctx = toOwnershipContext(execution);
    const contactId = uuidOf(input.contactId);
    const [queue, summary, onScreen, agentReady] = await Promise.all([
      this.myDay.getQueue(ctx, day.to, now),
      this.myDay.getSummary(ctx, day, now),
      contactId ? this.cards.contactOf(execution, contactId) : null,
      this.canSendAgent(execution),
    ]);

    const callable = queue.items.filter((item) => !item.doNotCall);
    const callback = callable.find((item) => callbackAt(item));
    const missed = callable.find((item) =>
      item.reasons.some((reason) => reason.kind === "missed_call"),
    );
    const followUp = callable.find(
      (item) =>
        item !== callback &&
        item !== missed &&
        item.reasons.some((reason) => reason.kind === "follow_up"),
    );

    const suggestions: AssistantSuggestion[] = [];
    const about = new Set<string>();
    const add = (suggestion: AssistantSuggestion) => {
      if ("contactId" in suggestion) {
        if (about.has(suggestion.contactId)) return;
        about.add(suggestion.contactId);
      }
      suggestions.push(suggestion);
    };

    const due = callback && personOf(callback);
    const briefDue: AssistantSuggestion | null = due
      ? {
          type: "brief_callback",
          ...due,
          at: callbackAt(callback)!.toISOString(),
        }
      : null;
    // Whoever is on screen first, unless it is the callback itself.
    if (onScreen?.name && onScreen.id !== due?.contactId)
      add({
        type: "brief_contact",
        contactId: onScreen.id,
        name: onScreen.name,
      });
    if (briefDue) add(briefDue);
    const meeting = summary.nextMeeting;
    if (meeting?.contact?.name)
      add({
        type: "brief_meeting",
        contactId: meeting.contact.id,
        name: meeting.contact.name,
        at: meeting.scheduledAt.toISOString(),
      });
    const caller = missed && personOf(missed);
    if (caller) add({ type: "return_missed_call", ...caller });
    const lead = followUp && personOf(followUp);
    if (lead && agentReady) add({ type: "agent_call", ...lead });
    // Theirs ends with how it is going, once there is something to tell.
    const people = suggestions.slice(0, LIMIT - 1);
    return summary.calls > 0 ? [...people, { type: "today" }] : people;
  }

  /** Whether an agent that places calls is ready in this workspace. */
  private async canSendAgent(execution: ExecutionContext): Promise<boolean> {
    if (!voiceAgentAccess(execution).module) return false;
    const { data } = await this.agents.list(toOwnershipContext(execution), {
      limit: 50,
    });
    return data.some(
      (agent) =>
        agent.status === AiVoiceAgentStatus.active &&
        agent.type !== AiVoiceAgentType.receptionist,
    );
  }
}

/** The bounds of the person's day, which only their zone knows. */
export function localDay(
  now: Date,
  timeZone: string,
): { from: Date; to: Date } {
  const { iso, offset } = localNow(now, timeZone);
  const from = new Date(`${iso.slice(0, 10)}T00:00:00${offset}`);
  return { from, to: new Date(from.getTime() + DAY_MS - 1) };
}

function callbackAt(item: MyDayQueueItem): Date | null {
  const reason = item.reasons.find((reason) => reason.kind === "callback");
  return reason?.kind === "callback" ? reason.at : null;
}

/** Only somebody with a name makes a sentence worth pressing. */
function personOf(
  item: MyDayQueueItem,
): { contactId: string; name: string } | null {
  const { id, name } = item.contact;
  return id && name?.trim() ? { contactId: id, name: name.trim() } : null;
}
