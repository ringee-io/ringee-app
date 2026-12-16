import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CreateLeadQualificationAgentSchema,
  UpdateLeadQualificationAgentSchema,
  ListLeadQualificationsSchema,
  StartAiVoiceAgentCallSchema,
  CancelAiVoiceAgentCallSchema,
} from "./voice-agents.js";

test("qualification creation accepts all editable templates and a custom configuration", () => {
  for (const templateId of [
    "bant",
    "basic",
    "b2b",
    "real_estate",
    "agency",
    "saas",
    "custom",
  ]) {
    assert.equal(
      CreateLeadQualificationAgentSchema.parse({ name: "Sales", templateId })
        .templateId,
      templateId,
    );
  }
  assert.deepEqual(
    CreateLeadQualificationAgentSchema.parse({
      name: " Custom ",
      qualificationConfig: { questions: [] },
    }),
    { name: "Custom", qualificationConfig: { questions: [] } },
  );
  assert.throws(() => CreateLeadQualificationAgentSchema.parse({ name: "" }));
  assert.throws(() =>
    CreateLeadQualificationAgentSchema.parse({
      name: "Sales",
      templateId: "unsupported",
    }),
  );
});

test("qualification updates require a scoped agent ID and an object configuration", () => {
  const agentId = "11111111-1111-4111-8111-111111111111";
  assert.deepEqual(
    UpdateLeadQualificationAgentSchema.parse({
      agentId,
      qualificationConfig: { schemaVersion: 1 },
    }),
    { agentId, qualificationConfig: { schemaVersion: 1 } },
  );
  assert.throws(() =>
    UpdateLeadQualificationAgentSchema.parse({
      agentId: "foreign",
      qualificationConfig: {},
    }),
  );
  assert.throws(() =>
    UpdateLeadQualificationAgentSchema.parse({
      agentId,
      qualificationConfig: "prompt text",
    }),
  );
});

test("qualification filters bound scores, statuses and page size", () => {
  assert.equal(
    ListLeadQualificationsSchema.parse({
      minScore: 0,
      maxScore: 100,
      status: "incomplete",
    }).minScore,
    0,
  );
  for (const invalid of [
    { minScore: -1 },
    { maxScore: 101 },
    { limit: 101 },
    { page: 0 },
    { status: "no_answer" },
  ]) {
    assert.throws(() => ListLeadQualificationsSchema.parse(invalid));
  }
});

test("qualification calls preserve the shared call variables and metadata contract", () => {
  const parsed = StartAiVoiceAgentCallSchema.parse({
    agentId: "11111111-1111-4111-8111-111111111111",
    to: "+14155550100",
    variables: { first_name: "Alex" },
    metadata: { qualification_source: "example" },
  });
  assert.deepEqual(parsed.variables, { first_name: "Alex" });
  assert.deepEqual(parsed.metadata, { qualification_source: "example" });
});

test("client call keys are optional, bounded and accepted without dropping them", () => {
  const input = {
    agentId: "11111111-1111-4111-8111-111111111111",
    to: "+14155550100",
  };
  assert.deepEqual(StartAiVoiceAgentCallSchema.parse(input), input);
  assert.equal(
    StartAiVoiceAgentCallSchema.parse({
      ...input,
      idempotencyKey: "crm:lead-42/retry_1",
    }).idempotencyKey,
    "crm:lead-42/retry_1",
  );
  for (const idempotencyKey of [
    "",
    "with spaces",
    "bad\nkey",
    "x".repeat(256),
  ]) {
    assert.equal(
      StartAiVoiceAgentCallSchema.safeParse({ ...input, idempotencyKey })
        .success,
      false,
    );
  }
});

test("queued call cancellation requires a real id and explicit confirmation", () => {
  const input = {
    callId: "11111111-1111-4111-8111-111111111111",
    confirm: true,
  };
  assert.deepEqual(CancelAiVoiceAgentCallSchema.parse(input), input);
  for (const invalid of [
    { callId: input.callId },
    { ...input, confirm: false },
    { ...input, callId: "invented" },
  ]) {
    assert.equal(
      CancelAiVoiceAgentCallSchema.safeParse(invalid).success,
      false,
    );
  }
});
