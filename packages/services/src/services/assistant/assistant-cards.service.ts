import { Injectable, NotFoundException } from "@nestjs/common";
import {
  CallRepository,
  ContactRepository,
  MeetingExternalSyncStatus,
  type Contact,
} from "@ringee/database";
import { normalizePhoneE164, type ExecutionContext } from "@ringee/platform";
import { CallSessionService } from "../call-session";
import { CampaignService } from "../campaign.service";
import { ContactService } from "../contact.service";
import { MeetingService } from "../meeting.service";
import { CallbackService } from "../outbound/callback.service";
import { VoiceAgentCallService, VoiceAgentService } from "../voice-agents";
import type { StoredUndo } from "./assistant-undo.service";
import type {
  AssistantApprovalCard,
  AssistantCardContact,
  AssistantDoneCard,
  AssistantTool,
  AssistantToolInput,
} from "./assistant.types";

type Json = Record<string, unknown>;

export interface DoneAction {
  card: AssistantDoneCard;
  undo: StoredUndo | null;
}

/** What the person reads before they decide, and what runs if they say yes. */
export interface ApprovalRequest {
  card: AssistantApprovalCard;
  input: AssistantToolInput;
}

/** What was there before a change, read just before it runs. */
export interface BeforeChange {
  callbackAt?: Date;
  contactId?: string;
}

/** A card lists this many numbers; the count says how many there are. */
const MAX_DNC_NUMBERS = 20;

const textOf = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;
const numberOf = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;
const objectOf = (value: unknown): Json =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : {};

/**
 * What the person reads about an action: who, when, from which number. Every
 * fact is looked up in their workspace here — never taken from what the model
 * wrote — because a card is what they decide on.
 */
@Injectable()
export class AssistantCardsService {
  constructor(
    private readonly contacts: ContactRepository,
    private readonly calls: CallRepository,
    private readonly contactService: ContactService,
    private readonly callbacks: CallbackService,
    private readonly meetings: MeetingService,
    private readonly campaigns: CampaignService,
    private readonly sessions: CallSessionService,
    private readonly agents: VoiceAgentService,
    private readonly agentCalls: VoiceAgentCallService,
  ) {}

  // ── Offers ──────────────────────────────────────────────────────

  /** The button that dials, for a contact of the workspace or a full number. */
  async callOffer(
    execution: ExecutionContext,
    input: AssistantToolInput,
  ): Promise<AssistantDoneCard> {
    const contactId = textOf(input.contactId);
    if (contactId) {
      const contact = await this.contactOf(execution, contactId);
      if (!contact) throw new NotFoundException("Contact not found");
      if (!contact.phoneNumber)
        throw new NotFoundException("This contact has no phone number");
      return {
        type: "call_offer",
        contact,
        phoneNumber: contact.phoneNumber,
      };
    }
    const phoneNumber = normalizePhoneE164(textOf(input.phoneNumber));
    if (!phoneNumber)
      throw new NotFoundException(
        "Pass a contactId, or a phone number with its country code",
      );
    const known = await this.contactService.findByPhone(execution, phoneNumber);
    return {
      type: "call_offer",
      contact: known ? toCardContact(known) : null,
      phoneNumber,
    };
  }

  // ── Done ────────────────────────────────────────────────────────

  async before(
    execution: ExecutionContext,
    tool: string,
    input: AssistantToolInput,
  ): Promise<BeforeChange> {
    const callbackId = textOf(input.callbackId);
    if (!callbackId || !tool.endsWith("_callback")) return {};
    try {
      const callback = await this.callbacks.findOwnedById(
        callbackId,
        execution,
      );
      return {
        callbackAt: callback.scheduledAt,
        contactId: callback.contactId,
      };
    } catch {
      // The operation itself says why it cannot be done.
      return {};
    }
  }

  /** The card of something that was just done, and how to take it back. */
  async done(
    execution: ExecutionContext,
    tool: AssistantTool,
    input: AssistantToolInput,
    result: Json,
    before: BeforeChange,
  ): Promise<DoneAction> {
    const only = (card: AssistantDoneCard): DoneAction => ({
      card,
      undo: null,
    });
    switch (tool.name) {
      case "create_callback": {
        const callbackId = String(result.callbackId);
        const at = isoOf(result.scheduledAt);
        return {
          card: {
            type: "callback_scheduled",
            callbackId,
            contact: await this.contactOf(execution, input.contactId),
            at,
            note: textOf(input.note),
          },
          undo: { kind: "callback_created", callbackId, at },
        };
      }
      case "reschedule_callback": {
        const callbackId = String(result.callbackId);
        const at = isoOf(result.scheduledAt);
        return {
          card: {
            type: "callback_moved",
            callbackId,
            contact: await this.contactOf(execution, before.contactId),
            at,
            note: null,
          },
          // A callback cannot be moved back to a time that has passed.
          undo:
            before.callbackAt && before.callbackAt.getTime() > Date.now()
              ? {
                  kind: "callback_moved",
                  callbackId,
                  at,
                  from: before.callbackAt.toISOString(),
                }
              : null,
        };
      }
      case "cancel_callback":
      case "complete_callback":
        return only({
          type:
            tool.name === "cancel_callback"
              ? "callback_cancelled"
              : "callback_completed",
          callbackId: String(result.callbackId),
          contact: await this.contactOf(execution, before.contactId),
          at: result.scheduledAt ? isoOf(result.scheduledAt) : null,
        });
      case "log_call_outcome": {
        const callId = String(result.callId);
        const call = await this.calls.findByIdForOwner(execution, callId);
        // No undo: nothing clears an outcome, and it may have started a
        // follow-up and reached the CRM already.
        return only({
          type: "outcome_saved",
          callId,
          contact: await this.contactOf(execution, call?.contactId),
          outcome: String(result.outcome),
          disposition: textOf(objectOf(result.disposition).name),
          note: textOf(input.outcomeNote),
        });
      }
      case "add_contact_note": {
        const contactId = String(input.contactId);
        const noteId = textOf(objectOf(result.note).id);
        return {
          card: {
            type: "note_saved",
            contact: await this.contactOf(execution, contactId),
            note: textOf(input.content) ?? "",
          },
          undo: noteId ? { kind: "note_added", contactId, noteId } : null,
        };
      }
      case "create_contact":
      case "upsert_contact":
      case "update_contact": {
        const id = textOf(objectOf(result.contact).id);
        const contact =
          id && (await this.contacts.findByIdForOwner(execution, id));
        if (!contact) return only({ type: "done", title: tool.title });
        const created = result.created === true;
        return {
          card: {
            type: created ? "contact_created" : "contact_updated",
            contact: toCardContact(contact),
          },
          // Only one that did not exist before is removed again.
          undo: created
            ? {
                kind: "contact_created",
                contactId: contact.id,
                at: contact.updatedAt.toISOString(),
              }
            : null,
        };
      }
      case "schedule_meeting":
      case "update_meeting": {
        const meetingId = String(result.meetingId);
        // No undo: the guest may already have the invitation, and cancelling
        // sends them another email. That waits for an approval of its own.
        return only({
          type:
            tool.name === "schedule_meeting"
              ? "meeting_booked"
              : "meeting_updated",
          meetingId,
          contact: await this.contactOf(
            execution,
            input.contactId ?? result.contactId,
          ),
          title: textOf(input.title) ?? textOf(result.title),
          at: isoOf(result.scheduledAt),
          durationMinutes: numberOf(result.duration) || null,
          location: textOf(result.location) ?? textOf(input.location),
          calendarFailed:
            result.externalSyncStatus === MeetingExternalSyncStatus.failed,
        });
      }
      case "add_to_dnc": {
        const phoneNumbers = (
          Array.isArray(result.phoneNumbers) ? result.phoneNumbers : []
        ).map(String);
        // The operation names the entry it added when it was given one number.
        // Looked up afterwards, it could be somebody else's request by then.
        const entryId = textOf(result.entryId);
        return {
          card: {
            type: "dnc_added",
            phoneNumbers: phoneNumbers.slice(0, MAX_DNC_NUMBERS),
            count: numberOf(result.added),
          },
          undo: entryId ? { kind: "dnc_added", entryId } : null,
        };
      }
      case "update_campaign_status":
        return only({
          type: "campaign_status",
          campaignId: String(result.campaignId),
          name: textOf(result.name),
          status: String(result.status),
        });
      case "add_campaign_leads": {
        const campaignId = String(result.campaignId);
        return only({
          type: "campaign_leads_added",
          campaignId,
          name: await this.campaignName(execution, campaignId),
          count: numberOf(result.leadsAdded),
          duplicates: numberOf(result.duplicatesSkipped),
        });
      }
      case "create_lead_qualification_agent":
      case "update_lead_qualification_agent":
        return only({
          type: "agent_saved",
          agentId: String(result.id),
          name: textOf(result.name),
        });
      default:
        return only({ type: "done", title: tool.title });
    }
  }

  // ── Waiting for approval ────────────────────────────────────────

  /**
   * What the person approves, and the input that does exactly that. Looking
   * everything up also refuses, before asking them, an action on something that
   * is not theirs or does not exist.
   */
  async approval(
    execution: ExecutionContext,
    tool: AssistantTool,
    input: AssistantToolInput,
  ): Promise<ApprovalRequest> {
    const card = (
      type: AssistantApprovalCard["type"],
      facts: Partial<AssistantApprovalCard> = {},
      exactInput: AssistantToolInput = input,
    ): ApprovalRequest => ({
      card: {
        type,
        title: tool.title,
        contact: null,
        phoneNumber: null,
        from: null,
        agent: null,
        name: null,
        at: null,
        count: null,
        details: [],
        spendsCredit: tool.policy.billing === "ringee_credits",
        ...facts,
      },
      input: exactInput,
    });

    switch (tool.name) {
      case "start_ai_voice_agent_call": {
        const agent = await this.agents.require(
          execution,
          String(input.agentId),
        );
        const from = await this.agentCalls.resolveCallerId(
          execution,
          agent,
          textOf(input.fromNumberId) ?? undefined,
        );
        const to = String(input.to);
        const known = await this.contactService.findByPhone(execution, to);
        return card(
          "agent_call",
          {
            contact: known ? toCardContact(known) : null,
            phoneNumber: to,
            from: from.phoneNumber,
            agent: {
              name: agent.name,
              type: agent.type,
              voice: agent.voiceLabel,
            },
            details: this.variableDetails(agent.type, input.variables),
          },
          // The agent's own number can change before they answer: the call goes
          // out from the one they read, or it does not go out.
          { ...input, fromNumberId: from.id },
        );
      }
      case "cancel_ai_voice_agent_call": {
        const call = await this.agentCalls.requireCall(
          execution,
          String(input.callId),
        );
        return card("cancel_agent_call", {
          contact: await this.contactOf(execution, call.contactId),
          phoneNumber: call.toNumber,
        });
      }
      case "delete_contact": {
        const contact = await this.contactOf(execution, input.contactId);
        if (!contact) throw new NotFoundException("Contact not found");
        return card(
          "delete_contact",
          { contact, phoneNumber: contact.phoneNumber },
          // The number they read is the one they confirm.
          { ...input, confirmPhoneNumber: contact.phoneNumber },
        );
      }
      case "cancel_meeting": {
        const meeting = await this.meetings.getMeetingById(
          execution,
          String(input.meetingId),
        );
        return card("cancel_meeting", {
          contact: await this.contactOf(execution, meeting.contactId),
          name: meeting.title,
          at: meeting.scheduledAt.toISOString(),
        });
      }
      case "update_campaign_status": {
        const campaign = await this.campaigns.getForClient(
          execution,
          String(input.campaignId),
        );
        return card("activate_campaign", {
          name: campaign.name,
          count: campaign._count?.leads ?? null,
        });
      }
      case "delete_campaign_lead": {
        const campaignId = String(input.campaignId);
        const [name, lead] = await Promise.all([
          this.campaignName(execution, campaignId),
          this.campaigns.findLeadForClient(
            execution,
            campaignId,
            String(input.leadId),
          ),
        ]);
        return card("remove_lead", {
          name,
          contact: lead.contact ? toCardContact(lead.contact) : null,
          phoneNumber: lead.contact?.phoneNumber ?? null,
        });
      }
      case "remove_from_dnc": {
        const phoneNumber = String(input.phoneNumber);
        const known = await this.contactService.findByPhone(
          execution,
          phoneNumber,
        );
        return card("release_dnc", {
          phoneNumber,
          contact: known ? toCardContact(known) : null,
        });
      }
      case "create_call_session":
        return card("create_session", {
          name: textOf(input.title),
          count: Array.isArray(input.contacts) ? input.contacts.length : null,
        });
      case "update_call_session":
      case "delete_call_session": {
        const { session, items } = await this.sessions.getOwnedSessionWithItems(
          execution,
          String(input.callSessionId),
        );
        const revokes = tool.name === "delete_call_session";
        return card(revokes ? "revoke_session" : "update_session", {
          name: session.title,
          count:
            !revokes && Array.isArray(input.contacts)
              ? input.contacts.length
              : items.length,
        });
      }
      default:
        // An operation the catalog gains later still shows what it was given.
        return card("other", {
          details: Object.entries(input).flatMap(([key, value]) =>
            typeof value === "string" || typeof value === "number"
              ? [{ label: humanize(key), value: String(value).slice(0, 300) }]
              : [],
          ),
        });
    }
  }

  // ── Helpers ─────────────────────────────────────────────────────

  async contactOf(
    execution: ExecutionContext,
    id: unknown,
  ): Promise<AssistantCardContact | null> {
    const contactId = textOf(id);
    if (!contactId) return null;
    const contact = await this.contacts.findByIdForOwner(execution, contactId);
    return contact ? toCardContact(contact) : null;
  }

  private async campaignName(
    execution: ExecutionContext,
    campaignId: string,
  ): Promise<string | null> {
    return (await this.campaigns.getForClient(execution, campaignId)).name;
  }

  /** What the agent will be told, under the labels its own form shows. */
  private variableDetails(
    agentType: string,
    variables: unknown,
  ): AssistantApprovalCard["details"] {
    const given = objectOf(variables);
    const known = this.agents
      .listTypes()
      .find((type) => type.type === agentType)?.variables;
    return Object.entries(given).flatMap(([key, value]) =>
      textOf(value)
        ? [
            {
              label:
                known?.find((variable) => variable.key === key)?.label ??
                humanize(key),
              value: String(value).slice(0, 300),
            },
          ]
        : [],
    );
  }
}

export function toCardContact(
  contact: Pick<
    Contact,
    "id" | "name" | "company" | "phoneNumber" | "timezone"
  >,
): AssistantCardContact {
  return {
    id: contact.id,
    name: contact.name,
    company: contact.company,
    phoneNumber: contact.phoneNumber,
    timezone: contact.timezone,
  };
}

function isoOf(value: unknown): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(String(value)).toISOString();
}

function humanize(key: string): string {
  const words = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}
