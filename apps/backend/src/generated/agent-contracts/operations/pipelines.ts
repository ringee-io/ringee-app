// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/pipelines.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import {
  GetAiPipelineResultsShape,
  ListAiPipelinesShape,
} from "../schemas/index";
import { defineOperation } from "./types";

/** AI pipelines (analysis results and recommendations). */

export const listAiPipelines = defineOperation({
  id: "pipelines.list",
  matrixId: "AP-1",
  resource: "AI pipelines",
  name: "List pipelines",
  title: "List AI pipelines",
  summary:
    "Available AI analyses with enabled contexts, pending actions and new eligible calls.",
  service: "PipelineActivationService.listPipelinesOverview",
  policy: {
    workspace: "any",
    authority: "admin",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason: "Which aggregates an integration may read",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_ai_pipelines",
        title: "List AI pipelines",
        description:
          "List the AI analysis pipelines available to this workspace (e.g. " +
          "follow-up recommendations, objection intelligence) with, for each " +
          "one, how many contexts have it enabled, how many actions are " +
          "pending and how many new calls are eligible since the last run. " +
          "Start here, then read one pipeline with get_ai_pipeline_results. " +
          "Organization admins only.",
        input: ListAiPipelinesShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["pipelines list"],
      example: "ringee pipelines list",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: false,
    sensitive: false,
    action: "Owner decision for Public",
  },
});

export const getAiPipelineResults = defineOperation({
  id: "pipelines.results",
  matrixId: "AP-2",
  resource: "AI pipelines",
  name: "Pipeline results",
  title: "AI pipeline results",
  summary:
    "One pipeline's analysis for one context: state, confidence, recommended actions.",
  service: "PipelineResultsService.getResults",
  policy: {
    workspace: "any",
    authority: "admin",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason: "Which aggregates an integration may read",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "get_ai_pipeline_results",
        title: "AI pipeline results",
        description:
          "Read one AI pipeline's analysis for one context. A context is " +
          "either a single campaign, the organization's calls outside " +
          "campaigns, or (for freelancers) personal calls — each is analysed " +
          "separately. Returns the context's activation state, when it last " +
          "ran, its confidence, and the resulting recommended actions. For " +
          "objection_intelligence it also returns the ranked objections with " +
          "their recommended responses and the run-over-run trend. " +
          "Read-only. Organization admins only.",
        input: GetAiPipelineResultsShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["pipelines results"],
      example:
        "ringee pipelines results objection_intelligence --campaign <campaignId>",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: false,
    action:
      "Composition and the admin check moved into the service (DP-205); Public waits for D-10",
  },
});

export const actOnPendingActions = defineOperation({
  id: "pipelines.actions",
  matrixId: "AP-3",
  resource: "AI pipelines",
  name: "Act on pending actions",
  title: "Act on recommendations",
  summary: "Complete, dismiss or snooze an AI recommendation.",
  service: "PendingActionService.complete",
  serviceNote: "also dismiss and snooze; dashboard only",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "natural",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason: "Integration principals acting on AI recommendations",
    },
    mcp: {
      status: "deferred",
      decision: "D-10",
      reason: "Integration principals acting on AI recommendations",
    },
    cli: {
      status: "deferred",
      decision: "D-10",
      reason: "Integration principals acting on AI recommendations",
    },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Owner decision",
  },
});
