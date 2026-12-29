import type { Provider } from "@nestjs/common";
import { AssistantActionsService } from "./assistant-actions.service";
import { AssistantAuthorityService } from "./assistant-authority.service";
import { AssistantBillingService } from "./assistant-billing.service";
import { AssistantCardsService } from "./assistant-cards.service";
import { AssistantContextService } from "./assistant-context.service";
import { AssistantSuggestionsService } from "./assistant-suggestions.service";
import { AssistantSummaryService } from "./assistant-summary.service";
import { AssistantTurnLockService } from "./assistant-turn-lock.service";
import { AssistantTurnService } from "./assistant-turn.service";
import { AssistantUndoService } from "./assistant-undo.service";
import { AssistantService } from "./assistant.service";

export * from "./assistant.types";
export { mayUse, needsApproval } from "./assistant-policy";
export * from "./assistant.service";
export * from "./assistant-actions.service";
export * from "./assistant-suggestions.service";
export * from "./assistant-usage.service";

/**
 * Registered by the backend's AssistantModule and not by ServicesModule: they
 * need `ASSISTANT_TOOLS`, which only the API can provide, and the worker that
 * shares ServicesModule has no assistant. `AssistantUsageService` only counts
 * what they left written, so it is in ServicesModule like any other.
 */
export const ASSISTANT_PROVIDERS: Provider[] = [
  AssistantService,
  AssistantTurnService,
  AssistantTurnLockService,
  AssistantActionsService,
  AssistantAuthorityService,
  AssistantBillingService,
  AssistantCardsService,
  AssistantContextService,
  AssistantSummaryService,
  AssistantSuggestionsService,
  AssistantUndoService,
];
