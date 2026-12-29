/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NotFoundException } from "@nestjs/common";
import { fromClerkUser, type ExecutionContext } from "@ringee/platform";
import { mayUse, needsApproval, personalClientScope } from "@ringee/services";
import { mcpToolEntries } from "../../test/contracts/mcp-harness";
import { MCP_TOOLS } from "../generated/agent-contracts/operations";
import { McpFunc } from "../mcp/mcp.func";
import { McpToolsRepository } from "../mcp/mcp.tools.repository";
import {
  ASSISTANT_EXCLUDED_TOOLS,
  McpAssistantTools,
} from "./mcp-assistant-tools";

const ORG = "11111111-1111-4111-8111-111111111111";
const BEN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CONTACT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const admin = fromClerkUser({
  id: "ana",
  activeOrgId: ORG,
  activeOrgRole: "org:admin",
});
const member = fromClerkUser({
  id: BEN,
  activeOrgId: ORG,
  activeOrgRole: "org:member",
});
const personal = fromClerkUser({ id: BEN, activeOrgId: null });

/** Every function of the MCP server, recorded instead of run. */
function recorded(answer: () => unknown = () => ({ ok: true })) {
  const runs: Array<{ tool: string; args: unknown[] }> = [];
  const func = Object.create(McpFunc.prototype) as McpFunc;
  for (const entry of mcpToolEntries())
    Object.defineProperty(func, entry.func, {
      value: async (...args: unknown[]) => {
        runs.push({ tool: entry.data.toolName, args });
        return [{ type: "text", text: JSON.stringify(answer()) }];
      },
    });
  return { runs, tools: new McpAssistantTools(new McpToolsRepository(func)) };
}

const names = (list: ReadonlyArray<{ name: string }>) =>
  list.map(({ name }) => name).sort();

describe("The assistant's tools are the MCP server's (MCP-012)", () => {
  it("offers the whole catalog except what belongs elsewhere, in one order", () => {
    const { tools } = recorded();
    assert.deepEqual(Object.keys(ASSISTANT_EXCLUDED_TOOLS).sort(), [
      "import_leads_as_contacts",
      "list_workspaces",
      "reveal_lead",
      "search_leads",
      "switch_workspace",
    ]);
    assert.deepEqual(
      tools.list().map(({ name }) => name),
      MCP_TOOLS.map(({ tool }) => tool.name).filter(
        (name) => !(name in ASSISTANT_EXCLUDED_TOOLS),
      ),
    );
    // The same bytes every time: they are part of what Claude caches.
    assert.equal(
      JSON.stringify(tools.list()),
      JSON.stringify(recorded().tools.list()),
    );
  });

  it("neither checks nor runs an excluded one", async () => {
    const { tools, runs } = recorded();
    for (const name of Object.keys(ASSISTANT_EXCLUDED_TOOLS)) {
      assert.equal(tools.validate(name, {}).ok, false);
      assert.equal((await tools.run(admin, name, {})).ok, false);
    }
    assert.equal(runs.length, 0);
  });

  it("never runs an input the tool's own schema refuses", async () => {
    const { tools, runs } = recorded();
    const invalid: Array<[string, unknown]> = [
      ["create_callback", { contactId: "Maria", scheduledAt: "tomorrow" }],
      ["create_callback", { contactId: CONTACT }],
      ["log_call_outcome", { callId: CONTACT, outcome: "great" }],
      ["get_contact", null],
    ];
    for (const [name, input] of invalid) {
      const { ok, result } = await tools.run(admin, name, input);
      assert.equal(ok, false, name);
      assert.match(String(result.error), /^Invalid input/);
    }
    assert.equal(runs.length, 0);
  });

  it("passes on what the schema knows and nothing else", async () => {
    const { tools, runs } = recorded();
    await tools.run(member, "search_contacts", {
      query: "Priya",
      userId: "ana",
      organizationId: "another",
      memberScopeUserId: "ana",
    });
    assert.deepEqual(runs[0]!.args[1], { query: "Priya" });
  });

  it("reads an input it already read the same way", async () => {
    // What is approved is checked when it is asked for and again when it runs.
    const inputs: Array<[string, Record<string, unknown>]> = [
      ["upsert_contact", { phoneNumber: "+13055550164", email: " " }],
      ["upsert_contact", { phoneNumber: "+13055550164", email: "p@x.com" }],
      [
        "create_callback",
        { contactId: CONTACT, scheduledAt: "2030-01-01T10:00:00-05:00" },
      ],
      ["add_to_dnc", { phoneNumbers: ["+13055550164", "+13055550165"] }],
    ];
    const { tools } = recorded();
    for (const [name, input] of inputs) {
      const once = tools.validate(name, input);
      assert.ok(once.ok, name);
      assert.deepEqual(tools.validate(name, once.input), once);
    }
  });

  it("runs as the person, with their role", async () => {
    const { tools, runs } = recorded();
    await tools.run(member, "list_calls", {});
    const [ctx, , execution] = runs[0]!.args as [
      unknown,
      unknown,
      ExecutionContext,
    ];
    assert.deepEqual(ctx, { userId: BEN, organizationId: ORG });
    assert.equal(execution, member);
    assert.equal(execution.memberScopeUserId, BEN);
    assert.equal(execution.authority, "member");
  });

  it("says no with the tool's own words, and throws what is not a refusal", async () => {
    const refused = await recorded(() => ({
      ok: false,
      error: "scheduledAt must be in the future.",
    })).tools.run(admin, "create_callback", {
      contactId: CONTACT,
      scheduledAt: "2020-01-01T10:00:00-05:00",
    });
    assert.deepEqual(refused, {
      ok: false,
      result: { ok: false, error: "scheduledAt must be in the future." },
    });

    const missing = await recorded(() => {
      throw new NotFoundException("Contact not found");
    }).tools.run(admin, "get_contact", { contactId: CONTACT });
    assert.equal(missing.ok, false);
    assert.equal(missing.result.error, "Contact not found");

    await assert.rejects(
      recorded(() => {
        throw new Error("The database is away");
      }).tools.run(admin, "get_contact", { contactId: CONTACT }),
      /database is away/,
    );
  });

  it("shows the model a plain object schema for each one", () => {
    for (const tool of recorded().tools.list()) {
      const schema = JSON.stringify(tool.inputSchema);
      assert.equal(tool.inputSchema.type, "object", tool.name);
      assert.doesNotMatch(schema, /\$schema|9007199254740991/, tool.name);
    }
  });
});

describe("Who is offered what, over the real catalog", () => {
  const { tools } = recorded();
  const offered = (execution: ExecutionContext) =>
    tools
      .list()
      .filter((tool) => mayUse(tool, execution, { voiceAgents: true }));

  it("a member gets none of what only an administrator does", () => {
    const onlyAdmins = offered(admin).filter(
      (tool) => !offered(member).includes(tool),
    );
    assert.deepEqual(names(onlyAdmins), [
      "add_campaign_leads",
      "create_lead_qualification_agent",
      "delete_campaign_lead",
      "get_ai_pipeline_results",
      "list_ai_pipelines",
      "update_campaign_status",
      "update_lead_qualification_agent",
    ]);
    assert.equal(offered(admin).length, tools.list().length);
  });

  it("a personal workspace has no campaigns, and its owner runs the rest", () => {
    const missing = tools
      .list()
      .filter((tool) => !offered(personal).includes(tool));
    assert.ok(missing.length > 0);
    for (const tool of missing) assert.match(tool.name, /campaign/);
  });

  it("without AI voice agents, none of their tools are there", () => {
    const left = tools
      .list()
      .filter((tool) => mayUse(tool, admin, { voiceAgents: false }));
    assert.ok(left.length < tools.list().length);
    assert.deepEqual(
      left.filter((tool) => /voice_agent|qualification/.test(tool.name)),
      [],
    );
  });

  it("waits for the person's OK on everything that calls, spends or deletes", () => {
    assert.deepEqual(
      names(tools.list().filter((tool) => needsApproval(tool, {}))),
      [
        "cancel_ai_voice_agent_call",
        "cancel_meeting",
        "create_call_session",
        "delete_call_session",
        "delete_campaign_lead",
        "delete_contact",
        "remove_from_dnc",
        "start_ai_voice_agent_call",
        "update_call_session",
      ],
    );
    const campaign = tools
      .list()
      .find((tool) => tool.name === "update_campaign_status")!;
    assert.equal(needsApproval(campaign, { status: "active" }), true);
    assert.equal(needsApproval(campaign, { status: "paused" }), false);
  });
});

/** The real functions over services that only say what they were asked. */
function over(services: Record<string, unknown>) {
  const func = Object.assign(
    Object.create(McpFunc.prototype) as McpFunc,
    services,
  );
  return new McpAssistantTools(new McpToolsRepository(func));
}

describe("What a member reads through the real functions (WRK-003)", () => {
  it("lists their own calls", async () => {
    const asked: unknown[][] = [];
    const tools = over({
      callService: {
        listByOwnerPaginated: async (...args: unknown[]) => {
          asked.push(args);
          return { data: [], total: 0, page: 1, totalPages: 0 };
        },
      },
    });
    for (const name of ["list_calls", "search_calls"])
      assert.equal((await tools.run(member, name, {})).ok, true, name);
    for (const [ctx] of asked)
      assert.equal((ctx as ExecutionContext).memberScopeUserId, BEN);
    assert.equal(asked.length, 2);
  });

  it("lists their own callbacks", async () => {
    let filters: { userId?: string; viewerMemberId?: string } = {};
    const tools = over({
      callbackService: {
        listForOwner: async (_owner: unknown, options: typeof filters) => {
          filters = options;
          return {
            data: [],
            meta: { total: 0, page: 1, totalPages: 0, limit: 10 },
          };
        },
      },
    });
    await tools.run(member, "list_callbacks", {});
    assert.deepEqual([filters.userId, filters.viewerMemberId], [BEN, BEN]);
    await tools.run(admin, "list_callbacks", {});
    assert.equal(filters.userId, undefined);
  });
});

describe("An AI call the assistant starts", () => {
  it("is kept under the key it is looked for by when its answer is lost", async () => {
    let kept: { scope?: string; idempotencyKey?: string } = {};
    const tools = over({
      voiceAgentCallService: {
        startCallForClient: async (...args: unknown[]) => {
          kept = args[3] as typeof kept;
          return { id: CONTACT, status: "initiating", replayed: false };
        },
      },
    });
    for (const execution of [member, personal]) {
      const { ok } = await tools.run(execution, "start_ai_voice_agent_call", {
        agentId: CONTACT,
        to: "+13055550164",
        idempotencyKey: "assistant:action-1",
      });
      assert.equal(ok, true);
      assert.equal(kept.scope, personalClientScope(execution));
      assert.equal(kept.idempotencyKey, "assistant:action-1");
    }
    assert.notEqual(personalClientScope(member), personalClientScope(personal));
  });
});
