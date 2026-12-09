import "reflect-metadata";
import { describe, it, expect } from "vitest";
import { validate } from "class-validator";
import { SaveVoiceAgentDto } from "./ai-voice-agent.dto";

/** The properties a save of these values is refused on. */
async function refused(values: Record<string, unknown>): Promise<string[]> {
  const errors = await validate(Object.assign(new SaveVoiceAgentDto(), values));
  return errors.map((error) => error.property);
}

describe("answering-machine detection settings (AGENT-026)", () => {
  it("accepts a save that leaves them out, or sets them", async () => {
    expect(await refused({})).toEqual([]);
    expect(
      await refused({
        amdEnabled: false,
        amdMode: "premium",
        voicemailAction: "leave_message",
        voicemailMessage: "Hi, call us back.",
      }),
    ).toEqual([]);
  });

  it.each(["amdEnabled", "amdMode", "voicemailAction"])(
    "refuses to clear %s, which always has a value",
    async (property) => {
      expect(await refused({ [property]: null })).toEqual([property]);
    },
  );

  it("lets the voicemail message be cleared", async () => {
    expect(await refused({ voicemailMessage: null })).toEqual([]);
  });
});
