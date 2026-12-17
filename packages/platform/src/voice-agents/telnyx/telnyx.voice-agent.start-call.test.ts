import { HttpException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { TelnyxVoiceAgentService } from "./telnyx.voice-agent.service";
import { ProviderDispatchDeferredError } from "../../telephony/dispatch/dispatch.types";
import type { TelnyxClient } from "../../telephony/telnyx/telnyx.client";
import type { TelnyxKnowledgeStore } from "./telnyx.knowledge.store";
import {
  VoiceAgentCallRefusedError,
  type VoiceAgentCallRequest,
} from "../interfaces/voice-agent.provider";

const REQUEST: VoiceAgentCallRequest = {
  assistantId: "assistant-1",
  callingAppId: "app-1",
  from: "+13055550001",
  to: "+13055550123",
};

function serviceRejecting(error: unknown) {
  const post = vi.fn().mockRejectedValue(error);
  return new TelnyxVoiceAgentService(
    { post } as unknown as TelnyxClient,
    {} as TelnyxKnowledgeStore,
  );
}

/**
 * Whether a failed dial may have rung someone. Only a refusal Telnyx stated
 * proves it did not; a durable caller retries nothing else (AGENT-019).
 */
describe("Telnyx outbound agent call start", () => {
  it("preserves a proven-unsent dispatch denial for durable requeue", async () => {
    const error = new ProviderDispatchDeferredError("busy", 250);
    await expect(serviceRejecting(error).startCall(REQUEST)).rejects.toBe(
      error,
    );
  });

  it("reports a 4xx as a refusal, keeping Telnyx's answer", async () => {
    const error = new HttpException({ errors: [{ code: "10016" }] }, 422);

    const rejection = await serviceRejecting(error)
      .startCall(REQUEST)
      .catch((thrown: unknown) => thrown);

    expect(rejection).toBeInstanceOf(VoiceAgentCallRefusedError);
    expect((rejection as HttpException).getStatus()).toBe(422);
    expect((rejection as HttpException).getResponse()).toEqual({
      errors: [{ code: "10016" }],
    });
  });

  it("passes a 4xx that proves nothing through: the leg may exist", async () => {
    // 408/425 can come from a hop after the request was forwarded, and a
    // throttled request is not promised to have had no effect.
    for (const status of [408, 425, 429]) {
      const error = new HttpException("uncertain", status);
      await expect(serviceRejecting(error).startCall(REQUEST)).rejects.toBe(
        error,
      );
    }
  });

  it("passes a 5xx or a lost connection through: the leg may exist", async () => {
    // The client reports a request that got no answer as a 502.
    for (const status of [500, 502, 504]) {
      const error = new HttpException("upstream", status);
      await expect(serviceRejecting(error).startCall(REQUEST)).rejects.toBe(
        error,
      );
    }
  });
});

/** A service whose client records every request and answers like Telnyx. */
function serviceRecording(assistant?: Record<string, unknown>) {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  const post = vi.fn(async (path: string, body: Record<string, unknown>) => {
    posts.push({ path, body });
    return { data: { call_sid: "v3:call-1", status: "queued" } };
  });
  const get = vi.fn(async () => ({ data: assistant }));
  const service = new TelnyxVoiceAgentService(
    { post, get } as unknown as TelnyxClient,
    {} as TelnyxKnowledgeStore,
  );
  return { service, posts };
}

/**
 * Answering-machine detection (AGENT-026) on `POST /texml/ai_calls/{id}`,
 * with the settings the assistant reference recommends for
 * `voicemail_detection`: detection on, run in the background, and the verdict
 * posted to the call's own callback.
 */
describe("Telnyx outbound agent call: answering-machine detection", () => {
  const RESULT_URL =
    "https://api.example.invalid/api/ai-voice-agents/webhooks/status/agent-call-1/rvc_token";

  it("asks for Regular detection in the background for Standard", async () => {
    const { service, posts } = serviceRecording();
    await service.startCall({
      ...REQUEST,
      machineDetection: { mode: "standard", resultCallbackUrl: RESULT_URL },
    });
    expect(posts[0]!.path).toBe("/texml/ai_calls/app-1");
    expect(posts[0]!.body).toMatchObject({
      MachineDetection: "Enable",
      AsyncAmd: true,
      DetectionMode: "Regular",
      AsyncAmdStatusCallback: RESULT_URL,
      AsyncAmdStatusCallbackMethod: "POST",
    });
  });

  it("asks for Premium detection for Premium", async () => {
    const { service, posts } = serviceRecording();
    await service.startCall({
      ...REQUEST,
      machineDetection: { mode: "premium", resultCallbackUrl: RESULT_URL },
    });
    expect(posts[0]!.body.DetectionMode).toBe("Premium");
  });

  it("sends no detection parameter at all on a call that did not ask for it", async () => {
    const { service, posts } = serviceRecording();
    await service.startCall(REQUEST);
    for (const field of [
      "MachineDetection",
      "AsyncAmd",
      "DetectionMode",
      "AsyncAmdStatusCallback",
      "AsyncAmdStatusCallbackMethod",
    ]) {
      expect(field in posts[0]!.body, field).toBe(false);
    }
  });

  it("keeps the voicemail reaction when a browser test opens the assistant", async () => {
    // Telnyx replaces `telephony_settings` whole: dropping the reaction here
    // would silently stop the agent handling voicemail.
    const voicemail_detection = {
      on_voicemail_detected: { action: "stop_assistant" },
    };
    const { service, posts } = serviceRecording({
      id: "assistant-1",
      telephony_settings: { time_limit_secs: 900, voicemail_detection },
    });
    await service.configureTestAccess("assistant-1", { enabled: true });
    expect(posts[0]!.body.telephony_settings).toEqual({
      time_limit_secs: 900,
      voicemail_detection,
      supports_unauthenticated_web_calls: true,
    });
  });

  it("treats closing an assistant that no longer exists as done", async () => {
    // The test-session sweep keeps a session open until the close succeeds;
    // a deleted assistant answered 404 to it forever.
    const posts: unknown[] = [];
    const notFound = Object.assign(new Error("Resource not found"), {
      getStatus: () => 404,
    });
    const service = new TelnyxVoiceAgentService(
      {
        get: vi.fn(async () => {
          throw notFound;
        }),
        post: vi.fn(async (path: string) => {
          posts.push(path);
          throw notFound;
        }),
      } as unknown as TelnyxClient,
      {} as TelnyxKnowledgeStore,
    );

    await service.configureTestAccess("assistant-gone", { enabled: false });
    expect(posts).toEqual([]);
    // Opening one is still an error: there is nothing to test.
    await expect(
      service.configureTestAccess("assistant-gone", { enabled: true }),
    ).rejects.toBe(notFound);
  });
});
