import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { WORKFLOW_NAMES } from "./contracts";

vi.mock("@ringee/configuration", () => ({
  apiConfiguration: { TEMPORAL_TASK_QUEUE: "spec" },
}));

import { OrchestratorService } from "./orchestrator.service";

type Options = Record<string, unknown> & { workflowId: string };

/** Every call made to Temporal, in order. */
function build() {
  const calls: Array<{ how: string; type: string; options: Options }> = [];
  const record = (how: string) => async (type: string, options: Options) => {
    calls.push({ how, type, options });
    return { workflowId: options.workflowId };
  };
  const service = new OrchestratorService({
    getClient: async () => ({
      workflow: {
        start: record("start"),
        signalWithStart: record("signalWithStart"),
      },
    }),
  } as never);
  return { service, calls };
}

describe("OrchestratorService: the review of a demo request (LIFE-004)", () => {
  it("has one run per request: left waiting, then brought forward", async () => {
    const { service, calls } = build();

    await service.revisitDemoRequest("request-1", 3_600_000);
    await service.reviewDemoRequest("request-1");

    const [later, now] = calls;
    expect(later).toMatchObject({
      how: "start",
      type: WORKFLOW_NAMES.reviewDemoRequest,
      options: {
        workflowId: "demo-request-review:request-1",
        args: [{ demoRequestId: "request-1" }],
        startDelay: 3_600_000,
      },
    });
    // A plain start would attach to the waiting run and leave it waiting; only
    // a signal makes Temporal drop the rest of the delay.
    expect(now.how).toBe("signalWithStart");
    expect(now.type).toBe(later.type);
    expect(now.options.workflowId).toBe(later.options.workflowId);
    expect(now.options.args).toEqual(later.options.args);
    expect(now.options.workflowIdConflictPolicy).toBe("USE_EXISTING");
    expect(now.options).not.toHaveProperty("startDelay");
  });

  it("starts every other workflow as before", async () => {
    const { service, calls } = build();

    await service.triggerCrmDrain("call-1");

    expect(calls).toHaveLength(1);
    expect(calls[0].how).toBe("start");
    expect(calls[0].options.startDelay).toBeUndefined();
  });
});
