import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { createHash } from "crypto";
import {
  Call,
  CallOutcome,
  CallRepository,
  ContactRepository,
  CrmCallSync,
  CrmCallSyncRepository,
  CrmConnection,
  CrmOutboxRepository,
  NumberPurchasedRepository,
  type Prisma,
  UserRepository,
} from "@ringee/database";
import type { CrmCallLogInput, CrmCallLogResult } from "@ringee/platform";
import {
  normalizePhoneE164,
  OrchestratorService,
  OwnershipContext,
} from "@ringee/platform";
import { CrmConnectionService } from "./crm-connection.service";
import { CrmMatchingService } from "./crm-matching.service";
import { CrmMemberLinkService } from "./crm-member-link.service";
import { crmPersonDetails } from "./crm-person";
import { CrmRecordingUploadService } from "./crm-recording-upload.service";

const MIN_DURATION_SECONDS = 3;

export type CrmCallLogSnapshot = CrmCallLogInput & {
  matchPendingPhone?: string | null;
  dispositionRevision?: string;
  deliveredDispositionRevision?: string | null;
  externalAccountId?: string;
  loggedExternalAccountId?: string;
};

function outcomeLabel(outcome?: CallOutcome | null): string | null {
  if (!outcome) return null;
  return outcome.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function dispositionNote(
  call: Call,
  label: string | null,
  meetingUrl: string | null | undefined,
) {
  const body = [
    label && `**Outcome:** ${label}`,
    call.dispositionName && `**Disposition:** ${call.dispositionName}`,
    call.outcomeNote?.trim() && `**Notes**\n${call.outcomeNote.trim()}`,
    meetingUrl && `[Join meeting](${meetingUrl})`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return {
    body,
    revision: body
      ? createHash("sha256")
          .update(`${call.outcomeRevision ?? 0}\n${body}`)
          .digest("hex")
      : undefined,
  };
}

/**
 * Turn a raw Call from/to value into a displayable E.164 number, or null.
 * WebRTC legs report SIP URIs — "sip:+1809...@sip.telnyx.com" (number
 * recoverable) or "sip:gencredXYZ@..." (browser credential, NOT a number) —
 * and Attio renders such values as an empty label, which is how "From:/To:"
 * showed up blank in the note. Credential usernames must never leak.
 */
function displayPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const sipUser = trimmed.match(/^sips?:([^@;]+)/i);
  const candidate = sipUser ? sipUser[1] : trimmed;
  if (!/^\+?[\d\s().-]+$/.test(candidate)) return null;
  return normalizePhoneE164(candidate);
}

@Injectable()
export class CrmCallLogService {
  private readonly logger = new Logger(CrmCallLogService.name);

  constructor(
    private readonly connections: CrmConnectionService,
    private readonly matching: CrmMatchingService,
    private readonly syncRepo: CrmCallSyncRepository,
    private readonly outbox: CrmOutboxRepository,
    private readonly contactRepo: ContactRepository,
    private readonly callRepo: CallRepository,
    private readonly userRepo: UserRepository,
    private readonly numberRepo: NumberPurchasedRepository,
    private readonly orchestrator: OrchestratorService,
    private readonly memberLinks: CrmMemberLinkService,
    private readonly recordingUpload: CrmRecordingUploadService,
  ) {}

  /**
   * Brings a call log up to date right before it is pushed, since its
   * snapshot can be minutes old (answered calls wait for the outcome):
   * - its owner is the CRM user the call's member is linked to now;
   * - a person linked to the number since — the meeting booked on this call
   *   creates one — is logged against rather than created a second time.
   */
  async prepareForPush(
    connection: CrmConnection,
    sync: CrmCallSync,
    input: CrmCallLogSnapshot,
  ): Promise<void | "needs_resolution"> {
    const call = await this.callRepo.findById(sync.callId).catch(() => null);
    input.ownerExternalId = await this.memberLinks.resolveCrmMemberId(
      connection,
      call?.userId,
    );

    const phoneE164 = input.needsPersonCreation?.phoneE164;
    if (input.linkedRecords.length > 0 || !phoneE164) return;
    let link;
    if (input.matchPendingPhone) {
      const match = await this.matching.resolveByPhone(
        connection,
        input.matchPendingPhone,
        call?.contactId,
      );
      if (!match.link && match.candidates.length > 1) {
        await this.syncRepo.markStatus(
          sync.id,
          "needs_resolution",
          `${match.candidates.length} candidates — user must pick one`,
        );
        return "needs_resolution";
      }
      link = match.link;
    } else {
      link = await this.matching
        .findLinkByPhone(connection, phoneE164)
        .catch(() => null);
    }
    if (link) {
      input.linkedRecords = [
        { externalId: link.externalId, externalType: link.externalType },
      ];
    }
  }

  /**
   * After a call log reached the CRM: links the person it had to find or
   * create to the number, then sends the call's recording to them — it was
   * usually processed before that person existed. Best-effort: the call is
   * already logged, and a failure here must not mark it failed.
   */
  async afterPush(
    connection: CrmConnection,
    sync: CrmCallSync,
    input: CrmCallLogInput,
    result: CrmCallLogResult,
  ): Promise<void> {
    try {
      const call = await this.callRepo.findById(sync.callId);
      if (!call) return;
      const phoneE164 = input.needsPersonCreation?.phoneE164;
      if (input.linkedRecords.length === 0 && phoneE164) {
        // A link that cannot be saved must not hold the recording back.
        await this.matching
          .rememberLoggedRecord(connection, {
            record: result.record,
            phoneE164,
            contactId: call.contactId ?? null,
          })
          .catch((err: unknown) =>
            this.logger.warn(
              `linking the record of call log ${sync.id} on connection ${connection.id} failed: ${
                err instanceof Error ? err.message : String(err)
              }`,
            ),
          );
      }
      await this.recordingUpload.enqueueForLoggedCall(
        call,
        connection,
        result.record,
      );
    } catch (err) {
      this.logger.warn(
        `follow-up of call log ${sync.id} on connection ${connection.id} failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Resolve the note's From/To display numbers. Falls back to the presented
   * caller ID (outbound `from`, via the Call's callerId link) and the Ringee
   * contact's phone when the raw Call values aren't real numbers (SIP legs).
   */
  private async resolveDisplayNumbers(
    call: Call,
    direction: "inbound" | "outbound",
    contactPhone: string | null | undefined,
  ): Promise<{ from: string | null; to: string | null }> {
    let from = displayPhone(call.fromNumber);
    let to = displayPhone(call.toNumber);
    const counterpart = displayPhone(contactPhone);

    if (direction === "outbound") {
      to = to ?? counterpart;
      if (!from && call.callerIdId) {
        const number = await this.numberRepo
          .findById(call.callerIdId)
          .catch(() => null);
        from = displayPhone(number?.phoneNumber);
      }
    } else {
      from = from ?? counterpart;
    }
    return { from, to };
  }

  async handleCallCompleted(call: Call): Promise<void> {
    try {
      // Answered calls from a dialer UI hold their note at hangup: only the
      // sync snapshot is prepared, and the push happens exclusively when the
      // user saves an outcome / skips / closes (enqueueOutcomeUpdate) — there
      // is NO timed fallback. Calls that never get that request push straight
      // from the hangup webhook: unanswered attempts, desk phones and the
      // embedded SDK, whose API has no post-call outcome request.
      const holdForDisposition =
        call.answeredAt != null &&
        call.source !== "sip_device" &&
        call.source !== "sdk";
      await this.enqueueCallLog(call, { holdForDisposition });
    } catch (err) {
      this.logger.error(
        `crm call-log failed to enqueue for call=${call.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Start an on-demand Temporal crmDrain so the just-enqueued outbox events
   * push to the CRM now instead of on the next 60s schedule tick. Best-effort:
   * if Temporal is unreachable the scheduled drain still picks the events up.
   */
  private triggerImmediateDrain(callId: string): void {
    void this.orchestrator
      .triggerCrmDrain(`call:${callId}`)
      .catch((err: Error) =>
        this.logger.warn(
          `could not trigger immediate crm drain for call=${callId}: ${err.message}`,
        ),
      );
  }

  /** Best-effort display name of the agent who placed/received the call. */
  private async resolveAgentName(
    userId: string | null,
  ): Promise<string | null> {
    if (!userId) return null;
    try {
      const user = await this.userRepo.findById(userId);
      if (!user) return null;
      const name = [user.firstName, user.lastName]
        .filter(Boolean)
        .join(" ")
        .trim();
      return name || null;
    } catch {
      return null;
    }
  }

  async enqueueCallLog(
    call: Call,
    opts: {
      meetingUrl?: string | null;
      /**
       * Prepare the sync snapshot but do NOT enqueue the outbox push — the
       * user's post-call request (save/skip/close, campaign dispose) fires it
       * via enqueueOutcomeUpdate. Recording/transcript folds keep working
       * against the prepared snapshot in the meantime.
       */
      holdForDisposition?: boolean;
      /**
       * Human label for the disposition when the Call has no CallOutcome —
       * campaign dispositions can use custom codes outside the enum.
       */
      fallbackOutcomeLabel?: string | null;
    } = {},
  ): Promise<CrmCallSync[]> {
    if (!call.userId) return [];
    // Skip only trivially-short *answered* calls with no disposition (accidental
    // connects). Always log unanswered attempts (no answer / voicemail / etc.)
    // and anything the agent dispositioned — those belong in the CRM.
    const answered = call.answeredAt != null;
    const durationSeconds = call.durationSeconds ?? 0;
    const hasOutcome =
      call.outcome != null ||
      call.dispositionName != null ||
      !!opts.fallbackOutcomeLabel;
    if (answered && durationSeconds < MIN_DURATION_SECONDS && !hasOutcome) {
      return [];
    }

    const agentName = await this.resolveAgentName(call.userId);

    const ctx: OwnershipContext = {
      userId: call.userId,
      organizationId: call.organizationId ?? null,
    };

    const connections = await this.connections.listActive(ctx);
    if (connections.length === 0) return [];

    const direction: "inbound" | "outbound" = ["inbound", "incoming"].includes(
      call.direction ?? "",
    )
      ? "inbound"
      : "outbound";

    const counterpartPhone =
      direction === "outbound" ? call.toNumber : call.fromNumber;

    let enqueuedNow = false;
    const syncs: CrmCallSync[] = [];

    // If Ringee already has a contact for this call, propagate its
    // name/email to the CRM so the partner gets created with real data
    // instead of just the phone number.
    const ringeeContact = call.contactId
      ? await this.contactRepo.findById(call.contactId).catch(() => null)
      : null;

    const { from, to } = await this.resolveDisplayNumbers(
      call,
      direction,
      ringeeContact?.phoneNumber,
    );
    const label =
      outcomeLabel(call.outcome) ?? opts.fallbackOutcomeLabel ?? null;
    const { revision } = dispositionNote(call, label, opts.meetingUrl);

    for (const connection of connections) {
      // A failed lookup leaves work for the outbox. Never interpret it as a
      // successful search with no results.
      const matchResult = await this.matching
        .resolveByPhone(connection, counterpartPhone, call.contactId)
        .catch(() => null);
      const matchPendingPhone = matchResult
        ? null
        : normalizePhoneE164(counterpartPhone);

      const linkedRecords = matchResult?.link
        ? [
            {
              externalId: matchResult.link.externalId,
              externalType: matchResult.link.externalType,
            },
          ]
        : [];

      const phone = matchResult?.phoneE164 ?? matchPendingPhone;
      const needsPersonCreation =
        linkedRecords.length === 0 && phone
          ? crmPersonDetails(ringeeContact, phone)
          : null;

      const idempotencyKey = createHash("sha1")
        .update(`${connection.id}|${call.id}|v1`)
        .digest("hex");

      const payload: CrmCallLogSnapshot = {
        idempotencyKey,
        ringeeCallId: call.id,
        externalAccountId: connection.externalAccountId,
        direction,
        from,
        to,
        startedAt: call.startedAt ?? call.createdAt,
        endedAt: call.endedAt ?? null,
        durationSeconds: call.durationSeconds ?? null,
        answered,
        outcome: call.outcome ?? null,
        outcomeLabel: label,
        dispositionName: call.dispositionName ?? null,
        notes: call.outcomeNote ?? null,
        recordingUrl: null,
        transcript: null,
        transcriptUrl: null,
        summary: null,
        insights: null,
        agentName: agentName ?? null,
        agentEmail: null,
        meetingUrl: opts.meetingUrl ?? null,
        linkedRecords,
        needsPersonCreation,
        ...(matchPendingPhone ? { matchPendingPhone } : {}),
        ...(revision ? { dispositionRevision: revision } : {}),
      };

      const sync = await this.syncRepo.upsertPending({
        connectionId: connection.id,
        provider: connection.provider,
        callId: call.id,
        idempotencyKey,
        payload: payload as unknown as Record<string, unknown>,
        needsResolution:
          matchResult && !matchResult.link && matchResult.candidates.length > 1
            ? `${matchResult.candidates.length} candidates — user must pick one`
            : undefined,
      });
      syncs.push(sync);

      // Held notes only get their outbox event from the user's post-call
      // request (enqueueOutcomeUpdate) — never from the hangup webhook.
      if (opts.holdForDisposition || sync.status !== "pending") continue;

      await this.outbox.enqueue({
        connectionId: connection.id,
        provider: connection.provider,
        kind: "call.log",
        subjectId: sync.id,
        payload: { syncId: sync.id } as Record<string, unknown>,
        dedupeKey: `call.log:${connection.id}:${call.id}:v1`,
      });
      enqueuedNow = true;
    }

    // Due-now events (unanswered hangups, dispositions with no prior sync)
    // shouldn't wait for the next scheduled drain tick.
    if (enqueuedNow) this.triggerImmediateDrain(call.id);
    return syncs;
  }

  /**
   * Fold the finalized disposition (outcome, notes, duration, agent) into the
   * call-log note and push it to the CRM immediately — this fires the moment
   * the user saves an outcome OR skips/closes the post-call view (and when a
   * campaign disposition is submitted). Mirrors {@link enqueueRecordingNote}:
   * - pending/failed sync → refresh the snapshot and enqueue due now;
   * - sending or already-synced note → enqueue a compact follow-up;
   * - no sync yet → enqueue the log now with the finalized call.
   * Every path ends by kicking an on-demand Temporal crmDrain, so the note
   * lands in the CRM within seconds instead of on the next schedule tick.
   * Safe to call more than once (idempotency + dedupe keys).
   */
  async enqueueOutcomeUpdate(
    callId: string,
    opts: {
      meetingUrl?: string | null;
      /** Disposition label used when the Call has no CallOutcome (custom campaign codes). */
      fallbackOutcomeLabel?: string | null;
    } = {},
  ): Promise<void> {
    const call = await this.callRepo.findById(callId).catch(() => null);
    if (!call) return;
    const meetingUrl = opts.meetingUrl?.trim() || null;
    const label =
      outcomeLabel(call.outcome) ?? opts.fallbackOutcomeLabel ?? null;
    const { body, revision } = dispositionNote(call, label, meetingUrl);

    const existing = await this.syncRepo.listByCall(callId);
    // If a hangup inserted a snapshot after listByCall, merge into that row
    // through the same disposition path before releasing it for export.
    const syncs = existing.length
      ? existing
      : await this.enqueueCallLog(call, {
          holdForDisposition: true,
          meetingUrl,
          fallbackOutcomeLabel: opts.fallbackOutcomeLabel,
        });
    if (!syncs.length) return;

    const agentName = await this.resolveAgentName(call.userId);

    // Re-resolve the display numbers so snapshots that froze a raw SIP URI
    // (WebRTC legs) get the clean E.164 values before the note goes out.
    const direction: "inbound" | "outbound" = ["inbound", "incoming"].includes(
      call.direction ?? "",
    )
      ? "inbound"
      : "outbound";
    const contact = call.contactId
      ? await this.contactRepo.findById(call.contactId).catch(() => null)
      : null;
    const { from, to } = await this.resolveDisplayNumbers(
      call,
      direction,
      contact?.phoneNumber,
    );

    for (const sync of syncs) {
      if (sync.status === "skipped") continue;
      const current = sync.payloadSnapshot as unknown as CrmCallLogSnapshot;
      const updated = await this.syncRepo.mergeSnapshot(
        sync.id,
        {
          from,
          to,
          outcome: call.outcome ?? null,
          outcomeLabel: label,
          dispositionName: call.dispositionName ?? null,
          answered: call.answeredAt != null,
          ...(call.outcomeNote != null ? { notes: call.outcomeNote } : {}),
          ...(call.durationSeconds != null
            ? { durationSeconds: call.durationSeconds }
            : {}),
          ...(call.endedAt ? { endedAt: call.endedAt } : {}),
          ...(agentName && !current.agentName ? { agentName } : {}),
          ...(meetingUrl ? { meetingUrl } : {}),
          ...(revision ? { dispositionRevision: revision } : {}),
        },
        ["pending", "failed", "needs_resolution", "in_progress"],
        {
          afterMerge: async (merged, tx) => {
            if (merged.status === "pending" || merged.status === "failed") {
              // Release the held call with the disposition in its snapshot.
              await this.outbox.enqueue(
                {
                  connectionId: sync.connectionId,
                  provider: sync.provider,
                  kind: "call.log",
                  subjectId: sync.id,
                  payload: { syncId: sync.id },
                  dedupeKey: `call.log:${sync.connectionId}:${sync.callId}:v1`,
                  nextAttemptAt: new Date(),
                },
                tx,
              );
            } else if (merged.status === "in_progress" && revision) {
              // Commit the follow-up together with the snapshot. The worker
              // may already be sending an earlier version of the call.
              await this.enqueueDispositionNote(sync, body, revision, tx);
            }
          },
        },
      );
      if (
        !updated &&
        revision &&
        current.deliveredDispositionRevision !== revision
      ) {
        await this.enqueueDispositionNote(sync, body, revision);
      }
    }

    this.triggerImmediateDrain(callId);
  }

  private async enqueueDispositionNote(
    sync: CrmCallSync,
    body: string,
    revision: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    await this.outbox.enqueue(
      {
        connectionId: sync.connectionId,
        provider: sync.provider,
        kind: "call.disposition",
        subjectId: sync.id,
        payload: {
          callSyncId: sync.id,
          title: "Call Disposition",
          body,
          dispositionRevision: revision,
        },
        dedupeKey: `note.sync:${sync.connectionId}:${sync.callId}:disposition:${revision}`,
      },
      tx,
    );
  }

  async manualRetry(ctx: OwnershipContext, syncId: string): Promise<void> {
    const sync = await this.syncRepo.findById(syncId);
    if (!sync) return;
    // A sync is retried only by a workspace that owns its CRM connection.
    const connection = await this.connections.findById(sync.connectionId);
    if (!connection) throw new NotFoundException("sync not found");
    await this.connections.assertAccess(ctx, connection);
    // Only a call that has not reached the CRM goes back to pending. Once it
    // has, its outbox event is settled and nothing would complete it again, so
    // every later disposition would keep waiting for it.
    await this.syncRepo.mergeSnapshot(
      sync.id,
      {},
      ["pending", "failed", "needs_resolution"],
      {
        nextStatus: "pending",
        afterMerge: async (_merged, tx) => {
          await this.outbox.enqueue(
            {
              connectionId: sync.connectionId,
              provider: sync.provider,
              kind: "call.log",
              subjectId: sync.id,
              payload: { syncId: sync.id },
              dedupeKey: `call.log:${sync.connectionId}:${sync.callId}:v1`,
              nextAttemptAt: new Date(),
            },
            tx,
          );
        },
      },
    );
  }

  async enqueueRecordingNote(
    callId: string,
    recordingUrl: string,
  ): Promise<void> {
    const syncs = await this.syncRepo.listByCall(callId);
    if (!syncs || syncs.length === 0) return;

    for (const sync of syncs) {
      if (
        sync.status === "pending" ||
        sync.status === "needs_resolution" ||
        sync.status === "failed"
      ) {
        await this.syncRepo.mergeSnapshot(sync.id, { recordingUrl }, [
          "pending",
          "needs_resolution",
          "failed",
        ]);
        continue;
      }

      if (!sync.externalRecordId) continue; // If an active operation is midway or lacks it

      // We enqueue a note.sync for the given record
      await this.outbox.enqueue({
        connectionId: sync.connectionId,
        provider: sync.provider,
        kind: "note.sync",
        subjectId: sync.id,
        payload: {
          recordId: sync.externalRecordId,
          recordType: sync.externalRecordType,
          title: "Call Recording Link",
          body: `Recording link for call: ${recordingUrl}`,
        } as Record<string, unknown>,
        dedupeKey: `note.sync:${sync.connectionId}:${callId}:recording:v1`,
      });
    }
  }

  /**
   * Attach a call's transcript to the CRM record. Transcription finishes
   * asynchronously (after the recording is processed), so this runs separately
   * from the initial call log:
   * - if the call.log is still pending, fold the transcript into its payload so
   *   the single note carries it;
   * - if the call.log already synced, push the transcript as its own note.
   * Mirrors {@link enqueueRecordingNote}; safe to call more than once (the
   * note.sync is dedupe-keyed).
   */
  async enqueueTranscriptSync(
    callId: string,
    opts: { transcript?: string | null; transcriptUrl?: string | null },
  ): Promise<void> {
    const transcript = opts.transcript?.trim() || null;
    const transcriptUrl = opts.transcriptUrl?.trim() || null;
    if (!transcript && !transcriptUrl) return;

    const syncs = await this.syncRepo.listByCall(callId);
    if (!syncs || syncs.length === 0) return;

    for (const sync of syncs) {
      if (
        sync.status === "pending" ||
        sync.status === "needs_resolution" ||
        sync.status === "failed"
      ) {
        await this.syncRepo.mergeSnapshot(
          sync.id,
          {
            ...(transcript ? { transcript } : {}),
            ...(transcriptUrl ? { transcriptUrl } : {}),
          },
          ["pending", "needs_resolution", "failed"],
        );
        continue;
      }

      // Only the terminal, successfully-linked syncs can receive a follow-up
      // note; skip in-progress ones (drain will pick the payload up if pending).
      if (sync.status !== "done" || !sync.externalRecordId) continue;

      const body = transcript
        ? transcriptUrl
          ? `[View transcript](${transcriptUrl})\n\n${transcript}`
          : transcript
        : `[View transcript](${transcriptUrl})`;

      await this.outbox.enqueue({
        connectionId: sync.connectionId,
        provider: sync.provider,
        kind: "note.sync",
        subjectId: sync.id,
        payload: {
          recordId: sync.externalRecordId,
          recordType: sync.externalRecordType,
          title: "Call Transcript",
          body,
        } as Record<string, unknown>,
        dedupeKey: `note.sync:${sync.connectionId}:${callId}:transcript:v1`,
      });
    }
  }
}
