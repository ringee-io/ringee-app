import { ForbiddenException, Injectable } from "@nestjs/common";
import { OrganizationRepository, PendingActionStatus } from "@ringee/database";
import type { OwnershipContext } from "@ringee/platform";
import type { PipelineType } from "./ai-pipeline.types";
import { PendingActionService } from "./pending-action.service";
import {
  PipelineActivationService,
  type ContextDescriptor,
} from "./pipeline-activation.service";
import { contextKey } from "./pipeline-context";
import { ObjectionInsightService } from "./pipelines/objection-intelligence/objection-insight.service";

/**
 * One AI pipeline's results for one context (DP-205, moved from the MCP
 * adapter): the context's activation row, its recommended actions and, for
 * objection intelligence, the objections found. It sits beside its sources
 * because `ObjectionInsightService` already depends on
 * `PipelineActivationService` and `PendingActionService`.
 */
@Injectable()
export class PipelineResultsService {
  constructor(
    private readonly activations: PipelineActivationService,
    private readonly pendingActions: PendingActionService,
    private readonly objectionInsights: ObjectionInsightService,
    private readonly organizations: OrganizationRepository,
  ) {}

  async getResults(
    ctx: OwnershipContext,
    input: {
      pipeline: PipelineType;
      descriptor: ContextDescriptor;
      status?: PendingActionStatus;
    },
  ) {
    // Pipeline results are an administrator's view, re-checked here and not
    // only in the adapter (a personal workspace's owner is its admin).
    if (!(await this.organizations.isWorkspaceAdmin(ctx))) {
      throw new ForbiddenException(
        "This action is restricted to organization admins",
      );
    }

    // Resolves and verifies the context: the campaign belongs to the
    // workspace, an organization context needs an organization, …
    const context = await this.activations.resolveDescriptor(
      ctx,
      input.descriptor,
    );
    const key = contextKey(context);

    const summary = await this.activations.getActivationSummary(
      ctx,
      input.pipeline,
    );
    const row = [
      ...summary.campaigns,
      summary.organization,
      summary.personal,
    ].find((r) => r?.contextKey === key);

    const status = input.status ?? PendingActionStatus.pending;
    const actions = await this.pendingActions.list(ctx, {
      contextKey: key,
      status,
    });

    const objections =
      input.pipeline === "objection_intelligence"
        ? await this.objectionInsights.listForContext(ctx, input.descriptor)
        : null;

    return { summary, key, row: row ?? null, status, actions, objections };
  }
}
