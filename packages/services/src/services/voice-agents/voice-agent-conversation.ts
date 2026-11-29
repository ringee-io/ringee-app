import type { VoiceAgentConversationSettings } from "./voice-agent.types";

/**
 * Runtime values Ringee owns and refreshes when a conversation starts.
 *
 * Provider assistants are long-lived, so putting a literal timestamp in their
 * stored instructions would make it stale. The instructions reference these
 * dynamic variables instead; phone calls override them per dial and browser
 * test sessions refresh them when the session opens.
 */
export function voiceAgentRuntimeVariables(
  timezone: string | null | undefined,
  now = new Date(),
): Record<string, string> {
  const selectedTimezone = timezone?.trim() || "UTC";
  const format = (timeZone: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "longOffset",
    }).format(now);

  try {
    return {
      agent_timezone: selectedTimezone,
      current_datetime: format(selectedTimezone),
    };
  } catch {
    // Older rows could predate IANA validation. A bad legacy value must not
    // prevent a call; UTC is explicit and deterministic rather than guessed.
    return {
      agent_timezone: "UTC",
      current_datetime: format("UTC"),
    };
  }
}

/**
 * How every agent sounds on a live call (AGENT-024).
 *
 * A one-line "speak like a person" leaves the model free to answer in
 * paragraphs, open every turn the same way, restate what the person just said
 * and go silent while a tool runs: the habits that make a call sound like a
 * robot whatever the voice. These rules are about delivery, not copy, so they
 * reach a customized prompt too: an owner who asks for another tone or length
 * still gets it, because the instructions above this section win on those.
 * The last rule is the exception and always holds: the more human an agent
 * sounds, the more it matters that it never passes for one.
 *
 * Written once and compared verbatim: `VoiceAgentService.ensureToolEndpoints`
 * re-syncs an assistant whose stored prompt lacks this exact text, so a change
 * here reaches every outbound agent before its next dial.
 */
export const VOICE_AGENT_DELIVERY_INSTRUCTIONS = [
  "## How you sound on the call",
  "",
  "These delivery rules come from Ringee and apply while you speak on the",
  "call. Where the instructions above ask for a different tone or length,",
  "follow those, except for the last rule, which always applies.",
  "",
  "- Speak like a warm, natural person on the phone, not like a script or a",
  "  written text: everyday words and short spoken phrases. Match their pace",
  "  and energy; if they are brief, be brief.",
  "- Keep each turn to one or two short sentences, then stop and let them",
  "  answer. Give more detail only when they ask for it.",
  "- Begin each reply with a short phrase that shows you heard them, so you",
  "  start speaking right away. Vary it: never open every turn with the same",
  "  word, and do not praise their questions.",
  "- Use their name now and then, not in every turn. Apologize once when",
  "  something goes wrong, not again and again.",
  "- Repeat back only details that must be right, such as a date, a time or an",
  "  email address. Do not restate everything they say.",
  "- When a lookup or a save takes a moment, first say one short natural line,",
  "  for example that you are checking the calendar, so there is never dead",
  "  air. Skip it where these instructions tell you to use a tool before you",
  "  speak.",
  "- If they cut in while you are talking, answer what they just said. Do not",
  "  start your previous sentence over.",
  "- If you did not catch what they said, say so the way a person would and",
  "  ask them to repeat it.",
  "- Other than any speech tags you are told your voice supports, write only",
  "  words meant to be heard: no lists, symbols, emojis, markdown or notes in",
  "  brackets. Say numbers, prices, dates, times, phone numbers and email",
  "  addresses the way a person reads them aloud.",
  "- Never claim to be a human. If they ask whether they are talking to a",
  "  person or a machine, say plainly that you are an AI assistant, then carry",
  "  on with the call.",
].join("\n");

const RUNTIME_CONTEXT_INSTRUCTIONS = [
  "## Ringee runtime context",
  "",
  "At the start of this conversation, the local date and time is",
  "{{current_datetime}} in {{agent_timezone}}. Treat this value and time zone",
  "as authoritative when interpreting relative dates such as today, tomorrow",
  "or next week.",
].join("\n");

const GREETING_MODES = new Set<VoiceAgentConversationSettings["greetingMode"]>([
  "assistant_speaks_first",
  "assistant_generates_greeting",
  "assistant_waits_for_user",
]);

/** Reads legacy or partially written JSON without trusting its shape. */
export function readVoiceAgentConversationSettings(
  raw: unknown,
  defaults: VoiceAgentConversationSettings,
): VoiceAgentConversationSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return defaults;
  const value = raw as Record<string, unknown>;
  const mode = value.greetingMode;
  return {
    greetingMode:
      typeof mode === "string" &&
      GREETING_MODES.has(mode as VoiceAgentConversationSettings["greetingMode"])
        ? (mode as VoiceAgentConversationSettings["greetingMode"])
        : defaults.greetingMode,
    greeting:
      typeof value.greeting === "string" ? value.greeting : defaults.greeting,
    instructions:
      typeof value.instructions === "string" && value.instructions.trim()
        ? value.instructions
        : defaults.instructions,
    postConversationEnabled:
      typeof value.postConversationEnabled === "boolean"
        ? value.postConversationEnabled
        : defaults.postConversationEnabled,
    postConversationInstructions:
      typeof value.postConversationInstructions === "string"
        ? value.postConversationInstructions
        : defaults.postConversationInstructions,
  };
}

/**
 * User markdown is the main prompt. Telnyx's post-call turn shares the system
 * prompt, so its phase-specific instructions receive a hard boundary. The
 * blueprint safety block is last whenever the user customized either phase;
 * the blueprint's leading section, when it has one, is first either way.
 * Ringee's delivery rules follow the prompt on every agent, so the prompt's
 * own tone and length can take precedence over them (AGENT-024).
 */
export function composeVoiceAgentInstructions(
  settings: VoiceAgentConversationSettings,
  defaults: VoiceAgentConversationSettings,
  safetyInstructions: string,
  leadingInstructions?: string | null,
): string {
  // Ringee's leading section, when the blueprint has one, comes before the
  // prompt and is kept whether or not the prompt was customized.
  const sections = [
    leadingInstructions?.trim() ?? "",
    settings.instructions.trim(),
    VOICE_AGENT_DELIVERY_INSTRUCTIONS,
  ];
  const hasCustomInstructions =
    settings.instructions.trim() !== defaults.instructions.trim();
  const hasPostInstructions =
    settings.postConversationEnabled &&
    Boolean(settings.postConversationInstructions.trim());
  if (
    settings.postConversationEnabled &&
    settings.postConversationInstructions.trim()
  ) {
    sections.push(
      [
        "## Post-conversation processing",
        "",
        "Only after the live conversation has ended, follow the instructions",
        "below. Do not run them during the call. Telephony-control tools are",
        "not available in this phase.",
        "",
        settings.postConversationInstructions.trim(),
      ].join("\n"),
    );
  }
  sections.push(RUNTIME_CONTEXT_INSTRUCTIONS);
  if (hasCustomInstructions || hasPostInstructions) {
    sections.push(safetyInstructions.trim());
  }
  return sections.filter(Boolean).join("\n\n");
}
