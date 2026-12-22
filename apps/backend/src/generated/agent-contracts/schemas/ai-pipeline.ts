// GENERATED FILE — do not edit.
// Source: packages/agent/src/schemas/ai-pipeline.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { z } from "zod";
import {
  AI_PIPELINE_TYPE_VALUES,
  PIPELINE_CONTEXT_TYPE_VALUES,
} from "./common";

/**
 * AI pipeline tool inputs (analysis results).
 *
 * Each `…Shape` is the input the MCP server registers for one tool (DP-203):
 * the backend compiles a generated copy of this file, so the JSON Schema MCP
 * clients receive comes from here. The CLI and the ChatGPT app validate with
 * the `…Schema` object built from the same shape. Changing a shape changes the
 * published MCP contract: add, never rename or tighten
 * (docs/developer-platform/COMPATIBILITY.md).
 */

export const ListAiPipelinesShape = {};

export const GetAiPipelineResultsShape = {
  pipeline: z
    .enum(AI_PIPELINE_TYPE_VALUES)
    .describe(
      "Which pipeline's analysis to read, as listed by list_ai_pipelines.",
    ),
  contextType: z
    .enum(PIPELINE_CONTEXT_TYPE_VALUES)
    .describe(
      "Which slice of data the pipeline analysed: one 'campaign', the " +
        "organization's calls outside campaigns, or a freelancer's 'personal' " +
        "calls. Each context is analysed and enabled independently.",
    ),
  campaignId: z
    .string()
    .uuid()
    .optional()
    .describe("Required when contextType is 'campaign'."),
  status: z
    .enum(["pending", "completed", "dismissed", "snoozed"])
    .optional()
    .describe("Filter the resulting actions by state. Defaults to pending."),
};

export const ListAiPipelinesSchema = z.object(ListAiPipelinesShape);

/**
 * The CLI also refuses a campaign context without its campaign before sending;
 * the server answers the same with a 400. The refinement is not part of the
 * published JSON Schema, which comes from the shape alone.
 */
export const GetAiPipelineResultsSchema = z
  .object(GetAiPipelineResultsShape)
  .refine((v) => v.contextType !== "campaign" || !!v.campaignId, {
    message: "campaignId is required when contextType is 'campaign'.",
    path: ["campaignId"],
  });

export type ListAiPipelinesInput = z.infer<typeof ListAiPipelinesSchema>;
export type GetAiPipelineResultsInput = z.infer<
  typeof GetAiPipelineResultsSchema
>;
