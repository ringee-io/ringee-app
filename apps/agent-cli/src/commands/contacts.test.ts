import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { RingeeMcpClient } from "@ringee-io/agent";
import { buildProgram } from "../program.js";

const contactId = "33333333-3333-4333-8333-333333333333";
const phoneNumber = "+14155550100";

async function cli(
  test: TestContext,
  args: string[],
  data: unknown,
  isError = false,
  group = "contacts",
) {
  const calls: Array<{ tool: string; input: Record<string, unknown> }> = [];
  let stdout = "";
  let stderr = "";
  test.mock.method(
    RingeeMcpClient.prototype,
    "callTool",
    async (tool: string, input: Record<string, unknown>) => {
      calls.push({ tool, input });
      return { data, isError, rawText: JSON.stringify(data) };
    },
  );
  test.mock.method(process.stdout, "write", (chunk: string) => {
    stdout += chunk;
    return true;
  });
  test.mock.method(process.stderr, "write", (chunk: string) => {
    stderr += chunk;
    return true;
  });
  const previousUrl = process.env.RINGEE_MCP_URL;
  const previousExit = process.exitCode;
  process.env.RINGEE_MCP_URL = "http://127.0.0.1/mcp";
  process.argv.push("--json");
  try {
    await buildProgram().parseAsync(["--json", group, ...args], {
      from: "user",
    });
    return { stdout, stderr, calls, exitCode: process.exitCode };
  } finally {
    process.argv.pop();
    process.exitCode = previousExit;
    if (previousUrl === undefined) delete process.env.RINGEE_MCP_URL;
    else process.env.RINGEE_MCP_URL = previousUrl;
  }
}

it("reschedules a callback by id using the requested offset", async (test) => {
  const scheduledAt = "2099-01-01T13:00:00-04:00";
  const result = {
    ok: true,
    callbackId: contactId,
    scheduledAt,
    status: "scheduled",
  };
  const { stdout, calls } = await cli(
    test,
    ["reschedule", contactId, scheduledAt],
    result,
    false,
    "callbacks",
  );
  assert.deepEqual(JSON.parse(stdout), result);
  assert.deepEqual(calls, [
    {
      tool: "reschedule_callback",
      input: { callbackId: contactId, scheduledAt },
    },
  ]);
});

it("requires an explicit flag to cancel a meeting", async (test) => {
  const { stderr, calls, exitCode } = await cli(
    test,
    ["cancel", contactId],
    null,
    false,
    "meetings",
  );
  assert.match(stderr, /requires --yes/);
  assert.equal(exitCode, 1);
  assert.deepEqual(calls, []);
});

it("upserts by phone with optional fields and prints the MCP result as JSON", async (test) => {
  const result = {
    ok: true,
    created: false,
    contact: { id: contactId, phoneNumber },
  };
  const { stdout, calls } = await cli(
    test,
    [
      "upsert",
      "--phone",
      phoneNumber,
      "--company",
      "Acme",
      "--note",
      "New contact only",
      "--tags",
      "",
    ],
    result,
  );
  assert.deepEqual(JSON.parse(stdout), result);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {
      tool: "upsert_contact",
      input: {
        phoneNumber,
        organization: "Acme",
        note: "New contact only",
        tagIds: [],
      },
    },
  ]);
});

it("sends note text to the scoped MCP tool and prints the stored note", async (test) => {
  const content = "Follow up Friday\nAsk for Ada";
  const result = {
    ok: true,
    note: {
      id: "note-id",
      contactId,
      content,
      createdAt: "2026-12-10T12:00:00Z",
    },
  };
  const { stdout, calls } = await cli(
    test,
    ["note", contactId, "--content", content],
    result,
  );
  assert.deepEqual(JSON.parse(stdout), result);
  assert.deepEqual(calls, [
    { tool: "add_contact_note", input: { contactId, content } },
  ]);
});

it("exits with code 1 when MCP refuses the note", async (test) => {
  const { stdout, stderr, exitCode } = await cli(
    test,
    ["note", contactId, "--content", "Follow up"],
    { ok: false, error: "Contact not found" },
    true,
  );
  assert.equal(stdout, "");
  assert.match(stderr, /Contact not found/);
  assert.equal(exitCode, 1);
});
