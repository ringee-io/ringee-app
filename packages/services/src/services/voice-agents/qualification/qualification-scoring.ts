import { BadRequestException } from "@nestjs/common";
import type {
  LeadQualificationConfig,
  LeadQualificationResult,
  QualificationAnswer,
  QualificationQuestion,
  QualificationRule,
  QualificationValue,
} from "@ringee/platform";

const TYPES = new Set([
  "short_text",
  "long_text",
  "number",
  "currency",
  "yes_no",
  "single_selection",
  "multiple_selection",
  "date",
  "email",
]);
const OPERATORS = new Set([
  "equals",
  "not_equals",
  "greater_than",
  "less_than",
  "between",
  "contains",
  "is_one_of",
  "is_answered",
  "semantic",
]);
const ACTIONS = new Set([
  "add_tag",
  "add_to_list",
  "add_to_campaign",
  "notify_sales",
  "webhook",
  "do_not_contact",
  "update_contact_status",
  "schedule_follow_up",
]);
const RESERVED = new Set(["__proto__", "prototype", "constructor"]);
const fail = (message: string): never => {
  throw new BadRequestException(`Qualification: ${message}`);
};
const object = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : fail("Expected an object.");
const text = (v: unknown, max: number, required = false): string =>
  typeof v === "string" && v.length <= max && (!required || v.trim().length > 0)
    ? v.trim()
    : fail(
        `Text must ${required ? "be present and " : ""}have at most ${max} characters.`,
      );
const number = (v: unknown, min: number, max: number): number =>
  typeof v === "number" &&
  Number.isFinite(v) &&
  Number.isInteger(v) &&
  v >= min &&
  v <= max
    ? v
    : fail(`Use a whole number between ${min} and ${max}.`);
const bool = (v: unknown): boolean =>
  typeof v === "boolean" ? v : fail("Expected yes or no.");
const list = (v: unknown, max: number): unknown[] =>
  Array.isArray(v) && v.length <= max
    ? v
    : fail(`Use an array with at most ${max} entries.`);
const id = (v: unknown): string => {
  const s = text(v, 80, true);
  return /^[a-zA-Z0-9_-]+$/.test(s) && !RESERVED.has(s)
    ? s
    : fail("Use stable alphanumeric identifiers.");
};
const uuid = (v: unknown): string => {
  const s = text(v, 36, true);
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    s,
  )
    ? s
    : fail("Choose an existing workspace resource.");
};
const unique = (values: string[]) => {
  if (new Set(values).size !== values.length)
    fail("Identifiers and field names must be unique.");
};

/** Full replacement, not a merge: server-owned versions never come from input. */
export function validateQualificationConfig(
  raw: unknown,
): LeadQualificationConfig {
  if (JSON.stringify(raw ?? null).length > 100_000)
    fail("The configuration is too large.");
  const v = object(raw),
    business = object(v.business),
    conversation = object(v.conversation),
    scheduling = object(v.scheduling);
  if (v.schemaVersion !== 1) fail("Unsupported configuration version.");
  const questions = list(v.questions, 40).map(
    (rawQuestion): QualificationQuestion => {
      const q = object(rawQuestion);
      const answerType = text(
        q.answerType,
        30,
      ) as QualificationQuestion["answerType"];
      if (!TYPES.has(answerType)) fail("Choose a supported answer type.");
      const options = list(q.options, 30).map((o) => text(o, 120, true));
      unique(options);
      if (
        ["single_selection", "multiple_selection"].includes(answerType) &&
        options.length < 2
      )
        fail("Selection questions need at least two options.");
      const weight = number(q.weight, 0, 1000);
      const rules = list(q.rules, 12).map((rawRule): QualificationRule => {
        const r = object(rawRule),
          operator = text(r.operator, 30) as QualificationRule["operator"];
        if (!OPERATORS.has(operator))
          fail("Choose a supported scoring condition.");
        const description = text(r.description, 1000);
        let value: QualificationRule["value"];
        if (!["is_answered", "semantic"].includes(operator)) {
          if (typeof r.value === "string") value = text(r.value, 2000, true);
          else if (typeof r.value === "boolean") value = r.value;
          else if (typeof r.value === "number" && Number.isFinite(r.value))
            value = r.value;
          else if (
            Array.isArray(r.value) &&
            r.value.length > 0 &&
            r.value.length <= 30 &&
            (r.value.every((x) => typeof x === "string" && x.length <= 120) ||
              r.value.every((x) => typeof x === "number" && Number.isFinite(x)))
          )
            value = [...r.value] as string[] | number[];
          else fail("Scoring conditions need a comparison value.");
        }
        if (
          ["greater_than", "less_than", "between"].includes(operator) &&
          !["number", "currency", "date"].includes(answerType)
        )
          fail("Numeric conditions need a number, currency or date question.");
        if (operator === "between") {
          const numeric =
            Array.isArray(value) &&
            value.length === 2 &&
            typeof value[0] === "number" &&
            typeof value[1] === "number" &&
            value[0] <= value[1];
          const dates =
            answerType === "date" &&
            Array.isArray(value) &&
            value.length === 2 &&
            value.every((v) => typeof v === "string" && validDate(v)) &&
            String(value[0]) <= String(value[1]);
          if (!(answerType === "date" ? dates : numeric))
            fail("Between needs an ordered pair of numbers or ISO dates.");
        }
        if (["equals", "not_equals"].includes(operator)) {
          if (
            (["number", "currency"].includes(answerType) &&
              typeof value !== "number") ||
            (answerType === "yes_no" && typeof value !== "boolean") ||
            (answerType === "multiple_selection" &&
              (!Array.isArray(value) ||
                !value.every(
                  (v) => typeof v === "string" && options.includes(v),
                ))) ||
            (answerType === "date" &&
              (typeof value !== "string" || !validDate(value))) ||
            (answerType === "single_selection" &&
              (typeof value !== "string" || !options.includes(value)))
          )
            fail("The comparison value must match the question's answer type.");
        }
        if (
          operator === "contains" &&
          (typeof value !== "string" ||
            ["yes_no", "number", "currency", "date"].includes(answerType))
        )
          fail("Contains needs a text value or a selection option.");
        if (
          operator === "is_one_of" &&
          (answerType === "yes_no" ||
            (["number", "currency"].includes(answerType) &&
              (!Array.isArray(value) ||
                !value.every((v) => typeof v === "number"))))
        )
          fail(
            "Choose comparison values matching the answer type; use Equals for yes/no.",
          );
        if (
          ["greater_than", "less_than"].includes(operator) &&
          !(answerType === "date"
            ? typeof value === "string" && validDate(value)
            : typeof value === "number")
        )
          fail("Enter a numeric threshold or an ISO date.");
        if (operator === "is_one_of" && !Array.isArray(value))
          fail("Is one of needs a list of values.");
        if (operator === "semantic" && !description)
          fail("Describe the semantic condition.");
        return {
          id: id(r.id),
          operator,
          ...(value !== undefined ? { value } : {}),
          points: number(r.points, 0, weight),
          mandatory: bool(r.mandatory),
          disqualify: bool(r.disqualify),
          description,
        };
      });
      unique(rules.map((r) => r.id));
      if (rules.some((r) => r.mandatory && r.disqualify))
        fail(
          "A condition cannot be both mandatory and an automatic disqualifier.",
        );
      if (weight > 0 && rules.length === 0)
        fail("Weighted questions need a scoring condition.");
      const fieldName = id(q.fieldName);
      if (!/^[a-z][a-z0-9_]*$/.test(fieldName))
        fail("Field names use lowercase letters, numbers and underscores.");
      return {
        id: id(q.id),
        fieldName,
        text: text(q.text, 1000, true),
        description: text(q.description, 1000),
        answerType,
        options,
        enabled: bool(q.enabled),
        required: bool(q.required),
        weight,
        followUpInstructions: text(q.followUpInstructions, 2000),
        rules,
        ...(q.contactFieldId ? { contactFieldId: uuid(q.contactFieldId) } : {}),
      };
    },
  );
  unique(questions.map((q) => q.id));
  unique(questions.map((q) => q.fieldName));
  const questionIds = new Set(
    questions.filter((q) => q.enabled).map((q) => q.id),
  );
  const references = (rawIds: unknown): string[] => {
    const ids = list(rawIds, 40).map(id);
    unique(ids);
    if (ids.some((x) => !questionIds.has(x)))
      fail("A required question is missing or disabled.");
    return ids;
  };
  const classifications = list(v.classifications, 12).map((rawClass) => {
    const c = object(rawClass),
      color = text(c.color, 7),
      classId = id(c.id);
    if (["incomplete", "disqualified"].includes(classId))
      fail("This classification identifier is reserved.");
    if (!/^#[a-f0-9]{6}$/i.test(color)) fail("Choose a hex color.");
    return {
      id: classId,
      name: text(c.name, 60, true),
      color,
      minScore: number(c.minScore, 0, 100),
      maxScore: number(c.maxScore, 0, 100),
      qualified: bool(c.qualified),
      requiredQuestionIds: references(c.requiredQuestionIds),
    };
  });
  unique(classifications.map((c) => c.id));
  const sorted = [...classifications].sort((a, b) => a.minScore - b.minScore);
  if (
    !sorted.length ||
    sorted[0].minScore !== 0 ||
    sorted.at(-1)!.maxScore !== 100 ||
    sorted.some(
      (c, i) =>
        c.minScore > c.maxScore ||
        (i > 0 && c.minScore !== sorted[i - 1].maxScore + 1),
    )
  )
    fail("Classification ranges must cover 0–100 without gaps or overlaps.");
  const actions = list(v.actions, 40).map((rawAction) => {
    const a = object(rawAction),
      type = text(
        a.type,
        40,
      ) as LeadQualificationConfig["actions"][number]["type"],
      classificationId = id(a.classificationId);
    if (!ACTIONS.has(type)) fail("Choose a supported action.");
    if (
      ![...classifications.map((c) => c.id), "disqualified"].includes(
        classificationId,
      )
    )
      fail("Actions need a configured classification.");
    return {
      ...(type === "update_contact_status"
        ? { contactStatus: text(a.contactStatus, 60, true) }
        : {}),
      ...(type === "schedule_follow_up"
        ? { delayMinutes: number(a.delayMinutes, 1, 525600) }
        : {}),
      id: id(a.id),
      type,
      classificationId,
      ...(["add_tag", "add_to_list", "add_to_campaign"].includes(type)
        ? { targetId: uuid(a.targetId) }
        : {}),
    };
  });
  unique(actions.map((a) => a.id));
  return {
    schemaVersion: 1,
    templateId: id(v.templateId),
    business: {
      productsServices: text(business.productsServices, 4000),
      idealCustomerProfile: text(business.idealCustomerProfile, 4000),
      targetIndustries: text(business.targetIndustries, 2000),
      tone: text(business.tone, 300),
    },
    conversation: {
      greeting: text(conversation.greeting, 3000),
      reason: text(conversation.reason, 2000),
      objectives: text(conversation.objectives, 4000),
      additionalInstructions: text(conversation.additionalInstructions, 4000),
      closing: text(conversation.closing, 2000),
      objectionHandling: text(conversation.objectionHandling, 4000),
      maxCallSeconds: number(conversation.maxCallSeconds, 60, 3600),
    },
    questions,
    classifications,
    incompleteLabel: text(v.incompleteLabel, 60, true),
    disqualifiedLabel: text(v.disqualifiedLabel, 60, true),
    minimumAnsweredPercent: number(v.minimumAnsweredPercent, 1, 100),
    scheduling: {
      enabled: bool(scheduling.enabled),
      minimumScore: number(scheduling.minimumScore, 0, 100),
      minimumNoticeMinutes: number(scheduling.minimumNoticeMinutes, 0, 525600),
      requiredQuestionIds: references(scheduling.requiredQuestionIds),
      memberIds: list(scheduling.memberIds, 50).map(uuid),
    },
    actions,
  };
}

function validDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

export function validQualificationValue(
  q: QualificationQuestion,
  value: unknown,
): value is QualificationValue {
  switch (q.answerType) {
    case "number":
    case "currency":
      return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        Math.abs(value) <= 1e15 &&
        (q.answerType !== "currency" || value >= 0)
      );
    case "yes_no":
      return typeof value === "boolean";
    case "multiple_selection":
      return (
        Array.isArray(value) &&
        value.length > 0 &&
        value.length <= q.options.length &&
        new Set(value).size === value.length &&
        value.every((v) => typeof v === "string" && q.options.includes(v))
      );
    case "single_selection":
      return typeof value === "string" && q.options.includes(value);
    case "date":
      return typeof value === "string" && validDate(value);
    case "email":
      return (
        typeof value === "string" &&
        value.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
      );
    default:
      return (
        typeof value === "string" &&
        value.trim().length > 0 &&
        value.length <= (q.answerType === "long_text" ? 5000 : 1000)
      );
  }
}

/** Treat malformed/ambiguous extraction as unknown, never as a negative answer. */
export function readQualificationAnswers(
  config: LeadQualificationConfig,
  raw: unknown,
  source: "conversation" | "contact" = "conversation",
): QualificationAnswer[] {
  if (!Array.isArray(raw) || raw.length > 40)
    fail("Provide at most 40 answers.");
  const byId = new Map(
    config.questions.filter((q) => q.enabled).map((q) => [q.id, q]),
  );
  const seen = new Set<string>();
  return (raw as unknown[]).flatMap((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const a = item as Record<string, unknown>,
      q = byId.get(String(a.questionId));
    if (!q || seen.has(q.id)) return [];
    seen.add(q.id);
    const evidence =
      typeof a.evidence === "string" ? a.evidence.slice(0, 2000) : "";
    const confirmed =
      a.confidence === "confirmed" &&
      validQualificationValue(q, a.value) &&
      !!evidence.trim();
    return [
      {
        questionId: q.id,
        value: confirmed ? (a.value as QualificationValue) : null,
        confidence: confirmed
          ? ("confirmed" as const)
          : a.confidence === "uncertain"
            ? ("uncertain" as const)
            : ("unknown" as const),
        evidence,
        source,
        semantic:
          Array.isArray(a.semantic) && a.semantic.length <= 12
            ? a.semantic.flatMap((entry: unknown) => {
                if (!entry || typeof entry !== "object") return [];
                const s = entry as Record<string, unknown>;
                if (
                  !q.rules.some(
                    (r) => r.id === s.ruleId && r.operator === "semantic",
                  )
                )
                  return [];
                return [
                  {
                    ruleId: String(s.ruleId),
                    matches:
                      confirmed &&
                      typeof s.matches === "boolean" &&
                      typeof s.evidence === "string" &&
                      s.evidence.trim()
                        ? s.matches
                        : null,
                    evidence:
                      typeof s.evidence === "string"
                        ? s.evidence.slice(0, 1000)
                        : "",
                  },
                ];
              })
            : [],
      },
    ];
  });
}

export function evaluateQualificationRule(
  rule: QualificationRule,
  answer: QualificationAnswer | undefined,
): boolean | null {
  if (!answer || answer.confidence !== "confirmed" || answer.value === null)
    return null;
  const value = answer.value,
    target = rule.value;
  const normalized = (v: unknown) =>
    typeof v === "string" ? v.trim().toLocaleLowerCase("en-US") : v;
  const equal = (a: unknown, b: unknown) =>
    Array.isArray(a) && Array.isArray(b)
      ? a.length === b.length &&
        [...a]
          .map(normalized)
          .sort()
          .every((v, i) => v === [...b].map(normalized).sort()[i])
      : normalized(a) === normalized(b);
  switch (rule.operator) {
    case "is_answered":
      return true;
    case "semantic":
      return answer.semantic.find((s) => s.ruleId === rule.id)?.matches ?? null;
    case "equals":
      return equal(value, target);
    case "not_equals":
      return !equal(value, target);
    case "greater_than":
    case "less_than": {
      const a =
        typeof value === "number"
          ? value
          : typeof value === "string" && validDate(value)
            ? Date.parse(value)
            : NaN;
      const b =
        typeof target === "number"
          ? target
          : typeof target === "string" && validDate(target)
            ? Date.parse(target)
            : NaN;
      return Number.isFinite(a) && Number.isFinite(b)
        ? rule.operator === "greater_than"
          ? a > b
          : a < b
        : null;
    }
    case "between": {
      const numeric =
        typeof value === "number"
          ? value
          : typeof value === "string" && validDate(value)
            ? Date.parse(value)
            : NaN;
      const range = Array.isArray(target)
        ? target.map((v) =>
            typeof v === "number"
              ? v
              : typeof v === "string" && validDate(v)
                ? Date.parse(v)
                : NaN,
          )
        : [];
      return range.length === 2 &&
        Number.isFinite(numeric) &&
        range.every(Number.isFinite)
        ? numeric >= range[0] && numeric <= range[1]
        : null;
    }
    case "contains":
      return typeof value === "string" && typeof target === "string"
        ? value
            .toLocaleLowerCase("en-US")
            .includes(target.toLocaleLowerCase("en-US"))
        : Array.isArray(value)
          ? value.some((v) => equal(v, target))
          : null;
    case "is_one_of":
      return Array.isArray(target)
        ? Array.isArray(value)
          ? value.some((v) => target.some((t) => equal(v, t)))
          : target.some((t) => equal(value, t))
        : null;
  }
}

export function scoreQualification(
  config: LeadQualificationConfig,
  answers: QualificationAnswer[],
  context: {
    reached?: boolean;
    doNotContact?: boolean;
    summary?: string;
    painPoints?: string[];
    needs?: string[];
    objections?: string[];
    interestLevel?: LeadQualificationResult["interestLevel"];
    recommendedNextAction?: string;
  } = {},
): LeadQualificationResult {
  const questions = config.questions.filter((q) => q.enabled),
    byId = new Map(answers.map((a) => [a.questionId, a]));
  const missing = questions
    .filter(
      (q) =>
        byId.get(q.id)?.confidence !== "confirmed" ||
        byId.get(q.id)?.value === null,
    )
    .map((q) => q.id);
  const ruleResults: LeadQualificationResult["ruleResults"] = [];
  const failures: string[] = [];
  let earned = 0,
    possible = 0,
    unresolvedMandatory = false;
  for (const q of questions) {
    let points = 0,
      allKnown = true;
    for (const r of q.rules) {
      const matches = evaluateQualificationRule(r, byId.get(q.id));
      ruleResults.push({
        questionId: q.id,
        ruleId: r.id,
        matches,
        points: matches === true ? r.points : 0,
      });
      if (matches === null) {
        allKnown = false;
        if (r.mandatory || r.disqualify) unresolvedMandatory = true;
      }
      if (
        (r.mandatory && matches === false) ||
        (r.disqualify && matches === true)
      )
        failures.push(q.fieldName);
      if (matches === true) points += r.points;
    }
    if (!allKnown && q.weight > 0 && !missing.includes(q.id))
      missing.push(q.id);
    if (allKnown && !missing.includes(q.id)) {
      earned += Math.min(points, q.weight);
      possible += q.weight;
    }
  }
  const incomplete =
    context.reached === false ||
    questions.length === 0 ||
    questions.some((q) => q.required && missing.includes(q.id)) ||
    unresolvedMandatory ||
    ((questions.length - missing.length) * 100) /
      Math.max(questions.length, 1) <
      config.minimumAnsweredPercent ||
    possible === 0;
  const disqualified =
    context.doNotContact === true ||
    (context.reached !== false && failures.length > 0);
  const score = incomplete
    ? null
    : Math.max(0, Math.min(100, Math.round((earned / possible) * 100)));
  const classification =
    score === null
      ? undefined
      : config.classifications.find(
          (c) => score >= c.minScore && score <= c.maxScore,
        );
  const classIncomplete =
    classification?.requiredQuestionIds.some((q) => missing.includes(q)) ??
    false;
  const status = disqualified
    ? "disqualified"
    : incomplete || classIncomplete
      ? "incomplete"
      : "completed";
  const named = (name: string) => {
    const question = questions.find((q) => q.fieldName === name);
    const answer = question ? byId.get(question.id) : undefined;
    return answer?.confidence === "confirmed" ? answer.value : null;
  };
  return {
    score: status === "incomplete" ? null : score,
    classificationId:
      status === "disqualified"
        ? "disqualified"
        : status === "incomplete"
          ? "incomplete"
          : classification!.id,
    classification:
      status === "disqualified"
        ? config.disqualifiedLabel
        : status === "incomplete"
          ? config.incompleteLabel
          : classification!.name,
    color:
      status === "disqualified"
        ? "#64748b"
        : status === "incomplete"
          ? "#94a3b8"
          : classification!.color,
    status,
    qualified: status === "completed" && classification!.qualified,
    reason: context.doNotContact
      ? "The prospect requested no further contact."
      : disqualified
        ? `Qualification criteria failed: ${[...new Set(failures)].join(", ")}.`
        : status === "incomplete"
          ? "Insufficient confirmed information to determine qualification."
          : `Confirmed answers meet the ${classification!.name} score range.`,
    missingQuestionIds: missing,
    answers,
    ruleResults,
    summary: context.summary ?? "",
    budget:
      typeof named("budget") === "number" ? (named("budget") as number) : null,
    decisionMakingAuthority:
      typeof named("authority") === "boolean" ||
      typeof named("authority") === "string"
        ? (named("authority") as boolean | string)
        : null,
    purchaseTimeline:
      typeof named("timeline") === "number" ||
      typeof named("timeline") === "string"
        ? (named("timeline") as number | string)
        : null,
    currentSolution:
      typeof named("current_solution") === "string"
        ? (named("current_solution") as string)
        : null,
    meetingStatus: "unknown",
    followUpStatus: "unknown",
    painPoints: context.painPoints ?? [],
    needs: context.needs ?? [],
    objections: context.objections ?? [],
    interestLevel: context.interestLevel ?? "unknown",
    recommendedNextAction: context.doNotContact
      ? "Do not contact."
      : (context.recommendedNextAction ?? ""),
    doNotContact: context.doNotContact === true,
  };
}

/** Final unknowns cannot erase confirmed values collected during the call. */
export function mergeQualificationAnswers(
  previous: QualificationAnswer[],
  incoming: QualificationAnswer[],
  mode: "live" | "final" = "live",
): QualificationAnswer[] {
  const answers = new Map(previous.map((a) => [a.questionId, a]));
  for (const answer of incoming) {
    const previous = answers.get(answer.questionId);
    if (
      mode === "final" &&
      previous?.confidence === "confirmed" &&
      previous.source === "conversation"
    ) {
      // Live confirmations are authoritative. Final extraction can complete
      // unknown semantic evidence without replacing the prospect's saved value.
      const semantic = new Map(previous.semantic.map((s) => [s.ruleId, s]));
      const sameValue = Array.isArray(previous.value)
        ? Array.isArray(answer.value) &&
          previous.value.length === answer.value.length &&
          previous.value.every((v) => (answer.value as string[]).includes(v))
        : previous.value === answer.value;
      if (answer.confidence === "confirmed" && sameValue)
        for (const evaluation of answer.semantic)
          if (semantic.get(evaluation.ruleId)?.matches == null)
            semantic.set(evaluation.ruleId, evaluation);
      answers.set(answer.questionId, {
        ...previous,
        semantic: [...semantic.values()],
      });
    } else if (
      answer.confidence === "confirmed" ||
      previous?.confidence !== "confirmed"
    )
      answers.set(answer.questionId, answer);
  }
  return [...answers.values()];
}
