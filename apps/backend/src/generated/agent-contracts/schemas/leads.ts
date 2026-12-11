// GENERATED FILE — do not edit.
// Source: packages/agent/src/schemas/leads.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { z } from "zod";

/**
 * Lead prospecting tool inputs (Apollo / Prospeo).
 *
 * Each `…Shape` is the input the MCP server registers for one tool (DP-203):
 * the backend compiles a generated copy of this file, so the JSON Schema MCP
 * clients receive comes from here. The CLI and the ChatGPT app validate with
 * the `…Schema` object built from the same shape. Changing a shape changes the
 * published MCP contract: add, never rename or tighten
 * (docs/developer-platform/COMPATIBILITY.md).
 */

const ProviderEnum = z
  .enum(["apollo", "prospeo"])
  .describe(
    "Optional enrichment provider to use. Defaults to whichever the user has connected — Apollo is preferred when both are available.",
  );

export const SearchLeadsShape = {
  provider: ProviderEnum.optional(),
  keywords: z
    .string()
    .max(500)
    .optional()
    .describe("Free-text / boolean keyword search (e.g. 'VP marketing SaaS')."),
  jobTitles: z
    .array(z.string().min(1).max(100))
    .max(20)
    .optional()
    .describe(
      "Match any of these job titles (e.g. ['VP Sales', 'Head of Sales']).",
    ),
  jobTitlesExclude: z
    .array(z.string().min(1).max(100))
    .max(20)
    .optional()
    .describe("Exclude leads matching any of these titles."),
  seniorities: z
    .array(z.string().min(1).max(50))
    .max(20)
    .optional()
    .describe(
      "Seniority bands (e.g. ['c_suite','vp','director','manager']). Provider-specific.",
    ),
  departments: z
    .array(z.string().min(1).max(50))
    .max(20)
    .optional()
    .describe("Departments (e.g. ['sales','marketing','engineering'])."),
  personCountries: z
    .array(z.string().min(2).max(60))
    .max(20)
    .optional()
    .describe("ISO country codes or names for the person's location."),
  personCities: z.array(z.string().max(100)).max(20).optional(),
  industries: z.array(z.string().max(100)).max(20).optional(),
  companyDomains: z
    .array(z.string().max(120))
    .max(20)
    .optional()
    .describe("Company domains (e.g. ['stripe.com'])."),
  companyNames: z.array(z.string().max(120)).max(20).optional(),
  employeeCountRanges: z
    .array(z.string().max(20))
    .max(10)
    .optional()
    .describe("Employee-count buckets (e.g. ['1-10','11-50','51-200'])."),
  technologies: z.array(z.string().max(80)).max(20).optional(),
  hasEmail: z.boolean().optional(),
  hasPhone: z.boolean().optional(),
  emailVerified: z.boolean().optional(),
  page: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("1-based page. Defaults to 1."),
  perPage: z
    .number()
    .int()
    .min(1)
    .max(25)
    .optional()
    .describe("Results per page. Defaults to 25, capped at 25."),
};

export const RevealLeadShape = {
  jobId: z
    .string()
    .uuid()
    .describe("UUID of the lead search job returned by search_leads."),
  externalId: z
    .string()
    .min(1)
    .max(200)
    .describe(
      "Candidate.externalId from the search result you want to reveal.",
    ),
  revealPhone: z
    .boolean()
    .optional()
    .describe(
      "Set true to also reveal a mobile phone number. Costs extra credits with the upstream provider.",
    ),
};

export const ImportLeadsShape = {
  jobId: z
    .string()
    .uuid()
    .describe(
      "UUID of the lead search job containing the candidates to import.",
    ),
  externalIds: z
    .array(z.string().min(1).max(200))
    .min(1)
    .max(50)
    .describe(
      "Candidate externalIds from that job's results to import as contacts.",
    ),
  tagIds: z
    .array(z.string().uuid())
    .max(10)
    .optional()
    .describe("Optional tag UUIDs to assign to every imported contact."),
};

export const SearchLeadsSchema = z.object(SearchLeadsShape);
export const RevealLeadSchema = z.object(RevealLeadShape);
export const ImportLeadsSchema = z.object(ImportLeadsShape);

export type SearchLeadsInput = z.infer<typeof SearchLeadsSchema>;
export type RevealLeadInput = z.infer<typeof RevealLeadSchema>;
export type ImportLeadsInput = z.infer<typeof ImportLeadsSchema>;
