import { describe, expect, it } from "vitest";
import type {
  VoiceAgentConfig,
  VoiceAgentVoicemailDetection,
} from "../interfaces/voice-agent.provider";
import {
  toAnsweredBy,
  toAssistantPayload,
  toCallVoiceSettings,
  toCallingAppPatch,
  toInsightDelivery,
  toInsightGroupPayload,
  toTranscriptTurns,
  toVoiceAgentAssistant,
  type TelnyxTexmlApplication,
} from "./telnyx.voice-agent.mapper";

const config = (over: Partial<VoiceAgentConfig> = {}): VoiceAgentConfig => ({
  name: "Sofia",
  instructions: "Book a meeting.",
  greeting: "Hi, this is Sofia.",
  modelId: "moonshotai/Kimi-K2.6",
  tools: [],
  ...over,
});

describe("toAssistantPayload", () => {
  it("sends only telephony features and the configured model", () => {
    const payload = toAssistantPayload(config(), {
      unauthenticatedWebCalls: false,
    });
    expect(payload.model).toBe("moonshotai/Kimi-K2.6");
    expect(payload.enabled_features).toEqual(["telephony"]);
    expect(payload.telephony_settings.supports_unauthenticated_web_calls).toBe(
      false,
    );
  });

  it("omits the key reference entirely when the model needs no credential", () => {
    const payload = toAssistantPayload(config(), {
      unauthenticatedWebCalls: false,
    });
    expect("llm_api_key_ref" in payload).toBe(false);
  });

  it("references a bring-your-own key by its stored reference", () => {
    const payload = toAssistantPayload(
      config({ llmApiKeyRef: "agent-7-key" }),
      {
        unauthenticatedWebCalls: false,
      },
    );
    expect(payload.llm_api_key_ref).toBe("agent-7-key");
  });

  const typing = { type: "predefined_media", value: "typing", volume: 0.5 };

  it("enables expressive delivery for an Ultra voice", () => {
    const payload = toAssistantPayload(
      config({ voiceId: "Telnyx.Ultra.Clara" }),
      { unauthenticatedWebCalls: false },
    );
    expect(payload.voice_settings).toEqual({
      voice: "Telnyx.Ultra.Clara",
      expressive_mode: true,
      tool_call_audio: typing,
    });
  });

  it.each(["Telnyx.NaturalHD.astra", "Azure.en-US-JennyNeural"])(
    "preserves %s without sending Ultra-specific settings",
    (voiceId) => {
      const payload = toAssistantPayload(config({ voiceId }), {
        unauthenticatedWebCalls: false,
      });
      // The typing sound is not a property of the voice: every agent's tool
      // calls get it, whichever voice speaks.
      expect(payload.voice_settings).toEqual({
        voice: voiceId,
        tool_call_audio: typing,
      });
    },
  );

  it("overrides a call with only the voice fields the command documents", () => {
    const payload = toAssistantPayload(
      config({ voiceId: "Telnyx.Ultra.Clara" }),
      { unauthenticatedWebCalls: false },
    );
    expect(toCallVoiceSettings(payload.voice_settings!)).toEqual({
      voice: "Telnyx.Ultra.Clara",
      expressive_mode: true,
    });
    expect(toCallVoiceSettings({ voice: "Azure.en-US-JennyNeural" })).toEqual({
      voice: "Azure.en-US-JennyNeural",
    });
  });

  it.each([undefined, null, ""])(
    "leaves the provider voice default intact for %s",
    (voiceId) => {
      const payload = toAssistantPayload(config({ voiceId }), {
        unauthenticatedWebCalls: false,
      });
      expect(payload).not.toHaveProperty("voice_settings");
    },
  );

  it("passes a tool secret by reference so it is never sent in plaintext", () => {
    const payload = toAssistantPayload(
      config({
        tools: [
          {
            kind: "webhook",
            name: "book_appointment",
            description: "Books the appointment.",
            url: "https://api.ringee.io/api/ai-voice-agents/tools/1/book",
            method: "POST",
            headers: [{ name: "X-Ringee-Tool-Secret", secretRef: "agent-1" }],
            parameters: {
              type: "object",
              properties: { start: { type: "string" } },
              required: ["start"],
            },
          },
        ],
      }),
      { unauthenticatedWebCalls: false },
    );

    const [tool] = payload.tools as Array<{
      type: string;
      webhook: {
        headers: Array<{ name: string; value: string }>;
        body_parameters: unknown;
      };
    }>;
    expect(tool?.type).toBe("webhook");
    expect(tool?.webhook.headers[0]).toEqual({
      name: "X-Ringee-Tool-Secret",
      value: "{{#integration_secret}}agent-1{{/integration_secret}}",
    });
    expect(tool?.webhook.body_parameters).toEqual({
      type: "object",
      properties: { start: { type: "string" } },
      required: ["start"],
    });
  });

  it("maps the hangup and retrieval tools onto their provider shapes", () => {
    const payload = toAssistantPayload(
      config({
        tools: [
          { kind: "hangup", description: "End the call." },
          { kind: "retrieval", bucketIds: ["agent-1-knowledge"] },
        ],
      }),
      { unauthenticatedWebCalls: false },
    );
    expect(payload.tools).toEqual([
      { type: "hangup", hangup: { description: "End the call." } },
      { type: "retrieval", retrieval: { bucket_ids: ["agent-1-knowledge"] } },
    ]);
  });

  // The handoff is Telnyx's own tool: the model decides when, the provider
  // switches assistants inside the same call. Ringee only ever names targets
  // the workspace authorized, and `shared` keeps the caller's current voice.
  it("maps a handoff onto Telnyx's handoff tool, keeping the shared voice", () => {
    const payload = toAssistantPayload(
      config({
        tools: [
          {
            kind: "handoff",
            voice: "shared",
            targets: [
              { assistantId: "assistant-sched", name: "Scheduling assistant" },
            ],
          },
          {
            kind: "handoff",
            voice: "own",
            targets: [{ assistantId: "assistant-x", name: "Other" }],
          },
        ],
      }),
      { unauthenticatedWebCalls: false },
    );
    expect(payload.tools).toEqual([
      {
        type: "handoff",
        handoff: {
          voice_mode: "unified",
          ai_assistants: [
            { name: "Scheduling assistant", id: "assistant-sched" },
          ],
        },
      },
      {
        type: "handoff",
        handoff: {
          voice_mode: "distinct",
          ai_assistants: [{ name: "Other", id: "assistant-x" }],
        },
      },
    ]);
  });

  it.each(["en", "es", "pt", "fr", "de", "it", "hi", "ru", "ja", "nl"])(
    "tunes Flux turn-taking while transcribing the agent's language: %s",
    (language) => {
      const payload = toAssistantPayload(config({ language }), {
        unauthenticatedWebCalls: false,
      });
      expect(payload.transcription).toEqual({
        model: "deepgram/flux",
        language,
        settings: {
          eager_eot_threshold: 0.3,
          eot_threshold: 0.7,
          eot_timeout_ms: 3000,
        },
      });
    },
  );

  it("reads a locale as its base language", () => {
    const payload = toAssistantPayload(config({ language: "pt-BR" }), {
      unauthenticatedWebCalls: false,
    });
    expect(payload.transcription?.language).toBe("pt");
  });

  it("uses multilingual detection when the agent has no language yet", () => {
    const payload = toAssistantPayload(config({ language: undefined }), {
      unauthenticatedWebCalls: false,
    });
    expect(payload.transcription).toEqual({
      model: "deepgram/flux",
      language: "multi",
      settings: {
        eager_eot_threshold: 0.3,
        eot_threshold: 0.7,
        eot_timeout_ms: 3000,
      },
    });
  });

  it("uses Telnyx's broader multilingual model outside Flux languages", () => {
    const payload = toAssistantPayload(config({ language: "sv-SE" }), {
      unauthenticatedWebCalls: false,
    });
    expect(payload.transcription).toEqual({
      model: "deepgram/nova-3",
      language: "sv",
    });
  });

  it("maps each product greeting mode to Telnyx's string convention", () => {
    expect(
      toAssistantPayload(config({ greetingMode: "assistant_speaks_first" }), {
        unauthenticatedWebCalls: false,
      }).greeting,
    ).toBe("Hi, this is Sofia.");
    expect(
      toAssistantPayload(
        config({ greetingMode: "assistant_generates_greeting" }),
        { unauthenticatedWebCalls: false },
      ).greeting,
    ).toBe("<assistant-speaks-first-with-model-generated-message>");
    expect(
      toAssistantPayload(config({ greetingMode: "assistant_waits_for_user" }), {
        unauthenticatedWebCalls: false,
      }).greeting,
    ).toBe("");
  });

  it("enables Telnyx's post-conversation turn when requested", () => {
    const enabled = toAssistantPayload(
      config({ postConversationEnabled: true }),
      { unauthenticatedWebCalls: false },
    );
    expect(enabled.post_conversation_settings).toEqual({ enabled: true });

    const disabled = toAssistantPayload(
      config({ postConversationEnabled: false }),
      { unauthenticatedWebCalls: false },
    );
    expect(disabled.post_conversation_settings).toEqual({ enabled: false });

    const omitted = toAssistantPayload(config(), {
      unauthenticatedWebCalls: false,
    });
    expect(omitted.post_conversation_settings).toBeUndefined();
  });

  it("caps call length and enables recording when asked", () => {
    const payload = toAssistantPayload(
      config({ maxCallSeconds: 900, recordCalls: true }),
      { unauthenticatedWebCalls: true },
    );
    expect(payload.telephony_settings.time_limit_secs).toBe(900);
    expect(payload.telephony_settings.recording_settings).toEqual({
      enabled: true,
      channels: "dual",
      format: "mp3",
    });
    expect(payload.telephony_settings.supports_unauthenticated_web_calls).toBe(
      true,
    );
  });
});

describe("toVoiceAgentAssistant", () => {
  it("reports the greeting the assistant holds (AGENT-027)", () => {
    const greeting = "Hi, this is {{agent_name}}.";
    expect(
      toVoiceAgentAssistant({ id: "assistant-1", greeting }).greeting,
    ).toBe(greeting);
  });

  it("reads the provider's calling app and web-call flag", () => {
    expect(
      toVoiceAgentAssistant({
        id: "assistant-1",
        telephony_settings: {
          default_texml_app_id: "3035069911979263363",
          supports_unauthenticated_web_calls: true,
        },
      }),
    ).toEqual({
      assistantId: "assistant-1",
      callingAppId: "3035069911979263363",
      unauthenticatedWebCallsEnabled: true,
      runtimeContextConfigured: false,
      toolWebhookUrls: [],
      handoffAssistantIds: [],
      handoffAssistantNames: {},
      instructions: null,
      greeting: null,
      // A telephony block without a voicemail reaction: none is configured.
      voicemailDetection: null,
    });
  });

  it("reports a not-yet-provisioned calling app as unknown, not as unsupported", () => {
    const assistant = toVoiceAgentAssistant({ id: "assistant-2" });
    expect(assistant.callingAppId).toBeNull();
    expect(assistant.unauthenticatedWebCallsEnabled).toBe(false);
    expect(assistant.runtimeContextConfigured).toBe(false);
  });

  // Where the assistant currently calls Ringee back. The dial path compares
  // these against the configured base so an agent whose tools were written
  // against an old address is re-synced before it dials, instead of holding a
  // whole conversation and then failing to book.
  it("reports the webhook tools' urls and ignores the other tool kinds", () => {
    const assistant = toVoiceAgentAssistant({
      id: "assistant-3",
      tools: [
        {
          type: "webhook",
          webhook: { url: "https://api.ringee.io/api/x/available-slots" },
        },
        { type: "hangup" },
        { type: "retrieval" },
        { type: "webhook", webhook: { url: null } },
      ],
    });
    expect(assistant.toolWebhookUrls).toEqual([
      "https://api.ringee.io/api/x/available-slots",
    ]);
    expect(assistant.handoffAssistantIds).toEqual([]);
  });

  // Read back so the dial path can tell an assistant still pointing at a
  // destination the workspace no longer authorizes.
  it("reports the assistants a handoff tool currently names", () => {
    const assistant = toVoiceAgentAssistant({
      id: "assistant-5",
      tools: [
        {
          type: "handoff",
          handoff: {
            ai_assistants: [
              { id: "assistant-sched", name: "Carmen — scheduling assistant" },
              { id: "assistant-unnamed" },
              { id: null, name: "Orphan" },
              null,
            ],
          },
        },
        { type: "handoff", handoff: null },
        { type: "webhook", webhook: { url: "https://api.ringee.io/x" } },
      ],
    });
    expect(assistant.handoffAssistantIds).toEqual([
      "assistant-sched",
      "assistant-unnamed",
    ]);
    // The name each was synced with, where Telnyx reports one: a destination
    // renamed since is drift too. An unnamed target is unknown, not stale.
    expect(assistant.handoffAssistantNames).toEqual({
      "assistant-sched": "Carmen — scheduling assistant",
    });
    expect(assistant.toolWebhookUrls).toEqual(["https://api.ringee.io/x"]);
  });

  // Read back so the dial path re-syncs an assistant whose handoff was
  // saved with another voice (AGENT-021).
  it("reports the voice a handoff tool was saved with", () => {
    const voiceOf = (voice_mode: string | null | undefined) =>
      toVoiceAgentAssistant({
        id: "assistant-6",
        tools: [
          {
            type: "handoff",
            handoff: {
              ...(voice_mode === undefined ? {} : { voice_mode }),
              ai_assistants: [{ id: "assistant-sched", name: "Carmen" }],
            },
          },
        ],
      }).handoffVoice;

    expect(voiceOf("unified")).toBe("shared");
    expect(voiceOf("distinct")).toBe("own");
    // Unreported or unrecognized is unknown, never a guess.
    expect(voiceOf(undefined)).toBeUndefined();
    expect(voiceOf("something_new")).toBeUndefined();
    expect(
      toVoiceAgentAssistant({ id: "assistant-7", tools: [{ type: "hangup" }] })
        .handoffVoice,
    ).toBeUndefined();
  });

  it("recognizes prompts that consume Ringee's call-time clock", () => {
    const assistant = toVoiceAgentAssistant({
      id: "assistant-4",
      instructions:
        "It is {{current_datetime}} in {{agent_timezone}} at call start.",
    });

    expect(assistant.runtimeContextConfigured).toBe(true);
    // The text itself is returned too, for sections the dial path checks.
    expect(assistant.instructions).toBe(
      "It is {{current_datetime}} in {{agent_timezone}} at call start.",
    );
  });
});

describe("answering-machine detection (AGENT-026)", () => {
  const telephony = (detection: VoiceAgentVoicemailDetection | undefined) =>
    toAssistantPayload(
      config(detection ? { voicemailDetection: detection } : {}),
      { unauthenticatedWebCalls: false },
    ).telephony_settings;

  it("maps each voicemail action onto the assistant reference's own values", () => {
    expect(telephony({ action: "end_call" }).voicemail_detection).toEqual({
      on_voicemail_detected: { action: "stop_assistant" },
    });
    expect(
      telephony({ action: "continue_conversation" }).voicemail_detection,
    ).toEqual({ on_voicemail_detected: { action: "continue_assistant" } });
    expect(
      telephony({ action: "leave_message", message: "  Hi, call us back.  " })
        .voicemail_detection,
    ).toEqual({
      on_voicemail_detected: {
        action: "leave_message_and_stop_assistant",
        // The owner's words, as fixed text: never a prompt the model expands.
        voicemail_message: { type: "message", message: "Hi, call us back." },
      },
    });
  });

  it("leaves the provider's default alone when detection is not configured", () => {
    const settings = telephony(undefined);
    expect("voicemail_detection" in settings).toBe(false);
    expect(
      "voicemail_detection" in
        toAssistantPayload(config({ voicemailDetection: null }), {
          unauthenticatedWebCalls: false,
        }).telephony_settings,
    ).toBe(false);
  });

  it("reads the stored reaction back for the dial-time drift check", () => {
    const read = (voicemail_detection: unknown) =>
      toVoiceAgentAssistant({
        id: "assistant-1",
        telephony_settings: { voicemail_detection } as never,
      }).voicemailDetection;

    expect(
      read({ on_voicemail_detected: { action: "stop_assistant" } }),
    ).toEqual({ action: "end_call" });
    expect(
      read({ on_voicemail_detected: { action: "continue_assistant" } }),
    ).toEqual({ action: "continue_conversation" });
    expect(
      read({
        on_voicemail_detected: {
          action: "leave_message_and_stop_assistant",
          voicemail_message: { type: "message", message: "Hi" },
        },
      }),
    ).toEqual({ action: "leave_message", message: "Hi" });
    // A generated message is not the owner's text: it reads as drift.
    expect(
      read({
        on_voicemail_detected: {
          action: "leave_message_and_stop_assistant",
          voicemail_message: { type: "prompt", prompt: "Say something" },
        },
      }),
    ).toEqual({ action: "leave_message", message: null });
    expect(read(undefined)).toBeNull();
    expect(
      read({ on_voicemail_detected: { action: "something_new" } }),
    ).toBeNull();
    // No telephony block at all says nothing either way: unknown.
    expect(
      toVoiceAgentAssistant({ id: "assistant-1" }).voicemailDetection,
    ).toBeUndefined();
  });

  it("folds Telnyx's AnsweredBy vocabulary into four answers", () => {
    const cases: Array<[string, string]> = [
      ["human", "human"],
      ["human_residence", "human"],
      ["human_business", "human"],
      ["machine_start", "machine"],
      ["machine_end_beep", "machine"],
      ["machine_end_silence", "machine"],
      ["machine_end_other", "machine"],
      ["fax", "fax"],
      ["unknown", "unknown"],
      // Treated as a person downstream: a call is never cut off on a guess.
      ["not_sure", "unknown"],
      ["silence", "unknown"],
      ["MACHINE_START", "machine"],
    ];
    for (const [AnsweredBy, expected] of cases) {
      expect(toAnsweredBy({ AnsweredBy, CallSid: "v3:1" }), AnsweredBy).toBe(
        expected,
      );
    }
  });

  it("finds no verdict in a callback that carries none", () => {
    expect(
      toAnsweredBy({ CallStatus: "completed", CallSid: "v3:1" }),
    ).toBeNull();
    expect(toAnsweredBy({ AnsweredBy: "" })).toBeNull();
    expect(toAnsweredBy(null)).toBeNull();
    expect(toAnsweredBy("AnsweredBy=machine_start")).toBeNull();
  });
});

describe("toCallingAppPatch", () => {
  const settings = {
    eventWebhookUrl: "https://api.ringee.io/api/call/webhook",
    callCostEvents: true,
    outboundProfileId: "2806422605668",
  };

  /** What Telnyx provisions for a new assistant, before Ringee touches it. */
  const provisioned = (
    over: Partial<TelnyxTexmlApplication> = {},
  ): TelnyxTexmlApplication => ({
    id: "3039016314468304279",
    friendly_name: "ai-assistant-5ba661d4",
    voice_url:
      "https://api.telnyx.com/v2/ai/assistants/assistant-5ba661d4/texml",
    status_callback: null,
    status_callback_method: "post",
    call_cost_in_webhooks: false,
    outbound: { channel_limit: null, outbound_voice_profile_id: null },
    ...over,
  });

  it("asks for cost events, the event webhook and the outbound profile", () => {
    const patch = toCallingAppPatch(provisioned(), settings);

    expect(patch).toEqual({
      friendly_name: "ai-assistant-5ba661d4",
      voice_url:
        "https://api.telnyx.com/v2/ai/assistants/assistant-5ba661d4/texml",
      call_cost_in_webhooks: true,
      status_callback: "https://api.ringee.io/api/call/webhook",
      status_callback_method: "post",
      outbound: { outbound_voice_profile_id: "2806422605668" },
    });
  });

  it("writes nothing when the application already matches", () => {
    const current = provisioned({
      call_cost_in_webhooks: true,
      status_callback: settings.eventWebhookUrl,
      outbound: { outbound_voice_profile_id: "2806422605668" },
    });

    expect(toCallingAppPatch(current, settings)).toBeNull();
  });

  it("still fixes the webhook when only the outbound profile is in place", () => {
    const current = provisioned({
      outbound: { outbound_voice_profile_id: "2806422605668" },
    });

    const patch = toCallingAppPatch(current, settings);
    expect(patch?.call_cost_in_webhooks).toBe(true);
    expect(patch?.status_callback).toBe(settings.eventWebhookUrl);
  });

  it("keeps a channel limit that was set on the application", () => {
    const current = provisioned({
      outbound: { channel_limit: 4, outbound_voice_profile_id: null },
    });

    expect(toCallingAppPatch(current, settings)?.outbound).toEqual({
      channel_limit: 4,
      outbound_voice_profile_id: "2806422605668",
    });
  });

  it("leaves the outbound route alone when none is configured", () => {
    const patch = toCallingAppPatch(provisioned(), {
      ...settings,
      outboundProfileId: null,
    });

    expect(patch?.outbound).toBeUndefined();
    expect(patch?.call_cost_in_webhooks).toBe(true);
  });

  it("refuses to update an application Telnyx has not finished writing", () => {
    // `friendly_name` and `voice_url` are required on the update, and inventing
    // either would rewrite the document the assistant answers its calls with.
    expect(
      toCallingAppPatch(provisioned({ voice_url: null }), settings),
    ).toBeNull();
  });
});

describe("toInsightGroupPayload", () => {
  it("always names where the results are to be delivered", () => {
    // A group without this analyses every call and tells nobody: there is no
    // endpoint to read a finished conversation's results back.
    expect(
      toInsightGroupPayload({
        name: "Ringee agent 7",
        webhookUrl:
          "https://api.ringee.io/api/ai-voice-agents/webhooks/insights/7/tok",
      }),
    ).toEqual({
      name: "Ringee agent 7",
      webhook:
        "https://api.ringee.io/api/ai-voice-agents/webhooks/insights/7/tok",
    });
  });
});

describe("toInsightDelivery", () => {
  it("reads the flat body an insight group posts", () => {
    const delivery = toInsightDelivery({
      conversation_id: "conv-1",
      insight_group_id: "group-1",
      insights: [
        { insight_id: "insight-1", result: "Booked a demo." },
        { insight_id: "insight-2", result: { team_size: 12 } },
      ],
    });

    expect(delivery).toEqual({
      conversationId: "conv-1",
      insightGroupId: "group-1",
      insights: [
        { insightId: "insight-1", result: "Booked a demo." },
        { insightId: "insight-2", result: '{"team_size":12}' },
      ],
    });
  });

  it("reads the same analysis out of the call-event envelope", () => {
    // Telnyx publishes this fact twice, in two shapes. Both are the same
    // results and both are idempotent to apply, so the adapter takes either
    // rather than making the domain pick.
    const delivery = toInsightDelivery({
      data: {
        event_type: "call.conversation_insights.generated",
        payload: {
          conversation_id: "conv-2",
          insight_group_id: "group-1",
          results: [{ insight_id: "insight-1", result: "Not interested." }],
        },
      },
    });

    expect(delivery?.conversationId).toBe("conv-2");
    expect(delivery?.insights).toEqual([
      { insightId: "insight-1", result: "Not interested." },
    ]);
  });

  it("drops a result with no insight id, and a body with no conversation", () => {
    // Without an id there is no way back to the field that asked for it, and
    // without a conversation there is no call to write it onto.
    expect(
      toInsightDelivery({
        conversation_id: "conv-3",
        insights: [{ result: "orphan" }],
      })?.insights,
    ).toEqual([]);
    expect(toInsightDelivery({ insights: [] })).toBeNull();
    expect(toInsightDelivery("not a webhook")).toBeNull();
  });
});

describe("toTranscriptTurns", () => {
  it("maps provider roles onto the two sides of the call", () => {
    expect(
      toTranscriptTurns([
        {
          role: "assistant",
          text: "Hi, this is Sofia.",
          created_at: "2026-09-01T10:00:00Z",
        },
        { role: "user", text: "Hello?" },
        { role: "tool", text: "{}" },
      ]),
    ).toEqual([
      {
        role: "agent",
        text: "Hi, this is Sofia.",
        at: new Date("2026-09-01T10:00:00Z"),
      },
      { role: "customer", text: "Hello?", at: null },
      { role: "tool", text: "{}", at: null },
    ]);
  });

  it("drops the prompt and anything with nothing said in it", () => {
    // `system` is the agent's instructions — configuration, not a turn — and an
    // empty line is noise in a transcript rather than a silence worth keeping.
    expect(
      toTranscriptTurns([
        { role: "system", text: "You are Sofia." },
        { role: "assistant", text: "   " },
        { role: "assistant", text: null },
      ]),
    ).toEqual([]);
  });
});
