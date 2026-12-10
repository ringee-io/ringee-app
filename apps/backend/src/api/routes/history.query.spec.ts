/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { optionalAgentFilter, optionalInstant } from "./history.query";

describe("optionalInstant", () => {
  it("reads an instant on a real day, whatever its offset", () => {
    assert.equal(
      optionalInstant("2026-12-03T05:00:00.000Z", "dateFrom")?.toISOString(),
      "2026-12-03T05:00:00.000Z",
    );
    assert.equal(
      optionalInstant("2026-02-28T23:00:00-05:00", "dateTo")?.toISOString(),
      "2026-03-01T04:00:00.000Z",
    );
    assert.equal(
      optionalInstant("2024-02-29", "dateFrom")?.toISOString(),
      "2024-02-29T00:00:00.000Z",
    );
    assert.equal(optionalInstant(undefined, "dateFrom"), undefined);
    assert.equal(optionalInstant("", "dateFrom"), undefined);
  });

  it("refuses a day the calendar does not have instead of rolling it over", () => {
    for (const raw of [
      "2026-02-30",
      "2026-02-29T10:00:00Z",
      "2026-04-31T05:00:00.000Z",
      "2026-13-01T00:00:00Z",
      "not-a-date",
    ])
      assert.throws(
        () => optionalInstant(raw, "dayStart"),
        (error: unknown) =>
          error instanceof BadRequestException &&
          error.message === "dayStart must be a valid date",
        raw,
      );
  });
});

describe("optionalAgentFilter", () => {
  it("reads one agent, every agent or only people", () => {
    const agentId = "6f1c1f0e-8f7e-4c55-9d1e-2b9d1c0a4e11";
    assert.deepEqual(optionalAgentFilter(agentId), { kind: "agent", agentId });
    assert.deepEqual(optionalAgentFilter("any"), { kind: "any" });
    assert.deepEqual(optionalAgentFilter("none"), { kind: "none" });
    assert.equal(optionalAgentFilter(undefined), undefined);
    assert.equal(optionalAgentFilter(""), undefined);
  });

  it("refuses anything else as a 400", () => {
    for (const raw of ["all", "agent-1", "ANY", "1 OR 1=1"])
      assert.throws(
        () => optionalAgentFilter(raw),
        (error: unknown) =>
          error instanceof BadRequestException &&
          error.message === "agentId must be a UUID, any or none",
        raw,
      );
  });
});
