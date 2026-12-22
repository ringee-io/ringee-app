import { Injectable, Logger } from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import {
  CrmCallSync,
  CrmCallSyncRepository,
  CrmConnection,
  CrmOutboxEvent,
  CrmOutboxRepository,
  CrmProviderType,
} from "@ringee/database";
import type {
  CrmCallLogResult,
  CrmMeetingInput,
  CrmNoteInput,
  CrmRecordRef,
  CrmRecordingUploadInput,
  CrmTaskInput,
} from "@ringee/platform";
import { CrmError, CrmProviderRegistry } from "@ringee/platform";
import {
  CrmCallLogService,
  type CrmCallLogSnapshot,
} from "./crm-call-log.service";
import { CrmCompanySyncService } from "./crm-company-sync.service";
import { CrmConnectionService } from "./crm-connection.service";
import { CrmContactSyncService } from "./crm-contact-sync.service";

const MAX_OUTBOX_ATTEMPTS = 10;
const BASE_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 5 * 60 * 1000;

@Injectable()
export class CrmSyncService {
  private readonly logger = new Logger(CrmSyncService.name);

  constructor(
    private readonly registry: CrmProviderRegistry,
    private readonly connections: CrmConnectionService,
    private readonly outbox: CrmOutboxRepository,
    private readonly syncRepo: CrmCallSyncRepository,
    private readonly callLog: CrmCallLogService,
    private readonly contactSync: CrmContactSyncService,
    private readonly companySync: CrmCompanySyncService,
  ) {}

  /** Invoked only with an event already verified by a provider adapter. */
  async enqueueRecordRefreshes(
    provider: CrmProviderType,
    events: readonly ({
      eventId: string;
      externalAccountId: string;
      externalId: string;
    } & ({ recordType: "person" | "company" } | { boardId: string }))[],
  ): Promise<void> {
    if (!events.length) return;
    const accountIds = [
      ...new Set(events.map((event) => event.externalAccountId)),
    ];
    const connections = await this.connections.listActiveForAccounts(
      provider,
      accountIds,
    );
    await this.outbox.enqueueOnce(
      connections.flatMap((connection) =>
        events
          .filter(
            (event) => event.externalAccountId === connection.externalAccountId,
          )
          .flatMap((event) => {
            const metadata = connection.providerMetadata as {
              contactBoardId?: string;
              companyBoardId?: string;
            } | null;
            const recordType =
              "recordType" in event
                ? event.recordType
                : event.boardId === metadata?.contactBoardId
                  ? "person"
                  : event.boardId === metadata?.companyBoardId
                    ? "company"
                    : null;
            if (!recordType) return [];
            return [
              {
                connectionId: connection.id,
                provider,
                kind: "record.refresh",
                payload: {
                  externalId: event.externalId,
                  accountId: event.externalAccountId,
                  recordType,
                },
                dedupeKey: `record.refresh:${provider}:${connection.id}:${event.eventId}:${recordType}:${event.externalId}`,
              },
            ];
          }),
      ),
    );
  }

  async drain(batchSize = 20): Promise<number> {
    const events = await this.outbox.claimDueBatch(new Date(), batchSize);
    for (const event of events) {
      await this.processEvent(event);
    }
    return events.length;
  }

  private async processEvent(event: CrmOutboxEvent): Promise<void> {
    // Dry run: log the event kind and connection. The
    // event is settled so it is not retried into the provider later.
    if (apiConfiguration.CRM_DRY_RUN && event.kind !== "record.refresh") {
      this.logger.log(
        `[CRM_DRY_RUN] ${event.kind} for connection ${event.connectionId} skipped`,
      );
      await this.outbox.markSent(event.id);
      return;
    }
    try {
      switch (event.kind) {
        case "record.refresh":
          await this.processRecordRefresh(event);
          break;
        case "call.log":
          await this.processCallLog(event);
          break;
        case "note.sync":
        case "call.disposition":
          await this.processNoteSync(event);
          break;
        case "task.sync":
          await this.processTaskSync(event);
          break;
        case "meeting.sync":
          await this.processMeetingSync(event);
          break;
        case "recording.upload":
          await this.processRecordingUpload(event);
          break;
        default:
          this.logger.warn(`unknown outbox kind: ${event.kind}`);
          await this.outbox.markFailed(event.id, `unknown kind: ${event.kind}`);
      }
    } catch (err) {
      await this.handleFailure(event, err);
    }
  }

  private async processRecordRefresh(event: CrmOutboxEvent): Promise<void> {
    const payload = event.payload as {
      externalId: string;
      accountId: string;
      recordType: "person" | "company";
    };
    const connection =
      event.connectionId &&
      (await this.connections.findById(event.connectionId));
    if (
      !connection ||
      connection.status !== "active" ||
      connection.provider !== event.provider ||
      connection.externalAccountId !== payload.accountId
    ) {
      await this.outbox.markSent(event.id);
      return;
    }
    try {
      const sync =
        payload.recordType === "company" ? this.companySync : this.contactSync;
      await sync.syncFromCrm(connection, payload.externalId, {
        userId: connection.userId,
        organizationId: connection.organizationId,
      });
      await this.connections.touchLastSync(connection.id);
    } catch (error) {
      // The source record may have been deleted after the provider sent an update.
      if (!(error instanceof CrmError) || error.code !== "NOT_FOUND")
        throw error;
    }
    await this.outbox.markSent(event.id);
  }

  private async processCallLog(event: CrmOutboxEvent): Promise<void> {
    const payload = event.payload as { syncId?: string } | null;
    const syncId = payload?.syncId;
    if (!syncId) {
      await this.outbox.markFailed(event.id, "missing syncId in payload");
      return;
    }

    const sync = await this.syncRepo.findById(syncId);
    if (
      !sync ||
      sync.connectionId !== event.connectionId ||
      sync.provider !== event.provider
    ) {
      await this.outbox.markFailed(event.id, `sync ${syncId} not found`);
      return;
    }
    if (sync.status === "done") {
      await this.outbox.markSent(event.id);
      return;
    }
    if (sync.status === "needs_resolution") {
      await this.outbox.markFailed(event.id, "needs user resolution");
      return;
    }

    const connection = await this.connections.findById(sync.connectionId);
    if (
      !connection ||
      connection.status !== "active" ||
      connection.provider !== sync.provider
    ) {
      await this.outbox.markFailed(
        event.id,
        `connection ${sync.connectionId} not active`,
      );
      return;
    }

    const provider = this.registry.get(connection.provider);
    const claimed = await this.syncRepo.markInProgress(sync.id);
    const logInput = claimed.payloadSnapshot as unknown as CrmCallLogSnapshot;
    // Dates come back as strings from JSON.
    logInput.startedAt = new Date(logInput.startedAt);
    if (logInput.endedAt) logInput.endedAt = new Date(logInput.endedAt);

    let result: CrmCallLogResult;
    try {
      if (
        logInput.externalAccountId &&
        logInput.externalAccountId !== connection.externalAccountId
      ) {
        throw new CrmError("VALIDATION", false, "CRM call log account changed");
      }
      if (
        (await this.callLog.prepareForPush(connection, claimed, logInput)) ===
        "needs_resolution"
      ) {
        await this.outbox.markFailed(event.id, "needs user resolution");
        return;
      }
      result = await this.connections.runWithFreshCredentials(
        connection,
        (creds) => {
          if (creds.accountId !== connection.externalAccountId)
            throw new CrmError(
              "VALIDATION",
              false,
              "CRM call log account changed",
            );
          return provider.logCall(creds, logInput);
        },
      );

      // `result.record` is always the person/company the call was logged
      // against (even when the provider created it on the fly), so recording
      // and transcript follow-ups target the right record instead of a note id.
      await this.syncRepo.markDone(sync.id, {
        externalActivityId: result.activityId ?? null,
        externalRecordId: result.record.externalId,
        externalRecordType: result.record.externalType,
        externalAccountId: connection.externalAccountId,
        dispositionRevision:
          result.dispositionApplied === true
            ? logInput.dispositionRevision
            : undefined,
      });
    } catch (err) {
      await this.handleCallLogError(event, claimed, connection, err);
      return;
    }
    await this.connections
      .touchLastSync(connection.id)
      .catch((err: unknown) =>
        this.logger.warn(
          `CRM last sync update failed: ${this.describeError(err)}`,
        ),
      );
    await this.callLog.afterPush(connection, claimed, logInput, result);
    await this.outbox.markSent(event.id);
  }

  private async processNoteSync(event: CrmOutboxEvent): Promise<void> {
    const payload = event.payload as {
      recordId?: string;
      recordType?: string;
      callSyncId?: string;
      dispositionRevision?: string;
      title?: string;
      body?: string;
    } | null;
    if (
      !payload?.body ||
      (!payload.callSyncId &&
        (event.kind === "call.disposition" || !payload.recordId))
    ) {
      await this.outbox.markFailed(event.id, "missing recordId or body");
      return;
    }
    if (!event.connectionId) {
      await this.outbox.markFailed(event.id, "missing connectionId");
      return;
    }

    const connection = await this.connections.findById(event.connectionId);
    if (
      !connection ||
      connection.status !== "active" ||
      connection.provider !== event.provider
    ) {
      await this.outbox.markFailed(event.id, "connection not active");
      return;
    }

    let { recordId, recordType } = payload;
    let loggedAccountId: string | undefined;
    if (payload.callSyncId) {
      const sync = await this.syncRepo.findById(payload.callSyncId);
      if (
        !sync ||
        sync.id !== event.subjectId ||
        sync.connectionId !== connection.id ||
        sync.provider !== connection.provider
      ) {
        await this.outbox.markFailed(
          event.id,
          "call sync not found on connection",
        );
        return;
      }
      if (sync.status === "pending" || sync.status === "in_progress") {
        const afterCallLog = (sync.nextAttemptAt?.getTime() ?? 0) + 2000;
        await this.outbox.defer(
          event,
          new Date(Math.max(Date.now() + 30_000, afterCallLog)),
        );
        return;
      }
      const snapshot = sync.payloadSnapshot as unknown as CrmCallLogSnapshot;
      if (sync.status !== "done") {
        await this.outbox.markFailed(event.id, "CRM call log did not complete");
        return;
      }
      loggedAccountId = snapshot.loggedExternalAccountId;
      if (
        !loggedAccountId ||
        loggedAccountId !== connection.externalAccountId
      ) {
        await this.outbox.markFailed(
          event.id,
          "CRM call log account cannot be verified",
        );
        return;
      }
      if (
        payload.dispositionRevision &&
        snapshot.deliveredDispositionRevision === payload.dispositionRevision
      ) {
        await this.outbox.markSent(event.id);
        return;
      }
      recordId = sync.externalRecordId ?? undefined;
      recordType = sync.externalRecordType ?? undefined;
    }
    if (!recordId) {
      await this.outbox.markFailed(event.id, "missing CRM record for note");
      return;
    }

    const provider = this.registry.get(connection.provider);
    const noteInput: CrmNoteInput = {
      recordId,
      recordType: (recordType as "person" | "company") ?? "person",
      title: payload.title ?? "Note from Ringee",
      body: payload.body,
      idempotencyKey: event.dedupeKey,
    };

    await this.connections.runWithFreshCredentials(connection, (creds) => {
      if (loggedAccountId && creds.accountId !== loggedAccountId)
        throw new CrmError("VALIDATION", false, "CRM call log account changed");
      return provider.addNote(creds, noteInput);
    });

    await this.connections.touchLastSync(connection.id);
    await this.outbox.markSent(event.id);
  }

  private async processTaskSync(event: CrmOutboxEvent): Promise<void> {
    const payload = event.payload as {
      title?: string;
      body?: string | null;
      dueAt?: string | null;
      assigneeEmail?: string | null;
      linkedRecords?: CrmRecordRef[];
    } | null;
    if (!payload?.title) {
      await this.outbox.markFailed(event.id, "missing task title");
      return;
    }
    if (!event.connectionId) {
      await this.outbox.markFailed(event.id, "missing connectionId");
      return;
    }

    const connection = await this.connections.findById(event.connectionId);
    if (!connection || connection.status !== "active") {
      await this.outbox.markFailed(event.id, "connection not active");
      return;
    }

    const provider = this.registry.get(connection.provider);
    if (!provider.createTask) {
      await this.outbox.markFailed(
        event.id,
        `${connection.provider} does not support tasks`,
      );
      return;
    }

    const taskInput: CrmTaskInput = {
      title: payload.title,
      body: payload.body ?? null,
      dueAt: payload.dueAt ? new Date(payload.dueAt) : null,
      assigneeEmail: payload.assigneeEmail ?? null,
      linkedRecords: payload.linkedRecords ?? [],
      idempotencyKey: event.dedupeKey,
    };

    const createTask = provider.createTask.bind(provider);
    await this.connections.runWithFreshCredentials(connection, (creds) =>
      createTask(creds, taskInput),
    );

    await this.connections.touchLastSync(connection.id);
    await this.outbox.markSent(event.id);
  }

  private async processMeetingSync(event: CrmOutboxEvent): Promise<void> {
    const payload = event.payload as Record<string, unknown> | null;
    if (!payload?.ringeeMeetingId) {
      await this.outbox.markFailed(
        event.id,
        "missing ringeeMeetingId in payload",
      );
      return;
    }
    if (!event.connectionId) {
      await this.outbox.markFailed(event.id, "missing connectionId");
      return;
    }

    const connection = await this.connections.findById(event.connectionId);
    if (!connection || connection.status !== "active") {
      await this.outbox.markFailed(event.id, "connection not active");
      return;
    }

    const provider = this.registry.get(connection.provider);
    if (!provider.upsertMeeting) {
      await this.outbox.markFailed(
        event.id,
        `${connection.provider} does not support meetings`,
      );
      return;
    }

    // Rehydrate dates from JSON strings
    const meetingInput: CrmMeetingInput = {
      ...(payload as unknown as CrmMeetingInput),
      startAt: new Date(payload.startAt as string),
      endAt: new Date(payload.endAt as string),
    };

    const upsertMeeting = provider.upsertMeeting.bind(provider);
    await this.connections.runWithFreshCredentials(connection, (creds) =>
      upsertMeeting(creds, meetingInput),
    );

    await this.connections.touchLastSync(connection.id);
    await this.outbox.markSent(event.id);
  }

  private async processRecordingUpload(event: CrmOutboxEvent): Promise<void> {
    const payload = event.payload as Record<string, unknown> | null;
    if (!payload?.publicRecordingUrl || !payload?.fileName) {
      await this.outbox.markFailed(
        event.id,
        "missing publicRecordingUrl or fileName in payload",
      );
      return;
    }
    if (!event.connectionId) {
      await this.outbox.markFailed(event.id, "missing connectionId");
      return;
    }

    const connection = await this.connections.findById(event.connectionId);
    if (!connection || connection.status !== "active") {
      await this.outbox.markFailed(event.id, "connection not active");
      return;
    }

    const provider = this.registry.get(connection.provider);
    if (!provider.uploadRecording) {
      await this.outbox.markFailed(
        event.id,
        `${connection.provider} does not support recording upload`,
      );
      return;
    }

    // Download the recording binary from the public URL
    let fileBuffer: Buffer;
    try {
      const res = await fetch(payload.publicRecordingUrl as string);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const arrayBuffer = await res.arrayBuffer();
      fileBuffer = Buffer.from(arrayBuffer);
    } catch (err) {
      this.logger.warn(
        `recording_binary_unavailable: could not download recording for event=${event.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      await this.outbox.markFailed(event.id, "recording_binary_unavailable");
      return;
    }

    const linkedRecords = (payload.linkedRecords as CrmRecordRef[]) ?? [];
    const uploadInput: CrmRecordingUploadInput = {
      idempotencyKey: (payload.idempotencyKey as string) ?? "",
      recordingId: (payload.recordingId as string) ?? "",
      callId: (payload.callId as string) ?? "",
      fileName: payload.fileName as string,
      fileBuffer,
      fileMimeType: "audio/mpeg",
      fileSizeBytes: fileBuffer.length,
      linkedRecords,
    };

    const uploadRecording = provider.uploadRecording.bind(provider);
    await this.connections.runWithFreshCredentials(connection, (creds) =>
      uploadRecording(creds, uploadInput),
    );

    await this.connections.touchLastSync(connection.id);
    await this.outbox.markSent(event.id);
  }

  private async handleCallLogError(
    event: CrmOutboxEvent,
    sync: CrmCallSync,
    connection: CrmConnection,
    err: unknown,
  ): Promise<void> {
    if (err instanceof CrmError) {
      const message = this.describeError(err);
      if (err.code === "AUTH_REVOKED" || err.code === "AUTH_EXPIRED") {
        // AUTH_EXPIRED reaching here means runWithFreshCredentials already tried
        // a reactive refresh and it also failed — treat as terminal.
        await this.connections.markStatus(connection.id, "revoked", err.code);
        await this.syncRepo.markStatus(sync.id, "failed", message);
        await this.outbox.markFailed(event.id, message);
        return;
      }
      if (
        err.code === "VALIDATION" ||
        err.code === "CONFLICT" ||
        err.code === "NOT_FOUND"
      ) {
        await this.syncRepo.markStatus(sync.id, "failed", message);
        await this.outbox.markFailed(event.id, message);
        return;
      }
      if (err.retryable && event.attemptCount + 1 < MAX_OUTBOX_ATTEMPTS) {
        const nextAttemptAt = this.computeBackoff(
          event.attemptCount + 1,
          err.retryAfterMs,
        );
        await this.syncRepo.scheduleRetry(sync.id, nextAttemptAt, message);
        await this.outbox.scheduleRetry(event, nextAttemptAt, message);
        return;
      }
      await this.syncRepo.markStatus(sync.id, "failed", message);
      await this.outbox.markFailed(event.id, message);
      return;
    }

    const message = this.describeError(err);
    if (event.attemptCount + 1 < MAX_OUTBOX_ATTEMPTS) {
      const nextAttemptAt = this.computeBackoff(event.attemptCount + 1);
      await this.syncRepo.scheduleRetry(sync.id, nextAttemptAt, message);
      await this.outbox.scheduleRetry(event, nextAttemptAt, message);
      return;
    }
    await this.syncRepo.markStatus(sync.id, "failed", message);
    await this.outbox.markFailed(event.id, message);
  }

  private async handleFailure(
    event: CrmOutboxEvent,
    err: unknown,
  ): Promise<void> {
    const message = this.describeError(err);
    this.logger.error(
      `outbox event ${event.id} (kind=${event.kind}, connection=${event.connectionId}) failed: ${message}`,
    );

    if (err instanceof CrmError && !err.retryable) {
      await this.outbox.markFailed(event.id, message);
      return;
    }

    if (event.attemptCount + 1 < MAX_OUTBOX_ATTEMPTS) {
      const retryAfterMs =
        err instanceof CrmError ? err.retryAfterMs : undefined;
      await this.outbox.scheduleRetry(
        event,
        this.computeBackoff(event.attemptCount + 1, retryAfterMs),
        message,
      );
    } else {
      await this.outbox.markFailed(event.id, message);
    }
  }

  /**
   * Human-readable error string that PRESERVES the provider's response body.
   * Attio (and the other CRMs) return the real reason for a 4xx/5xx in the JSON
   * body; `CrmError.message` alone is just "server 500" / "validation error", so
   * the body is what actually explains why a note/meeting was rejected. Without
   * this the failure is undiagnosable from the logs or the stored `lastError`.
   */
  private describeError(err: unknown): string {
    if (err instanceof CrmError) {
      const details = this.stringifyDetails(err.providerDetails);
      return details
        ? `${err.code}: ${err.message} — ${details}`
        : `${err.code}: ${err.message}`;
    }
    return err instanceof Error ? err.message : String(err);
  }

  private stringifyDetails(details: unknown): string | null {
    if (details == null) return null;
    let s: string;
    try {
      s = typeof details === "string" ? details : JSON.stringify(details);
    } catch {
      return null;
    }
    if (!s) return null;
    return s.length > 800 ? `${s.slice(0, 800)}…` : s;
  }

  private computeBackoff(attempt: number, retryAfterMs?: number): Date {
    if (retryAfterMs && retryAfterMs > 0) {
      return new Date(Date.now() + retryAfterMs);
    }
    const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (attempt - 1));
    const jitter = Math.floor(Math.random() * exp * 0.25);
    return new Date(Date.now() + exp + jitter);
  }
}
