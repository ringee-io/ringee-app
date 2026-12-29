import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { CallRepository, UserRepository } from "@ringee/database";
import { fromClerkUser, type ExecutionContext } from "@ringee/platform";
import { OrganizationService } from "../organization.service";
import { VoiceAgentCallService, voiceAgentAccess } from "../voice-agents";
import { mayUse } from "./assistant-policy";
import type { AssistantTool, AssistantToolInput } from "./assistant.types";

/**
 * Operations on one call named by its id, looked up here as the member's own
 * before they run. The others that take a call do it themselves.
 */
const ON_ONE_CALL: ReadonlySet<string> = new Set([
  "log_call_outcome",
  "get_ai_voice_agent_call",
]);

/**
 * What the person may do right now. A turn runs for a while after its request
 * was authenticated, and an approval can wait for minutes: a removed member, a
 * changed role or a blocked account must reach both.
 */
@Injectable()
export class AssistantAuthorityService {
  constructor(
    private readonly organizations: OrganizationService,
    private readonly users: UserRepository,
    private readonly calls: CallRepository,
    private readonly agentCalls: VoiceAgentCallService,
  ) {}

  /** The same person and workspace, with the authority they have now. */
  async refresh(execution: ExecutionContext): Promise<ExecutionContext> {
    const user = await this.users.findById(execution.userId);
    if (!user || user.blockedAt)
      throw new ForbiddenException("Account disabled");
    if (!execution.organizationId) return execution;

    const role = await this.organizations.getMemberRole(
      execution.userId,
      execution.organizationId,
    );
    if (!role)
      throw new ForbiddenException("You no longer belong to this organization");
    // The least of what the session was given and what the membership says.
    const admin =
      execution.authority === "admin" &&
      !execution.memberScopeUserId &&
      role.includes("admin");
    return fromClerkUser({
      id: execution.userId,
      activeOrgId: execution.organizationId,
      activeOrgRole: admin ? "org:admin" : "org:member",
    });
  }

  may(tool: AssistantTool, execution: ExecutionContext): boolean {
    return mayUse(tool, execution, {
      voiceAgents: voiceAgentAccess(execution).module,
    });
  }

  /**
   * Inside an organization a member reaches only their own calls (WRK-003).
   * Somebody else's is not found, as in the lists: its id says nothing.
   */
  async assertOwnCall(
    execution: ExecutionContext,
    tool: AssistantTool,
    input: AssistantToolInput,
  ): Promise<void> {
    const filterUserId = execution.memberScopeUserId;
    if (!filterUserId || !ON_ONE_CALL.has(tool.name)) return;
    const callId = String(input.callId);
    if (tool.voiceAgents) {
      await this.agentCalls.requireCall(execution, callId);
      return;
    }
    if (
      !(await this.calls.findByIdForOwner(execution, callId, { filterUserId }))
    )
      throw new NotFoundException("Call not found");
  }
}
