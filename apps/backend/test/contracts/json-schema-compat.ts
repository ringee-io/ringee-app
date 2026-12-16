/**
 * Compares two descriptions of the same published contract — the baseline a
 * client was built against and the candidate the server would publish now —
 * and classifies every difference:
 *
 * - `breaking`: an input the baseline accepted may now be refused or ignored,
 *   or a tool or parameter is gone, or a hint moved in the unsafe direction.
 *   Published clients (installed CLIs, MCP hosts that cached `tools/list`)
 *   break on these, so they are refused (docs/developer-platform/COMPATIBILITY.md §1).
 * - `additive`: something new that no existing client can trip over — a new
 *   tool, a new optional parameter, a wider limit.
 * - `changed`: text an assistant reads (a description, the server
 *   instructions) or a hint in the safe direction. Not breaking, but a
 *   behavior change for assistants, so it is reviewed.
 *
 * Unknown keywords and shapes are compared conservatively: if the checker
 * cannot prove a change widens what is accepted, it calls it breaking.
 */

export type Severity = "breaking" | "additive" | "changed";

export interface ContractDifference {
  severity: Severity;
  /** The tool, or `(server)` for server-level facts. */
  subject: string;
  /** Dotted path inside the tool: `inputSchema.properties.limit.maximum`. */
  path: string;
  message: string;
}

export type JsonSchema = Record<string, unknown>;

export interface McpToolSnapshot {
  name: string;
  title?: string;
  description: string;
  annotations: Record<string, unknown>;
  inputSchema: JsonSchema;
  /** Present once the tool declares one (DP-204). */
  outputSchema?: JsonSchema;
}

export interface McpContractSnapshot {
  server: { name: string; version: string; instructions: string };
  tools: McpToolSnapshot[];
}

/** Keywords whose value only describes the schema and never validates. */
const NON_VALIDATING = new Set([
  "description",
  "title",
  "examples",
  "$schema",
  "$id",
  "$comment",
]);

/** Keywords this checker understands; anything else is compared by equality. */
const HANDLED = new Set([
  ...NON_VALIDATING,
  "type",
  "enum",
  "const",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "anyOf",
  "oneOf",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "pattern",
  "format",
  "multipleOf",
  "default",
]);

const LOWER_BOUNDS = ["minimum", "exclusiveMinimum", "minLength", "minItems"];
const UPPER_BOUNDS = ["maximum", "exclusiveMaximum", "maxLength", "maxItems"];

export function compareMcpContracts(
  baseline: McpContractSnapshot,
  candidate: McpContractSnapshot,
): ContractDifference[] {
  const out: ContractDifference[] = [];
  const server = "(server)";

  for (const key of ["name", "version"] as const) {
    if (baseline.server[key] !== candidate.server[key]) {
      out.push({
        severity: "changed",
        subject: server,
        path: key,
        message: `server ${key} changed from "${baseline.server[key]}" to "${candidate.server[key]}"`,
      });
    }
  }
  if (baseline.server.instructions !== candidate.server.instructions) {
    out.push({
      severity: "changed",
      subject: server,
      path: "instructions",
      message:
        "the server instructions assistants read changed (review the text diff)",
    });
  }

  const candidateTools = new Map(candidate.tools.map((t) => [t.name, t]));
  const baselineTools = new Map(baseline.tools.map((t) => [t.name, t]));

  for (const before of baseline.tools) {
    const after = candidateTools.get(before.name);
    if (!after) {
      out.push({
        severity: "breaking",
        subject: before.name,
        path: "",
        message: "tool removed or renamed",
      });
      continue;
    }
    out.push(...compareTool(before, after));
  }
  for (const after of candidate.tools) {
    if (!baselineTools.has(after.name)) {
      out.push({
        severity: "additive",
        subject: after.name,
        path: "",
        message: "new tool",
      });
    }
  }
  return out;
}

function compareTool(
  before: McpToolSnapshot,
  after: McpToolSnapshot,
): ContractDifference[] {
  const out: ContractDifference[] = [];
  const push = (severity: Severity, path: string, message: string) =>
    out.push({ severity, subject: before.name, path, message });

  if (before.description !== after.description) {
    push("changed", "description", "tool description changed");
  }
  if ((before.title ?? null) !== (after.title ?? null)) {
    push("changed", "title", "tool title changed");
  }

  const hints = new Set([
    ...Object.keys(before.annotations ?? {}),
    ...Object.keys(after.annotations ?? {}),
  ]);
  for (const hint of [...hints].sort()) {
    const was = before.annotations?.[hint];
    const now = after.annotations?.[hint];
    if (JSON.stringify(was) === JSON.stringify(now)) continue;
    const path = `annotations.${hint}`;
    if (hint === "readOnlyHint" && was === true && now !== true) {
      push("breaking", path, "a read-only tool now says it may write");
    } else if (hint === "destructiveHint" && was !== true && now === true) {
      push("breaking", path, "a tool now says it may be destructive");
    } else {
      push(
        "changed",
        path,
        `${hint} changed from ${JSON.stringify(was)} to ${JSON.stringify(now)}`,
      );
    }
  }

  for (const difference of compareSchemas(
    before.inputSchema,
    after.inputSchema,
    "inputSchema",
  )) {
    out.push({ ...difference, subject: before.name });
  }
  out.push(...compareOutputs(before, after));
  return out;
}

/**
 * Output schemas run the other way (DP-204): a client validates what the
 * server sends against the schema it cached, so a change is breaking when the
 * tool may now return something the old schema refused — a wider type, a
 * property no longer guaranteed, a removed schema. Comparing the candidate as
 * "before" and the baseline as "after" asks exactly that.
 */
function compareOutputs(
  before: McpToolSnapshot,
  after: McpToolSnapshot,
): ContractDifference[] {
  const subject = before.name;
  if (!before.outputSchema && !after.outputSchema) return [];
  if (!after.outputSchema) {
    return [
      {
        severity: "breaking",
        subject,
        path: "outputSchema",
        message: "output schema removed: clients lose the structure they read",
      },
    ];
  }
  if (!before.outputSchema) {
    return [
      {
        severity: "additive",
        subject,
        path: "outputSchema",
        message: "output schema added",
      },
    ];
  }
  return compareSchemas(
    after.outputSchema,
    before.outputSchema,
    "outputSchema",
    "output",
  ).map(
    (difference): ContractDifference => ({
      ...difference,
      // Narrowing what a tool returns cannot break a client; it is reviewed.
      severity: difference.severity === "breaking" ? "breaking" : "changed",
      subject,
      message: `output: ${difference.message}`,
    }),
  );
}

/**
 * Differences between two JSON Schemas for the same input, where `before` is
 * what clients were built against. `breaking` means `after` may refuse (or
 * ignore) something `before` accepted.
 */
export function compareSchemas(
  before: JsonSchema | boolean | undefined,
  after: JsonSchema | boolean | undefined,
  path: string,
  /**
   * `output` when `before` is the candidate output and `after` the baseline a
   * client validates with (see `compareOutputs`): a property only `before`
   * has is then new output, safe when `after` accepts its values.
   */
  direction: "input" | "output" = "input",
): ContractDifference[] {
  const out: ContractDifference[] = [];
  const push = (severity: Severity, at: string, message: string) =>
    out.push({ severity, subject: "", path: at, message });

  if (before === false || after === false) {
    if (before === false && after !== false) {
      push("additive", path, "values are accepted now");
    } else if (after === false && before !== false) {
      push("breaking", path, "no value is accepted any more");
    }
    return out;
  }
  const b = asObject(before);
  const a = asObject(after);
  const bAny = !hasValidation(b);
  const aAny = !hasValidation(a);
  if (aAny) {
    if (!bAny) {
      push("additive", path, "validation removed (accepts anything now)");
    }
    if (!sameText(b.description, a.description)) {
      push("changed", `${path}.description`, "description changed");
    }
    compareDefault(b, a, path, push);
    return out;
  }
  if (bAny) {
    push("breaking", path, "a value that accepted anything is now validated");
    // Continue to identify the actual narrowed keyword as well, including
    // constraints conjoined with an otherwise unchanged anyOf.
  }

  // Exclusive unions cannot be widened branch-by-branch: a new overlapping
  // branch can make an old value match twice and therefore become invalid.
  if ("oneOf" in b || "oneOf" in a) {
    if (JSON.stringify(b.oneOf) !== JSON.stringify(a.oneOf)) {
      const beforeBranches = b.oneOf as JsonSchema[] | undefined;
      const afterBranches = a.oneOf as JsonSchema[] | undefined;
      const forward =
        beforeBranches?.flatMap((branch, index) =>
          compareSchemas(
            branch,
            afterBranches?.[index],
            `${path}.oneOf[${index}]`,
            direction,
          ),
        ) ?? [];
      const reverse =
        afterBranches?.flatMap((branch, index) =>
          compareSchemas(
            branch,
            beforeBranches?.[index],
            `${path}.oneOf[${index}]`,
            direction,
          ),
        ) ?? [];
      if (
        beforeBranches &&
        afterBranches &&
        beforeBranches.length === afterBranches.length &&
        [...forward, ...reverse].every(
          (difference) => difference.severity === "changed",
        )
      ) {
        // Annotation-only edits preserve every branch's accepted values, so
        // the number of matching branches cannot change.
        out.push(...forward);
      } else {
        push(
          "breaking",
          `${path}.oneOf`,
          "oneOf changed; preservation of exactly one matching branch is not proven",
        );
      }
    }
    out.push(
      ...compareSchemas(
        stripUnion(b, "oneOf"),
        stripUnion(a, "oneOf"),
        path,
        direction,
      ),
    );
    return out;
  }

  // Inclusive unions: every old branch must still match a candidate branch.
  const bBranches = branches(b);
  const aBranches = branches(a);
  if (bBranches || aBranches) {
    const beforeList = bBranches ?? [stripUnion(b, "anyOf")];
    const afterList = aBranches ?? [stripUnion(a, "anyOf")];
    beforeList.forEach((branch, index) => {
      const matched = afterList
        .map((candidate) =>
          compareSchemas(
            branch,
            candidate,
            `${path}.anyOf[${index}]`,
            direction,
          ),
        )
        .filter(
          (differences) => !differences.some((d) => d.severity === "breaking"),
        )
        .sort((left, right) => left.length - right.length)[0];
      if (matched) {
        // A widening or wording change is compatible, but must still be
        // recorded by the independent snapshot freshness check.
        out.push(...matched);
      } else {
        push(
          "breaking",
          `${path}.anyOf[${index}]`,
          "a union member clients could send is no longer accepted",
        );
      }
    });
    if (afterList.length > beforeList.length) {
      push("additive", path, "union accepts more members");
    }
    // anyOf is conjoined with its siblings; a matching branch cannot erase a
    // new minLength, type, pattern, object rule, or other outer constraint.
    out.push(
      ...compareSchemas(
        stripUnion(b, "anyOf"),
        stripUnion(a, "anyOf"),
        path,
        direction,
      ),
    );
    return out;
  }

  // Types.
  const bTypes = typeSet(b);
  const aTypes = typeSet(a);
  if (bTypes && !aTypes) {
    push("additive", `${path}.type`, "type restriction removed");
  } else if (!bTypes && aTypes) {
    push("breaking", `${path}.type`, `now restricted to ${[...aTypes]}`);
  } else if (bTypes && aTypes) {
    const lost = [...bTypes].filter(
      (t) => !aTypes.has(t) && !(t === "integer" && aTypes.has("number")),
    );
    if (lost.length) {
      push(
        "breaking",
        `${path}.type`,
        `type ${[...bTypes].join("|")} became ${[...aTypes].join("|")}`,
      );
    } else if (aTypes.size > bTypes.size || setDiffers(bTypes, aTypes)) {
      push("additive", `${path}.type`, "type widened");
    }
  }

  // Closed sets of values.
  const bValues = valueSet(b);
  const aValues = valueSet(a);
  if (bValues && !aValues) {
    push("additive", `${path}.enum`, "enumeration removed");
  } else if (!bValues && aValues) {
    push("breaking", `${path}.enum`, "now restricted to a set of values");
  } else if (bValues && aValues) {
    const lost = [...bValues].filter((v) => !aValues.has(v));
    const gained = [...aValues].filter((v) => !bValues.has(v));
    if (lost.length) {
      push(
        "breaking",
        `${path}.enum`,
        `values no longer accepted: ${lost.join(", ")}`,
      );
    }
    if (gained.length) {
      push("additive", `${path}.enum`, `new values: ${gained.join(", ")}`);
    }
  }

  // Bounds.
  for (const keyword of LOWER_BOUNDS) {
    compareBound(b, a, keyword, path, "lower", push);
  }
  for (const keyword of UPPER_BOUNDS) {
    compareBound(b, a, keyword, path, "upper", push);
  }

  // Keywords whose widening cannot be proven by comparison.
  for (const keyword of ["pattern", "format", "multipleOf"]) {
    const was = b[keyword];
    const now = a[keyword];
    if (JSON.stringify(was) === JSON.stringify(now)) continue;
    if (now === undefined) {
      push("additive", `${path}.${keyword}`, `${keyword} removed`);
    } else {
      push(
        "breaking",
        `${path}.${keyword}`,
        `${keyword} ${was === undefined ? "added" : "changed"}: ${JSON.stringify(now)}`,
      );
    }
  }

  compareDefault(b, a, path, push);

  // Objects.
  const bProps = (b.properties ?? {}) as Record<string, JsonSchema>;
  const aProps = (a.properties ?? {}) as Record<string, JsonSchema>;
  const bRequired = new Set((b.required ?? []) as string[]);
  const aRequired = new Set((a.required ?? []) as string[]);
  const bExtra = b.additionalProperties as JsonSchema | boolean | undefined;
  const aExtra = a.additionalProperties as JsonSchema | boolean | undefined;
  for (const [name, schema] of Object.entries(bProps)) {
    const at = `${path}.properties.${name}`;
    if (!Object.prototype.hasOwnProperty.call(aProps, name)) {
      if (direction === "input") {
        push("breaking", at, "parameter removed or renamed");
        continue;
      }
      const incompatible =
        aExtra !== false && !hasValidation(asObject(aExtra))
          ? []
          : compareSchemas(schema, aExtra, at, direction).filter(
              ({ severity }) => severity === "breaking",
            );
      if (incompatible.length) out.push(...incompatible);
      else push("additive", at, "new output property");
      continue;
    }
    out.push(...compareSchemas(schema, aProps[name], at, direction));
  }
  for (const name of Object.keys(aProps)) {
    if (Object.prototype.hasOwnProperty.call(bProps, name)) continue;
    const at = `${path}.properties.${name}`;
    const fallbackDifferences = compareSchemas(
      bExtra,
      aProps[name],
      at,
      direction,
    );
    const narrowsFallback = fallbackDifferences.some(
      (difference) => difference.severity === "breaking",
    );
    push(
      aRequired.has(name) || narrowsFallback ? "breaking" : "additive",
      at,
      aRequired.has(name)
        ? "new required parameter"
        : narrowsFallback
          ? "new optional parameter restricts values accepted by the old fallback"
          : "new optional parameter",
    );
    out.push(...fallbackDifferences);
  }
  for (const name of aRequired) {
    if (
      !bRequired.has(name) &&
      (direction === "output" ||
        Object.prototype.hasOwnProperty.call(bProps, name))
    ) {
      push("breaking", `${path}.required`, `"${name}" became required`);
    }
  }
  for (const name of bRequired) {
    if (
      !aRequired.has(name) &&
      (direction === "output" ||
        Object.prototype.hasOwnProperty.call(aProps, name))
    ) {
      push("additive", `${path}.required`, `"${name}" became optional`);
    }
  }
  if (
    "additionalProperties" in b ||
    "additionalProperties" in a ||
    bExtra !== aExtra
  ) {
    out.push(
      ...compareSchemas(
        bExtra,
        aExtra,
        `${path}.additionalProperties`,
        direction,
      ),
    );
  }

  // Arrays.
  if ("items" in b || "items" in a) {
    out.push(
      ...compareSchemas(
        b.items as JsonSchema | undefined,
        a.items as JsonSchema | undefined,
        `${path}.items`,
        direction,
      ),
    );
  }

  // Text.
  if (!sameText(b.description, a.description)) {
    push("changed", `${path}.description`, "description changed");
  }

  // Anything this checker does not model must stay exactly as it was.
  const unknown = new Set(
    [...Object.keys(b), ...Object.keys(a)].filter((k) => !HANDLED.has(k)),
  );
  for (const keyword of unknown) {
    if (JSON.stringify(b[keyword]) !== JSON.stringify(a[keyword])) {
      push(
        "breaking",
        `${path}.${keyword}`,
        `unmodelled keyword "${keyword}" changed; compare by hand`,
      );
    }
  }
  return out;
}

function compareBound(
  b: JsonSchema,
  a: JsonSchema,
  keyword: string,
  path: string,
  side: "lower" | "upper",
  push: (severity: Severity, at: string, message: string) => void,
) {
  const was = b[keyword] as number | undefined;
  const now = a[keyword] as number | undefined;
  if (was === now) return;
  const at = `${path}.${keyword}`;
  if (now === undefined) {
    push("additive", at, `${keyword} ${was} removed`);
    return;
  }
  if (was === undefined) {
    push("breaking", at, `${keyword} ${now} added`);
    return;
  }
  const tighter = side === "lower" ? now > was : now < was;
  push(
    tighter ? "breaking" : "additive",
    at,
    `${keyword} ${was} became ${now}`,
  );
}

/** A default decides what an omitted parameter means. */
function compareDefault(
  b: JsonSchema,
  a: JsonSchema,
  path: string,
  push: (severity: Severity, at: string, message: string) => void,
) {
  if (JSON.stringify(b.default) === JSON.stringify(a.default)) return;
  push(
    "breaking",
    `${path}.default`,
    `default changed from ${JSON.stringify(b.default)} to ${JSON.stringify(a.default)}: callers that omit it get a different result`,
  );
}

/** `undefined` and `true` both mean "accepts anything". */
function asObject(schema: JsonSchema | true | undefined): JsonSchema {
  return schema === undefined || schema === true ? {} : schema;
}

function hasValidation(schema: JsonSchema): boolean {
  return Object.keys(schema).some((k) => !NON_VALIDATING.has(k));
}

function branches(schema: JsonSchema): JsonSchema[] | null {
  const list = schema.anyOf as JsonSchema[] | undefined;
  return Array.isArray(list) ? list : null;
}

function stripUnion(
  schema: JsonSchema,
  keyword: "anyOf" | "oneOf",
): JsonSchema {
  const { [keyword]: _union, ...rest } = schema;
  return rest;
}

function typeSet(schema: JsonSchema): Set<string> | null {
  const type = schema.type;
  if (type === undefined) return null;
  return new Set(Array.isArray(type) ? (type as string[]) : [type as string]);
}

function valueSet(schema: JsonSchema): Set<string> | null {
  if (Array.isArray(schema.enum)) {
    return new Set((schema.enum as unknown[]).map((v) => JSON.stringify(v)));
  }
  if ("const" in schema) return new Set([JSON.stringify(schema.const)]);
  return null;
}

function setDiffers(a: Set<string>, b: Set<string>): boolean {
  return a.size !== b.size || [...a].some((v) => !b.has(v));
}

function sameText(a: unknown, b: unknown): boolean {
  return (a ?? null) === (b ?? null);
}

/** One line per difference, breaking first. */
export function formatDifferences(differences: ContractDifference[]): string {
  const order: Record<Severity, number> = {
    breaking: 0,
    additive: 1,
    changed: 2,
  };
  return [...differences]
    .sort(
      (x, y) =>
        order[x.severity] - order[y.severity] ||
        x.subject.localeCompare(y.subject) ||
        x.path.localeCompare(y.path),
    )
    .map(
      (d) =>
        `  [${d.severity}] ${d.subject}${d.path ? ` ${d.path}` : ""}: ${d.message}`,
    )
    .join("\n");
}
