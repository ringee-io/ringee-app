import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHATGPT_APP_CARD_TOOLS,
  CHATGPT_APP_MODEL_GATED_TOOLS,
  getMcpTool,
} from "./index.js";

/**
 * The ChatGPT card list names published MCP tools only, and a card's buttons
 * never call a tool that spends credits or deletes without the model's
 * confirmation flow (MCP-002, MCP-003).
 */
test("names published MCP tools, once each", () => {
  assert.equal(
    new Set(CHATGPT_APP_CARD_TOOLS).size,
    CHATGPT_APP_CARD_TOOLS.length,
  );
  for (const name of CHATGPT_APP_CARD_TOOLS) {
    assert.ok(getMcpTool(name), `${name} is not a published MCP tool`);
  }
});

test("keeps credit-spending and destructive tools out of a card's reach", () => {
  for (const name of CHATGPT_APP_MODEL_GATED_TOOLS) {
    assert.ok(
      CHATGPT_APP_CARD_TOOLS.includes(name),
      `${name} is not a card tool`,
    );
  }
  for (const name of CHATGPT_APP_CARD_TOOLS) {
    const entry = getMcpTool(name)!;
    const { policy } = entry.operation;
    const risky =
      entry.tool.annotations?.destructiveHint === true &&
      policy.confirmation === "double";
    const spends =
      policy.billing === "ringee_credits" ||
      policy.billing === "provider_credits";
    if (risky || spends) {
      assert.ok(
        CHATGPT_APP_MODEL_GATED_TOOLS.includes(name),
        `${name} must stay model-gated`,
      );
    }
  }
});
