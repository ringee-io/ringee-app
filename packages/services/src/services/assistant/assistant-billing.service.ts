import { Injectable, Logger } from "@nestjs/common";
import { AiConversationRepository } from "@ringee/database";
import {
  computeTokenCost,
  isModelPriced,
  type AiRefusal,
  type AiUsage,
  type OwnershipContext,
} from "@ringee/platform";
import { CreditService, incurredCostDebitRef } from "../credit.service";
import { errorKind } from "../error-kind.util";

/**
 * The assistant is sold at cost (BILL-024): the person pays what Claude
 * charges for each reply and nothing on top. A constant, not a setting —
 * `AI_TOKEN_MARGIN` belongs to AI Agents and may be more than 1.
 */
const ASSISTANT_TOKEN_MARGIN = 1;

/** A debit that did not land is tried again under the same key. */
const DEBIT_ATTEMPTS = 3;

export interface AssistantCharge {
  costCredits: number;
  /** What the conversation has cost so far. Null when it could not be added up. */
  conversationTotalCost: number | null;
}

/** The debit never landed, so nothing more may be spent on this turn. */
export class AssistantChargeError extends Error {}

@Injectable()
export class AssistantBillingService {
  private readonly logger = new Logger(AssistantBillingService.name);

  constructor(
    private readonly credits: CreditService,
    private readonly conversations: AiConversationRepository,
  ) {}

  /** Whether a reply of this model can be charged. Without a price, none is asked for. */
  canCharge(model: string): boolean {
    return isModelPriced(model);
  }

  async hasCredit(ctx: OwnershipContext): Promise<boolean> {
    return (await this.credits.getBalance(ctx)) > 0;
  }

  /**
   * Debits one reply at the tokens Claude reported for it: a finished one, one
   * the person stopped, one that failed halfway, or a summary. Claude does not
   * bill some refusals although it counts their tokens; neither does Ringee.
   */
  async charge(
    ctx: OwnershipContext,
    conversationId: string,
    usage: AiUsage | undefined,
    options: { source: string; refusal?: AiRefusal },
  ): Promise<AssistantCharge> {
    const cost =
      usage && options.refusal?.billed !== false ? exactCost(usage) : 0;
    if (cost <= 0) {
      const conversation = await this.conversations.findById(conversationId);
      return {
        costCredits: 0,
        conversationTotalCost: conversation?.totalCostCredits ?? 0,
      };
    }

    // The reply was already paid for upstream, so it is a new cost, not a
    // replay — but this one debit keeps its key however often it is tried.
    const ref = incurredCostDebitRef(
      `ai-assistant:${conversationId}`,
      options.source,
    );
    await this.debit(ctx, cost, ref);
    return {
      costCredits: cost,
      conversationTotalCost: await this.addToTotal(conversationId, cost),
    };
  }

  /**
   * What the conversation has cost, a figure to show. The ledger is the account
   * and already has this reply, so a total that could not be written does not
   * take away an answer the person has paid for.
   */
  private async addToTotal(
    conversationId: string,
    cost: number,
  ): Promise<number | null> {
    try {
      const { totalCostCredits } = await this.conversations.incrementCost(
        conversationId,
        cost,
      );
      return totalCostCredits;
    } catch (error) {
      this.logger.error(
        `Could not add to the total of assistant conversation ${conversationId} (${errorKind(error)})`,
      );
      return null;
    }
  }

  private async debit(
    ctx: OwnershipContext,
    cost: number,
    ref: ReturnType<typeof incurredCostDebitRef>,
  ): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.credits.consumeCredits(ctx, cost, ref);
        return;
      } catch (error) {
        this.logger.error(
          `Assistant debit ${ref.idempotencyKey} failed, attempt ${attempt} of ${DEBIT_ATTEMPTS} (${errorKind(error)})`,
        );
        if (attempt >= DEBIT_ATTEMPTS)
          throw new AssistantChargeError("The reply could not be charged");
      }
    }
  }
}

/**
 * Claude's cheapest token costs a hundred-millionth of a dollar, so nine
 * decimals keep every price exact and only drop floating-point dust.
 */
function exactCost(usage: AiUsage): number {
  const { chargedCredits } = computeTokenCost(
    usage.model,
    usage,
    ASSISTANT_TOKEN_MARGIN,
  );
  return Math.round(chargedCredits * 1e9) / 1e9;
}
