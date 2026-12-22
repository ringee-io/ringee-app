// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/voice-agents.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import {
  SearchAiVoiceAgentsShape,
  GetAiVoiceAgentShape,
  ListAiVoiceAgentCallsShape,
} from "../schemas/index";
import {
  CancelAiVoiceAgentCallShape,
  CreateLeadQualificationAgentShape,
  GetAiVoiceAgentCallShape,
  ListAiVoiceAgentsShape,
  ListLeadQualificationsShape,
  StartAiVoiceAgentCallShape,
  UpdateLeadQualificationAgentShape,
} from "../schemas/index";
import { defineOperation } from "./types";

/** AI voice agents and lead qualification. */

export const createQualificationAgent = defineOperation({
  id: "voiceAgents.createQualification",
  matrixId: "VA-8",
  resource: "Lead qualification",
  name: "Create qualification agent",
  title: "Create a qualification agent",
  summary: "Create an editable Lead Qualification voice agent from a template.",
  service: "VoiceAgentService.create",
  serviceNote: "VoiceAgentService.create (admin re-checked in service)",
  policy: {
    workspace: "any",
    authority: "admin",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "POST", path: "/v1/ai-voice-agents" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "create_lead_qualification_agent",
        title: "Create a lead qualification agent",
        description:
          "Create a Lead Qualification voice agent using an editable " +
          "template. Organization administrators only. Does not place a call " +
          "or activate automation.",
        input: CreateLeadQualificationAgentShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["voice-agents create-qualification"],
      example:
        "ringee voice-agents create-qualification --name Sales --template bant",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: false,
    action:
      "Existing MCP templateId and Public qualificationTemplateId map to the same service input.",
  },
});

export const updateQualificationAgent = defineOperation({
  id: "voiceAgents.updateQualification",
  matrixId: "VA-9",
  resource: "Lead qualification",
  name: "Replace qualification config",
  title: "Update qualification settings",
  summary: "Replace validated qualification questions, scoring and actions.",
  service: "VoiceAgentService.update",
  policy: {
    workspace: "any",
    authority: "admin",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [
        { method: "PATCH", path: "/v1/ai-voice-agents/:agentId/qualification" },
      ],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "update_lead_qualification_agent",
        title: "Update a lead qualification agent",
        description:
          "Replace a qualification agent's validated questions, scoring and " +
          "actions. Organization administrators only. Existing calls retain " +
          "their version.",
        input: UpdateLeadQualificationAgentShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["voice-agents update-qualification"],
      example:
        "ringee voice-agents update-qualification <agentId> --config config.json",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const listQualifications = defineOperation({
  id: "voiceAgents.qualifications",
  matrixId: "VA-11",
  resource: "Lead qualification",
  name: "Results",
  title: "Lead qualifications",
  summary: "Filter qualification results by score, status and classification.",
  service: "LeadQualificationService.list",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [
        { method: "GET", path: "/v1/ai-voice-agents/qualification/results" },
      ],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_lead_qualifications",
        title: "List lead qualifications",
        description:
          "List structured qualification results and contacts with score, " +
          "status or classification filters. Unanswered calls have no Cold " +
          "classification.",
        input: ListLeadQualificationsShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["voice-agents qualifications"],
      example: "ringee voice-agents qualifications --min-score 80",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: false,
    sensitive: false,
    action: "None (member narrowing by principal)",
  },
});

export const listVoiceAgents = defineOperation({
  id: "voiceAgents.list",
  matrixId: "VA-1",
  resource: "AI voice agents",
  name: "List agents",
  title: "AI voice agents",
  summary:
    "The workspace's AI voice agents, and the variables each type accepts.",
  service: "VoiceAgentService.list",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/ai-voice-agents" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      additionalTools: [
        {
          name: "search_ai_voice_agents",
          action: "voiceAgents.search",
          cliExample: "ringee voice-agents list --type lead_qualification",
          title: "Search AI voice agents",
          description:
            "List AI voice agents one page at a time, optionally of a single " +
            "type. Use it instead of list_ai_voice_agents when the workspace " +
            "has many agents or only one type matters. Read-only.",
          input: SearchAiVoiceAgentsShape,
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        },
      ],
      tool: {
        name: "list_ai_voice_agents",
        title: "List AI voice agents",
        description:
          "List the workspace's AI voice agents — the pre-built agents that " +
          "call a person and hold a conversation. Returns each agent's id, " +
          "name, type, status, how many calls it has placed and the number " +
          "it calls from, plus the variables its type accepts and the " +
          "numbers this workspace can call from. Resolve an agentId here " +
          "before calling start_ai_voice_agent_call.",
        input: ListAiVoiceAgentsShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["voice-agents list"],
      example: "ringee voice-agents list --type lead_qualification",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action:
      "Published list_ai_voice_agents keeps its original parameters and response.",
  },
});

export const startVoiceAgentCall = defineOperation({
  id: "voiceAgents.call",
  matrixId: "VA-4",
  resource: "AI voice agents",
  name: "Start a call (paid)",
  title: "Start an AI voice agent call",
  summary:
    "Have an agent call someone and hold the conversation. A real, billed call.",
  service: "VoiceAgentCallService.startCallForClient",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "sensitive",
    confirmation: "human",
    idempotency: "key",
    billing: "ringee_credits",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "POST", path: "/v1/ai-voice-agents/:agentId/calls" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "start_ai_voice_agent_call",
        title: "Start an AI voice agent call",
        description:
          "Have an AI voice agent call a phone number and hold the " +
          "conversation it was built for — booking a meeting, or delivering " +
          "a reminder and finding out where the person stands. Returns " +
          "immediately with a call id; the conversation happens " +
          "asynchronously. Read the transcript, summary, outcome and any " +
          "extracted data afterwards with get_ai_voice_agent_call. This " +
          "places a real billed phone call, so confirm with the human first.",
        input: StartAiVoiceAgentCallShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["voice-agents call"],
      example:
        "ringee voice-agents call <agentId> --to +13055550123 --var first_name=Carlos --yes",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: true,
    action: "Replay-safe with a client key (DP-104); CLI changes await release",
  },
});

export const cancelVoiceAgentCall = defineOperation({
  id: "voiceAgents.cancelCall",
  matrixId: "VA-6",
  resource: "AI voice agents",
  name: "Cancel a queued call",
  title: "Cancel a queued AI voice agent call",
  summary:
    "Withdraw an agent call before it is dialed. Requires human confirmation.",
  service: "VoiceAgentCallService.cancelQueued",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "destructive",
    confirmation: "flag",
    idempotency: "natural",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [
        { method: "POST", path: "/v1/ai-voice-agents/calls/:callId/cancel" },
      ],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "cancel_ai_voice_agent_call",
        title: "Cancel a queued AI voice agent call",
        description:
          "Cancel an AI voice agent call while it is queued and has not been " +
          "dialed. Read the call with get_ai_voice_agent_call first and " +
          "confirm with the human. A call already dialing, cancelled or " +
          "expired cannot be cancelled here.",
        input: CancelAiVoiceAgentCallShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["voice-agents cancel-call"],
      example: "ringee voice-agents cancel-call <callId> --yes",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: true,
    action: "MCP + source CLI available (DP-105); CLI changes await release",
  },
});

export const getVoiceAgentCall = defineOperation({
  id: "voiceAgents.callResult",
  matrixId: "VA-5",
  resource: "AI voice agents",
  name: "Call status / result",
  title: "AI voice agent call result",
  summary:
    "Outcome, summary and extracted data for one agent call, once it has ended.",
  service: "VoiceAgentResultService.toResult",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/ai-voice-agents/calls/:callId" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "get_ai_voice_agent_call",
        title: "Get an AI voice agent call",
        description:
          "Read the result of an AI voice agent call: its telephony status, " +
          "the outcome the conversation reached, a summary, and any custom " +
          "data the agent was configured to extract. Poll this after " +
          "start_ai_voice_agent_call — analysis lands shortly after the call " +
          "ends.",
        input: GetAiVoiceAgentCallShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["voice-agents call-result"],
      example: "ringee voice-agents call-result <callId>",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const getVoiceAgent = defineOperation({
  id: "voiceAgents.get",
  matrixId: "VA-2",
  resource: "AI voice agents",
  name: "Get one agent (+ variables)",
  title: "Get voice agent",
  summary: "One AI voice agent and the variables it accepts.",
  service: "VoiceAgentService.getWithCallCount",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/ai-voice-agents/:agentId" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "get_ai_voice_agent",
        title: "Get an AI voice agent",
        description:
          "Get a workspace AI voice agent's configuration summary and variable definitions.",
        input: GetAiVoiceAgentShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["voice-agents get"],
      example: "ringee voice-agents get <agentId>",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const listCallerNumbers = defineOperation({
  id: "voiceAgents.callerNumbers",
  matrixId: "VA-3",
  resource: "AI voice agents",
  name: "Caller numbers",
  title: "Caller numbers",
  summary: "The numbers the workspace may call from.",
  service: "VoiceAgentService.listCallerNumbers",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/ai-voice-agents/phone-numbers" }],
    },
    mcp: {
      status: "available",
      consistent: false,
      gap: "Inside list_ai_voice_agents",
      embeddedIn: "list_ai_voice_agents",
    },
    cli: {
      status: "available",
      consistent: false,
      gap: "Inside `voice-agents list`",
      commands: ["voice-agents list"],
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: false,
    action: "Acceptable; declare as embedded",
  },
});

export const listVoiceAgentCalls = defineOperation({
  id: "voiceAgents.calls",
  matrixId: "VA-7",
  resource: "AI voice agents",
  name: "List an agent's calls",
  title: "Agent calls",
  summary: "One agent's calls.",
  service: "VoiceAgentCallService.listCalls",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/ai-voice-agents/:agentId/calls" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_ai_voice_agent_calls",
        title: "List AI voice agent calls",
        description:
          "List the visible calls made by a specific AI voice agent in this workspace.",
        input: ListAiVoiceAgentCallsShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["voice-agents calls"],
      example: "ringee voice-agents calls <agentId>",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const listQualificationTemplates = defineOperation({
  id: "voiceAgents.qualificationTemplates",
  matrixId: "VA-10",
  resource: "Lead qualification",
  name: "Templates",
  title: "Qualification templates",
  summary: "The lead qualification templates an agent can start from.",
  service: "LeadQualificationService.templates",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [
        { method: "GET", path: "/v1/ai-voice-agents/qualification/templates" },
      ],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_qualification_templates",
        title: "List qualification templates",
        description:
          "List the templates available for creating a lead qualification agent.",
        input: {},
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["voice-agents templates"],
      example: "ringee voice-agents templates",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const simulateQualification = defineOperation({
  id: "voiceAgents.simulateQualification",
  matrixId: "VA-12",
  resource: "Lead qualification",
  name: "Simulate",
  title: "Simulate qualification",
  summary: "Try a qualification configuration without a call.",
  service: null,
  serviceNote: "LeadQualificationService (dashboard only)",
  policy: {
    workspace: "any",
    authority: "admin",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
    mcp: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
    cli: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Owner decision; fix INTEGRATIONS.md claim (P0)",
  },
});

export const configureVoiceAgents = defineOperation({
  id: "voiceAgents.configure",
  matrixId: "VA-13",
  resource: "AI voice agents",
  name: "Other agent types, knowledge, voices, cloning, tests",
  title: "Configure voice agents",
  summary: "Other agent types, knowledge, voices, cloning and tests.",
  service: "VoiceAgentService.update",
  serviceNote: "VoiceAgentService and its siblings",
  policy: {
    workspace: "any",
    authority: "admin",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "excluded",
      reason:
        "Provider-coupled configuration; voice cloning has its own billing and consent flow",
    },
    mcp: {
      status: "excluded",
      reason:
        "Provider-coupled configuration; voice cloning has its own billing and consent flow",
    },
    cli: {
      status: "excluded",
      reason:
        "Provider-coupled configuration; voice cloning has its own billing and consent flow",
    },
  },
  parity: {
    status: "Intentionally excluded",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});
