import "reflect-metadata";
import { describe, it, expect } from "vitest";
import { validate } from "class-validator";
import { CreateCampaignDto } from "./campaign.dto";

describe("campaign local-timezone input", () => {
  it.each([undefined, false, true])(
    "accepts optional boolean %s",
    async (respectLeadTimezone) => {
      expect(
        await validate(
          Object.assign(new CreateCampaignDto(), {
            name: "Campaign",
            respectLeadTimezone,
          }),
        ),
      ).toEqual([]);
    },
  );
  it.each(["true", "false", 1, 0, {}, []])(
    "rejects non-boolean %s",
    async (respectLeadTimezone) => {
      const errors = await validate(
        Object.assign(new CreateCampaignDto(), {
          name: "Campaign",
          respectLeadTimezone,
        }),
      );
      expect(
        errors.some((error) => error.property === "respectLeadTimezone"),
      ).toBe(true);
    },
  );
});
