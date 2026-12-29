import type { AiToolDefinition } from "@ringee/platform";
import { ASSISTANT_PAGES, type AssistantPage } from "./assistant.types";

/**
 * What the assistant can put in front of the person instead of doing it: a
 * button that dials, and a link to the page where something is done. They touch
 * no data, so they are not operations of the catalog.
 */
export const OFFER_CALL = "offer_call";
export const OPEN_PAGE = "open_page";

export const INTERFACE_TOOLS: readonly AiToolDefinition[] = [
  {
    name: OFFER_CALL,
    description:
      "Show the person a button that dials a contact, or a phone number, when they press it. " +
      "This is the only way to call from here: nobody is called until the person presses it. " +
      "Pass contactId when the person is a saved contact, or phoneNumber otherwise.",
    parameters: {
      type: "object",
      properties: {
        contactId: {
          type: "string",
          format: "uuid",
          description: "The contact to call, as a tool result gave it.",
        },
        phoneNumber: {
          type: "string",
          description:
            "The number to call in E.164 (e.g. +14155552671), when there is no contact.",
        },
      },
    },
  },
  {
    name: OPEN_PAGE,
    description:
      "Show the person a link to a page of Ringee, for what is done there and not from here. " +
      "ai_agents finds new leads, unlocks their contact details and imports them.",
    parameters: {
      type: "object",
      properties: {
        page: { type: "string", enum: [...ASSISTANT_PAGES] },
      },
      required: ["page"],
    },
  },
];

export function isAssistantPage(value: unknown): value is AssistantPage {
  return (ASSISTANT_PAGES as readonly unknown[]).includes(value);
}
