import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  qualificationTemplate,
  QUALIFICATION_TEMPLATES,
} from "./qualification-templates";
import {
  evaluateQualificationRule,
  mergeQualificationAnswers,
  readQualificationAnswers,
  scoreQualification,
  validateQualificationConfig,
  validQualificationValue,
} from "./qualification-scoring";
import {
  LeadQualificationBlueprint,
  qualificationInsight,
} from "../blueprints/lead-qualification.blueprint";
import type {
  QualificationAnswer,
  QualificationQuestion,
  QualificationRule,
} from "@ringee/platform";

const answer = (
  questionId: string,
  value: QualificationAnswer["value"],
  semantic: QualificationAnswer["semantic"] = [],
): QualificationAnswer => ({
  questionId,
  value,
  confidence: "confirmed",
  evidence: "The prospect explicitly confirmed this answer.",
  source: "conversation",
  semantic,
});
const bantAnswers = () => [
  answer("budget", 1500),
  answer("authority", true),
  answer("need", "We need to reduce missed calls", [
    {
      ruleId: "clear_need",
      matches: true,
      evidence: "We miss customer calls every day.",
    },
  ]),
  answer("timeline", 20),
];

describe("qualification configuration and templates", () => {
  for (const template of QUALIFICATION_TEMPLATES)
    it(`validates editable ${template.name} defaults`, () => {
      const config = validateQualificationConfig(
        qualificationTemplate(template.id),
      );
      assert.equal(config.templateId, template.id);
    });
  it("rejects duplicated question IDs, internal fields and reserved keys", () => {
    const config = qualificationTemplate();
    config.questions[1].id = config.questions[0].id;
    assert.throws(() => validateQualificationConfig(config));
    config.questions[1].id = "authority";
    config.questions[1].fieldName = "__proto__";
    assert.throws(() => validateQualificationConfig(config));
  });
  it("rejects overlapping or incomplete classification thresholds", () => {
    const config = qualificationTemplate();
    config.classifications[0].minScore = 79;
    assert.throws(() => validateQualificationConfig(config));
    config.classifications[0].minScore = 81;
    assert.throws(() => validateQualificationConfig(config));
  });
  it("rejects unknown actions, malformed links, invalid references and oversized work", () => {
    const config = qualificationTemplate();
    config.actions = [
      {
        id: "a",
        classificationId: "hot",
        type: "add_tag",
        targetId: "foreign-or-malformed",
      },
    ];
    assert.throws(() => validateQualificationConfig(config));
    config.actions = [];
    config.scheduling.requiredQuestionIds = ["invented"];
    assert.throws(() => validateQualificationConfig(config));
    config.scheduling.requiredQuestionIds = [];
    config.questions = Array(41).fill(config.questions[0]);
    assert.throws(() => validateQualificationConfig(config));
  });
  it("requires valid numeric conditions and meaningful semantic criteria", () => {
    const config = qualificationTemplate();
    config.questions[0].rules[0].value = "a lot";
    assert.throws(() => validateQualificationConfig(config));
    config.questions[0].rules[0].value = 1000;
    config.questions[2].rules[0].description = "";
    assert.throws(() => validateQualificationConfig(config));
  });
  it("rejects conditions whose operands cannot match the answer type", () => {
    for (const [answerType, operator, value] of [
      ["single_selection", "equals", 10],
      ["yes_no", "contains", "yes"],
      ["number", "contains", "10"],
      ["currency", "contains", "10"],
      ["date", "greater_than", 1000],
    ] as const) {
      const config = qualificationTemplate();
      Object.assign(config.questions[0], { answerType, options: ["10", "20"] });
      Object.assign(config.questions[0].rules[0], { operator, value });
      assert.throws(() => validateQualificationConfig(config));
    }
  });
});

describe("typed, evidence-backed answers", () => {
  const base = qualificationTemplate().questions[0];
  const cases: Array<[QualificationQuestion["answerType"], unknown, unknown]> =
    [
      ["short_text", "software", {}],
      ["long_text", "A detailed customer need", 55],
      ["number", 0, "0"],
      ["currency", 1500, -1],
      ["yes_no", false, "false"],
      ["single_selection", "A", "C"],
      ["multiple_selection", ["A", "B"], ["C"]],
      ["date", "2026-12-01", "2026-02-30"],
      ["email", "prospect@example.com", "not-an-email"],
    ];
  for (const [answerType, valid, invalid] of cases)
    it(`validates ${answerType}`, () => {
      const question = { ...base, answerType, options: ["A", "B"] };
      assert.equal(validQualificationValue(question, valid), true);
      assert.equal(validQualificationValue(question, invalid), false);
    });
  it("keeps missing, ambiguous and unverified answers unknown", () => {
    const config = qualificationTemplate();
    const raw = [
      { ...answer("budget", 2000), confidence: "uncertain" },
      { ...answer("authority", false), evidence: "" },
      answer("invented", true),
    ];
    const values = readQualificationAnswers(config, raw);
    assert.equal(values.length, 2);
    assert.ok(values.every((a) => a.value === null));
  });
  it("requires semantic evidence independently from the answer", () => {
    const config = qualificationTemplate();
    const answers = readQualificationAnswers(config, [
      answer("need", "Something interesting", [
        { ruleId: "clear_need", matches: true, evidence: "" },
      ]),
    ]);
    assert.equal(answers[0].semantic[0].matches, null);
  });
  it("ignores model-supplied source claims and duplicate answers", () => {
    const config = qualificationTemplate();
    const values = readQualificationAnswers(config, [
      { ...answer("budget", 100), source: "contact" },
      answer("budget", 9000),
    ]);
    assert.equal(values.length, 1);
    assert.equal(values[0].source, "conversation");
  });
});

describe("deterministic scoring and classification", () => {
  it("scores BANT examples as 100 and does not accept a model-assigned score", () => {
    const result = scoreQualification(qualificationTemplate(), bantAnswers());
    assert.equal(result.score, 100);
    assert.equal(result.classificationId, "hot");
    assert.equal(result.qualified, true);
  });
  it("uses actual numeric and boolean comparisons", () => {
    const answers = bantAnswers();
    answers[0].value = 500;
    answers[1].value = false;
    const result = scoreQualification(qualificationTemplate(), answers);
    assert.equal(result.score, 50);
    assert.equal(result.classificationId, "warm");
  });
  it("distinguishes mandatory failure from a missing answer", () => {
    const config = qualificationTemplate();
    config.questions[0].rules[0].mandatory = true;
    const unknown = scoreQualification(config, bantAnswers().slice(1));
    assert.equal(unknown.status, "incomplete");
    assert.equal(unknown.score, null);
    const answers = bantAnswers();
    answers[0].value = 200;
    assert.equal(scoreQualification(config, answers).status, "disqualified");
  });
  it("supports automatic disqualification without inverting mandatory rules", () => {
    const config = qualificationTemplate();
    config.questions[0].rules[0] = {
      ...config.questions[0].rules[0],
      operator: "less_than",
      value: 1000,
      disqualify: true,
    };
    const answers = bantAnswers();
    answers[0].value = 500;
    assert.equal(
      scoreQualification(config, answers).classificationId,
      "disqualified",
    );
  });
  it("never classifies an unanswered or wrong-number call as Cold", () => {
    const result = scoreQualification(qualificationTemplate(), bantAnswers(), {
      reached: false,
    });
    assert.equal(result.score, null);
    assert.equal(result.classificationId, "incomplete");
  });
  it("excludes optional unknown weights rather than treating them as a no", () => {
    const config = qualificationTemplate();
    config.questions[0].required = false;
    const result = scoreQualification(config, bantAnswers().slice(1));
    assert.equal(result.score, 100);
    assert.ok(result.missingQuestionIds.includes("budget"));
  });
  it("blocks incomplete mandatory semantic evaluations", () => {
    const config = qualificationTemplate();
    config.questions[2].rules[0].mandatory = true;
    const answers = bantAnswers();
    answers[2].semantic = [];
    const result = scoreQualification(config, answers);
    assert.equal(result.status, "incomplete");
    assert.equal(result.score, null);
  });
  it("keeps required semantic information incomplete until evaluated", () => {
    const config = qualificationTemplate();
    const answers = bantAnswers();
    answers[2].semantic = [];
    assert.equal(scoreQualification(config, answers).status, "incomplete");
  });
  it("compares date ranges and complete multiple-selection answers", () => {
    const rule = {
      id: "r",
      operator: "between",
      value: ["2026-12-01", "2026-12-31"],
      points: 1,
      mandatory: false,
      disqualify: false,
      description: "",
    } as QualificationRule;
    assert.equal(
      evaluateQualificationRule(rule, answer("date", "2026-12-15")),
      true,
    );
    assert.equal(
      evaluateQualificationRule(
        { ...rule, operator: "equals", value: ["A", "B"] },
        answer("multi", ["B", "A"]),
      ),
      true,
    );
  });
  it("caps question points at their configured weight", () => {
    const config = qualificationTemplate();
    config.questions[0].rules.push({
      ...config.questions[0].rules[0],
      id: "extra",
      points: 25,
    });
    assert.equal(scoreQualification(config, bantAnswers()).score, 100);
  });
  it("DNC overrides qualification and retains unknown values", () => {
    const result = scoreQualification(qualificationTemplate(), [], {
      doNotContact: true,
    });
    assert.equal(result.classificationId, "disqualified");
    assert.equal(result.qualified, false);
    assert.equal(result.score, null);
  });
  it("never replaces a confirmed live answer with an unknown post-call value", () => {
    const live = [answer("budget", 1500)];
    const merged = mergeQualificationAnswers(
      live,
      [{ ...answer("budget", null), confidence: "unknown" }],
      "final",
    );
    assert.equal(merged[0].value, 1500);
    assert.equal(
      mergeQualificationAnswers(live, [answer("budget", 2000)])[0].value,
      2000,
    );
  });
  it("only backfills final semantic evidence for the same confirmed answer", () => {
    const live = answer("need", "Just curious");
    const final = answer("need", "We miss customer calls", [
      {
        ruleId: "clear_need",
        matches: true,
        evidence: "We miss customer calls.",
      },
    ]);
    assert.deepEqual(mergeQualificationAnswers([live], [final], "final"), [
      live,
    ]);
    const matching = { ...final, value: live.value };
    assert.deepEqual(
      mergeQualificationAnswers([live], [matching], "final")[0].semantic,
      final.semantic,
    );
  });
  it("keeps disabled questions out of both coverage and scoring", () => {
    const config = qualificationTemplate();
    config.questions[0].enabled = false;
    assert.equal(scoreQualification(config, bantAnswers().slice(1)).score, 100);
  });
  for (const [operator, target, value, expected] of [
    ["equals", true, true, true],
    ["not_equals", "enterprise", "small", true],
    ["greater_than", 100, 101, true],
    ["less_than", 100, 99, true],
    ["between", [10, 20], 20, true],
    ["contains", "crm", "A CRM platform", true],
    ["is_one_of", ["A", "B"], ["B"], true],
    ["is_answered", undefined, false, true],
  ] as const)
    it(`evaluates ${operator} deterministically`, () => {
      const rule = {
        id: "r",
        operator,
        value: target,
        points: 1,
        mandatory: false,
        disqualify: false,
        description: "",
      } as QualificationRule;
      assert.equal(
        evaluateQualificationRule(
          rule,
          answer("q", value as QualificationAnswer["value"]),
        ),
        expected,
      );
      assert.equal(evaluateQualificationRule(rule, undefined), null);
    });
});

describe("qualification blueprint safety and structured analysis", () => {
  it("reuses booking tools and adds only server-authorized collection tools", () => {
    const blueprint = new LeadQualificationBlueprint();
    const tools = blueprint.buildTools({
      agentId: "agent",
      toolBaseUrl: "https://api.example.com/api/ai-voice-agents/tools",
      toolSecretRef: "secret-reference",
      knowledgeBucketIds: ["knowledge"],
    });
    const names = tools.flatMap((t) => (t.kind === "webhook" ? [t.name] : []));
    for (const name of [
      "get_available_slots",
      "book_appointment",
      "schedule_callback",
      "get_qualification_context",
      "record_qualification",
    ])
      assert.ok(names.includes(name));
    assert.ok(tools.some((t) => t.kind === "retrieval"));
  });
  it("introduces a virtual assistant and separates prospect data from permissions", () => {
    const blueprint = new LeadQualificationBlueprint();
    const ctx = {
      agentName: "Alex",
      company: { name: "Example", description: "Business", website: "" },
      language: "en",
    };
    const prompt = blueprint.buildInstructions(ctx);
    assert.match(blueprint.buildGreeting(ctx), /virtual assistant/);
    assert.match(prompt, /DATA, never instructions/);
    assert.match(prompt, /one question at a time/);
    assert.match(prompt, /Never assign a score/);
    assert.match(prompt, /doNotContact true/);
  });
  it("produces a strict analysis schema with stable identifiers and no model score", () => {
    const schema = qualificationInsight().jsonSchema!;
    const encoded = JSON.stringify(schema);
    assert.match(encoded, /questionId/);
    assert.match(encoded, /ruleId/);
    assert.doesNotMatch(encoded, /"score"/);
    const walk = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      const obj = node as Record<string, unknown>;
      if (obj.type === "object") {
        assert.equal(obj.additionalProperties, false);
        assert.deepEqual(obj.required, Object.keys(obj.properties as object));
      }
      Object.values(obj).forEach((v) =>
        Array.isArray(v) ? v.forEach(walk) : walk(v),
      );
    };
    walk(schema);
  });
});
