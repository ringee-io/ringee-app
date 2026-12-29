import { describe, expect, it } from "vitest";
import { computeTokenCost, isModelPriced } from "./pricing";

const HAIKU = "claude-haiku-5-5";

describe("Claude Haiku 5.5 is priced by prompt length", () => {
  it("charges the short-prompt rates up to 100,000 tokens", () => {
    // 20,000 × 0.10 + 1,500 × 0.50 + 60,000 × 0.01 + 20,000 × 0.125
    const { costUsd } = computeTokenCost(HAIKU, {
      inputTokens: 20_000,
      outputTokens: 1_500,
      cachedInputTokens: 60_000,
      cacheWriteTokens: 20_000,
    });
    expect(costUsd).toBeCloseTo(0.00585, 12);
  });

  it("charges the whole request at the long-prompt rates past it", () => {
    // One more cache read puts the same prompt over the limit:
    // 20,000 × 0.50 + 1,500 × 2.50 + 60,001 × 0.05 + 20,000 × 0.625
    const { costUsd } = computeTokenCost(HAIKU, {
      inputTokens: 20_000,
      outputTokens: 1_500,
      cachedInputTokens: 60_001,
      cacheWriteTokens: 20_000,
    });
    expect(costUsd).toBeCloseTo(0.02925005, 12);
  });

  it("counts cache reads and writes towards the limit, never the output", () => {
    const at = (usage: Parameters<typeof computeTokenCost>[1]) =>
      computeTokenCost(HAIKU, usage).costUsd;

    expect(at({ cachedInputTokens: 100_000 })).toBeCloseTo(0.001, 12);
    expect(at({ cachedInputTokens: 100_001 })).toBeCloseTo(0.00500005, 12);
    expect(at({ cacheWriteTokens: 100_001 })).toBeCloseTo(0.062500625, 12);
    expect(at({ inputTokens: 1, outputTokens: 200_000 })).toBeCloseTo(
      0.1000001,
      12,
    );
  });

  it("resolves a dated id to the same row", () => {
    expect(isModelPriced("claude-haiku-5-5-20261101")).toBe(true);
    expect(computeTokenCost(HAIKU, { inputTokens: 1_000_000 })).toEqual(
      computeTokenCost("claude-haiku-5-5-20261101", {
        inputTokens: 1_000_000,
      }),
    );
  });
});

describe("the other models keep one price at any length", () => {
  it.each([
    ["claude-haiku-4-5", 1],
    ["claude-opus-4-8", 5],
    ["claude-sonnet-5", 3],
    ["gpt-5.4-mini", 0.75],
  ])("%s", (model, perMTok) => {
    expect(
      computeTokenCost(model, { inputTokens: 90_000 }).costUsd,
    ).toBeCloseTo((90_000 * perMTok) / 1e6, 12);
    expect(
      computeTokenCost(model, { inputTokens: 900_000 }).costUsd,
    ).toBeCloseTo((900_000 * perMTok) / 1e6, 12);
  });

  it("an unknown model has no price", () => {
    expect(isModelPriced("claude-haiku-9")).toBe(false);
  });
});
