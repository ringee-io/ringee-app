import { apiConfiguration } from "@ringee/configuration";
import {
  AiVoiceAgent,
  AiVoiceAgentType,
  AiVoiceAgentVoicemailAction,
} from "@ringee/database";
import {
  MACHINE_DETECTION_LIST_PRICE_USD,
  type VoiceAgentMachineDetectionMode,
  type VoiceAgentVoicemailDetection,
} from "@ringee/platform";

/**
 * Answering-machine detection on outbound agent calls (AGENT-026), as pure
 * rules: whether a call asks for it, what the assistant does with a machine,
 * and what one detection costs (BILL-023). The dial path, the provider sync,
 * the settlement and the settings screen all read these, so they cannot
 * disagree about any of it.
 */

/** Rounding unit for a USD amount, matching the rest of the ledger. */
const USD_PRECISION = 1e6;

type DetectionSettings = Pick<
  AiVoiceAgent,
  "type" | "amdEnabled" | "amdMode" | "voicemailAction" | "voicemailMessage"
>;

/**
 * Whether the calls this agent places ask for detection.
 *
 * The global switch decides first: off, every agent call goes out exactly as
 * it did before detection existed, whatever the agent has saved — that is
 * what makes it the rollback. A receptionist places no calls, and an agent
 * whose owner turned detection off keeps calling without it.
 */
export function machineDetectionApplies(
  agent: Pick<AiVoiceAgent, "type" | "amdEnabled">,
  enabled: boolean = apiConfiguration.AI_VOICE_AGENT_AMD_ENABLED,
): boolean {
  return (
    enabled && agent.type !== AiVoiceAgentType.receptionist && agent.amdEnabled
  );
}

/** The detector a call placed by this agent asks for, or null for none. */
export function machineDetectionModeFor(
  agent: DetectionSettings,
  enabled?: boolean,
): VoiceAgentMachineDetectionMode | null {
  return machineDetectionApplies(agent, enabled) ? agent.amdMode : null;
}

/**
 * The assistant's reaction to a detected voicemail, or null when detection
 * does not apply — null leaves the assistant exactly as it was configured
 * before detection existed.
 *
 * A "leave a message" saved without one is refused on save; a row that has
 * none anyway ends the call, because a message nobody wrote would be one the
 * model improvises.
 */
export function voicemailDetectionFor(
  agent: DetectionSettings,
  enabled?: boolean,
): VoiceAgentVoicemailDetection | null {
  if (!machineDetectionApplies(agent, enabled)) return null;
  switch (agent.voicemailAction) {
    case AiVoiceAgentVoicemailAction.leave_message: {
      const message = agent.voicemailMessage?.trim();
      return message
        ? { action: "leave_message", message }
        : { action: "end_call" };
    }
    case AiVoiceAgentVoicemailAction.continue_conversation:
      return { action: "continue_conversation" };
    default:
      return { action: "end_call" };
  }
}

/**
 * Whether the provider's assistant already holds the reaction Ringee expects.
 *
 * Nothing expected — the switch is off, or the agent has detection off — is
 * never drift: turning the feature off must not re-sync every agent on its
 * next dial. When a reaction is expected, an assistant that did not report its
 * telephony settings at all cannot show it holds it, and the call is about to
 * ask for detection, so it is drift too. (The calling application Ringee
 * dials through is read from the same settings, so an assistant that places
 * calls reports them.) Only the parts Ringee writes are compared, so a
 * provider that echoes the block back with defaults filled in does not read
 * as a change.
 */
export function voicemailDetectionSynced(
  expected: VoiceAgentVoicemailDetection | null,
  actual: VoiceAgentVoicemailDetection | null | undefined,
): boolean {
  if (!expected) return true;
  if (!actual || actual.action !== expected.action) return false;
  if (expected.action !== "leave_message") return true;
  return (actual.message ?? "").trim() === (expected.message ?? "").trim();
}

/** What one detection costs, before and after Ringee's margin. */
export interface MachineDetectionCharge {
  /** The provider's published price for one detection in this mode. */
  providerCostUsd: number;
  /** What the workspace is charged for it. */
  chargedCredits: number;
}

/**
 * The price of one detection (BILL-023): the provider's published price for
 * the mode × `CALL_PROFIT_MARGIN`, the margin of the call it belongs to. The
 * settlement charges this and the agent settings quote it, so the price a
 * workspace is shown is the price it pays (BILL-021).
 */
export function machineDetectionCharge(
  mode: VoiceAgentMachineDetectionMode,
  margin: number = apiConfiguration.CALL_PROFIT_MARGIN,
): MachineDetectionCharge {
  const providerCostUsd = MACHINE_DETECTION_LIST_PRICE_USD[mode];
  return {
    providerCostUsd,
    chargedCredits:
      Math.round(providerCostUsd * margin * USD_PRECISION) / USD_PRECISION,
  };
}

/** What the agent settings need to offer detection: availability and price. */
export interface MachineDetectionOffer {
  /** Whether detection is switched on for this deployment at all. */
  available: boolean;
  /** Price of one detection per mode, in the workspace's credits (USD). */
  pricePerDetection: Record<VoiceAgentMachineDetectionMode, number>;
}

export function machineDetectionOffer(): MachineDetectionOffer {
  return {
    available: apiConfiguration.AI_VOICE_AGENT_AMD_ENABLED,
    pricePerDetection: {
      standard: machineDetectionCharge("standard").chargedCredits,
      premium: machineDetectionCharge("premium").chargedCredits,
    },
  };
}
