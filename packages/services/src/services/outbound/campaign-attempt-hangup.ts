import type { Call, CallAttemptRepository } from "@ringee/database";

export type CampaignLegCall = Pick<
  Call,
  "id" | "userId" | "answeredAt" | "endedAt" | "hangupCause"
>;

export async function recordCampaignAttemptHangup(
  attemptRepo: CallAttemptRepository,
  attemptId: string,
  call: Omit<CampaignLegCall, "userId">,
) {
  const endedHere = await attemptRepo.markEndedIf(attemptId, {
    callId: call.id,
    endedAt: call.endedAt ?? undefined,
  });
  const end = call.endedAt ?? new Date();
  const talkSec = call.answeredAt
    ? Math.max(
        0,
        Math.round((end.getTime() - call.answeredAt.getTime()) / 1000),
      )
    : 0;
  // The first hangup records the metrics even if a disposition ended the attempt.
  const firstMetrics = await attemptRepo.recordCallMetricsOnce(
    attemptId,
    call.id,
    { durationSec: talkSec, hangupCause: call.hangupCause ?? null },
  );
  return { endedHere, talkToAdd: firstMetrics ? talkSec : 0 };
}
