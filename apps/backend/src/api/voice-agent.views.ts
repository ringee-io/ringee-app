import type { AiVoiceAgentType } from "@ringee/database";
import type { VoiceAgentService } from "@ringee/services";

/** Shape of one agent as the public API returns it. */
interface PublicAgentSource {
  id: string;
  name: string;
  type: AiVoiceAgentType;
  status: string;
  voiceLabel: string | null;
  callCount: number;
  callerNumberId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export function toPublicAgent(
  agent: PublicAgentSource,
  callerNumbersById: Map<string, { phoneNumber: string }>,
) {
  return {
    id: agent.id,
    name: agent.name,
    type: agent.type,
    status: agent.status,
    voice: agent.voiceLabel,
    callCount: agent.callCount,
    callerNumberId: agent.callerNumberId,
    callsFrom: agent.callerNumberId
      ? (callerNumbersById.get(agent.callerNumberId)?.phoneNumber ?? null)
      : null,
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
  };
}

export function toPublicAgentDetail(
  agent: Awaited<ReturnType<VoiceAgentService["getWithCallCount"]>>,
  callerNumbers: Awaited<ReturnType<VoiceAgentService["listCallerNumbers"]>>,
  types: ReturnType<VoiceAgentService["listTypes"]>,
) {
  return {
    ...toPublicAgent(
      agent,
      new Map(callerNumbers.map((number) => [number.id, number])),
    ),
    ...(agent.type === "lead_qualification" && {
      qualificationConfig: agent.qualificationConfig,
      qualificationVersion: agent.qualificationVersion,
    }),
    variables: types.find((type) => type.type === agent.type)?.variables ?? [],
  };
}
