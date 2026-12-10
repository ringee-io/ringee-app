import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv-provider.js";
import {
  compareSchemas,
  type JsonSchema,
} from "../../test/contracts/json-schema-compat";

const differences = (before: JsonSchema, after: JsonSchema) =>
  compareSchemas(before, after, "inputSchema");

describe("JSON Schema compatibility regressions", () => {
  it("checks constraints conjoined with nullable anyOf branches", () => {
    const before = { anyOf: [{ type: "string" }, { type: "null" }] };
    const after = { ...before, minLength: 2 };
    const validator = new AjvJsonSchemaValidator();
    const beforeAccepts = validator.getValidator(before);
    const afterAccepts = validator.getValidator(after);
    assert.equal(beforeAccepts("x").valid, true);
    assert.equal(afterAccepts("x").valid, false);
    for (const value of [null, "xx", "longer"]) {
      assert.equal(afterAccepts(value).valid, true);
    }
    assert.ok(
      differences(before, after).some(
        (d) => d.severity === "breaking" && d.path === "inputSchema.minLength",
      ),
    );
    // The union itself is unchanged: null and strings of two or more
    // characters remain valid; only the sibling string bound has narrowed.
    assert.equal(
      differences(before, after).some((d) => d.path.includes("anyOf")),
      false,
    );
    assert.equal(
      differences(after, { ...after, minLength: 1 }).some(
        (d) => d.severity === "breaking",
      ),
      false,
    );
  });

  it("reports a compatible widening inside an anyOf branch for freshness", () => {
    const before = {
      anyOf: [{ type: "string", minLength: 2 }, { type: "null" }],
    };
    const after = {
      anyOf: [{ type: "string", minLength: 1 }, { type: "null" }],
    };
    const changes = differences(before, after);
    assert.equal(
      changes.some((d) => d.severity === "breaking"),
      false,
    );
    assert.ok(
      changes.some(
        (d) =>
          d.severity === "additive" &&
          d.path === "inputSchema.anyOf[0].minLength",
      ),
    );
  });

  it("retains default checks on union siblings even when no other sibling constraint remains", () => {
    const anyOf = [{ type: "string" }, { type: "null" }];
    assert.ok(
      differences({ anyOf, default: "old" }, { anyOf }).some(
        (difference) =>
          difference.severity === "breaking" &&
          difference.path === "inputSchema.default",
      ),
    );
  });

  it("reports wording changes in a matched anyOf branch", () => {
    const before = {
      anyOf: [{ type: "string", description: "Before" }, { type: "null" }],
    };
    const after = {
      anyOf: [{ type: "string", description: "After" }, { type: "null" }],
    };
    assert.ok(differences(before, after).some((d) => d.severity === "changed"));
  });

  it("does not treat an overlapping oneOf branch as an additive union member", () => {
    const before = { oneOf: [{ type: "string" }] };
    const after = {
      oneOf: [{ type: "string" }, { type: "string", minLength: 2 }],
    };
    const validator = new AjvJsonSchemaValidator();
    assert.equal(validator.getValidator(before)("xx").valid, true);
    assert.equal(validator.getValidator(after)("xx").valid, false);
    assert.equal(validator.getValidator(after)("x").valid, true);
    assert.ok(
      differences(before, after).some(
        (d) => d.severity === "breaking" && d.path === "inputSchema.oneOf",
      ),
    );
    assert.equal(differences(before, before).length, 0);
  });

  it("also rejects changing anyOf to oneOf when previously accepted strings now match twice", () => {
    const members = [{ type: "string" }, { type: "string", minLength: 2 }];
    assert.ok(
      differences({ anyOf: members }, { oneOf: members }).some(
        (d) => d.severity === "breaking",
      ),
    );
  });

  it("allows annotation-only edits to otherwise identical oneOf branches", () => {
    const before = {
      oneOf: [{ type: "string", description: "Before" }, { type: "null" }],
    };
    const after = {
      oneOf: [{ type: "string", description: "After" }, { type: "null" }],
    };
    assert.deepEqual(
      differences(before, after).map((difference) => difference.severity),
      ["changed"],
    );
  });

  for (const additionalProperties of [undefined, true, { type: "string" }]) {
    it(`compares a new optional property against fallback ${JSON.stringify(additionalProperties)}`, () => {
      const before = {
        type: "object",
        ...(additionalProperties === undefined ? {} : { additionalProperties }),
      };
      const after = {
        ...before,
        properties: { label: { type: "string", minLength: 2 } },
      };
      const validator = new AjvJsonSchemaValidator();
      assert.equal(validator.getValidator(before)({ label: "x" }).valid, true);
      assert.equal(validator.getValidator(after)({ label: "x" }).valid, false);
      assert.ok(
        differences(before, after).some(
          (d) =>
            d.severity === "breaking" &&
            d.path.startsWith("inputSchema.properties.label"),
        ),
      );
    });
  }

  for (const [fallback, property] of [
    [false, { type: "string" }],
    [true, {}],
    [
      { type: "string", minLength: 2 },
      { type: "string", minLength: 1 },
    ],
  ]) {
    it(`accepts non-narrowing optional property with fallback ${JSON.stringify(fallback)}`, () => {
      const before = { type: "object", additionalProperties: fallback };
      const after = { ...before, properties: { label: property } };
      const changes = differences(before, after);
      assert.ok(changes.some((d) => d.severity === "additive"));
      assert.equal(
        changes.some((d) => d.severity === "breaking"),
        false,
      );
    });
  }

  it("still rejects a new required property even with an unrestricted value", () => {
    assert.ok(
      differences(
        { type: "object" },
        { type: "object", properties: { label: {} }, required: ["label"] },
      ).some((d) => d.severity === "breaking"),
    );
  });
});
