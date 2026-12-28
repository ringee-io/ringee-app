import { Injectable, Logger } from "@nestjs/common";
import {
  WorkflowExecutionAlreadyStartedError,
  WorkflowIdConflictPolicy,
  WorkflowIdReusePolicy,
} from "@temporalio/client";
import { apiConfiguration } from "@ringee/configuration";
import { TemporalClientService } from "./temporal-client.service";
import {
  ProcessCallRecordingInput,
  ReviewDemoRequestInput,
  TranscribeRecordingInput,
  WORKFLOW_NAMES,
  WorkflowName,
} from "./contracts";

/**
 * Reaching a run that waits for its delay is all this signal is for: Temporal
 * then starts it at once. No workflow handles it.
 */
const START_NOW_SIGNAL = "startNow";

interface WorkflowTiming {
  /** Hold the run back this long. */
  delayMs?: number;
  /** Start now, bringing forward a run that is being held back. */
  now?: boolean;
}

/**
 * Durable replacement for the old fire-and-forget Redis pub/sub WorkerService.
 * Starting a workflow persists it on the Temporal server before returning, so
 * jobs survive orchestrator downtime and execute when workers come back.
 *
 * Deterministic workflowIds dedupe webhook redeliveries:
 * - a redelivery while the workflow runs attaches to the existing run
 *   (USE_EXISTING conflict policy),
 * - a redelivery after success is rejected (ALLOW_DUPLICATE_FAILED_ONLY),
 * - a redelivery after a final failure starts a fresh attempt.
 */
@Injectable()
export class OrchestratorService {
  private readonly logger = new Logger(OrchestratorService.name);

  constructor(private readonly temporalClient: TemporalClientService) {}

  async processCallRecording(data: ProcessCallRecordingInput): Promise<string> {
    return this.startWorkflow(
      WORKFLOW_NAMES.processCallRecording,
      `recording:${data.callControlId}:${data.recording.recordingEndedAt}`,
      [data],
    );
  }

  /**
   * Enqueue transcription of a finished call's recording. `manual`
   * distinguishes a user-triggered "Retranscribe from recording" (always runs,
   * unique workflowId) from the automatic path (deduped per call).
   */
  async processTranscribeRecording(
    data: TranscribeRecordingInput,
  ): Promise<string> {
    const workflowId = data.manual
      ? `transcribe:${data.callId}:manual:${Date.now()}`
      : `transcribe:${data.callId}`;
    return this.startWorkflow(WORKFLOW_NAMES.transcribeRecording, workflowId, [
      data,
    ]);
  }

  /**
   * Have the worker look at a demo request after `delayMs`, in case the API
   * stops in the middle of its review (LIFE-004). A request has one run, so the
   * worker never reviews it twice at once; `reviewDemoRequest` brings this one
   * forward.
   */
  async revisitDemoRequest(
    demoRequestId: string,
    delayMs: number,
  ): Promise<string> {
    return this.startDemoRequestReview(demoRequestId, { delayMs });
  }

  /**
   * Finish a demo request's review in the worker now, when the API could not
   * (LIFE-004): the run `revisitDemoRequest` left waiting, or a new one.
   */
  async reviewDemoRequest(demoRequestId: string): Promise<string> {
    return this.startDemoRequestReview(demoRequestId, { now: true });
  }

  private startDemoRequestReview(
    demoRequestId: string,
    timing: WorkflowTiming,
  ): Promise<string> {
    const input: ReviewDemoRequestInput = { demoRequestId };
    return this.startWorkflow(
      WORKFLOW_NAMES.reviewDemoRequest,
      `demo-request-review:${demoRequestId}`,
      [input],
      timing,
    );
  }

  /**
   * Kick an immediate CRM outbox drain — the same workflow the 60s Temporal
   * Schedule runs, started on demand so a just-enqueued call-log note reaches
   * the CRM right away instead of waiting for the next tick. The workflowId is
   * unique per trigger; concurrent drains are safe (claimDueBatch leases rows).
   */
  async triggerCrmDrain(hint: string): Promise<string> {
    return this.startWorkflow(
      WORKFLOW_NAMES.crmDrain,
      `crm-drain:${hint}:${Date.now()}`,
      [],
    );
  }

  /**
   * Wake the dispatch queue's pump right away — the workflow the 15s Schedule
   * runs, started on demand so a call that had to wait for capacity is picked up
   * the moment it is enqueued. Concurrent pumps are safe: every claim is a
   * lease and every grant comes from the one shared clock.
   */
  async triggerDispatchQueue(hint: string): Promise<string> {
    return this.startWorkflow(
      WORKFLOW_NAMES.dispatchQueue,
      `dispatch-queue:${hint}:${Date.now()}`,
      [],
    );
  }

  private async startWorkflow(
    workflowType: WorkflowName,
    workflowId: string,
    args: unknown[],
    timing: WorkflowTiming = {},
  ): Promise<string> {
    const client = await this.temporalClient.getClient();
    const options = {
      workflowId,
      taskQueue: apiConfiguration.TEMPORAL_TASK_QUEUE,
      args,
      workflowIdReusePolicy: WorkflowIdReusePolicy.ALLOW_DUPLICATE_FAILED_ONLY,
      workflowIdConflictPolicy: WorkflowIdConflictPolicy.USE_EXISTING,
    };
    try {
      const handle = timing.now
        ? await client.workflow.signalWithStart(workflowType, {
            ...options,
            signal: START_NOW_SIGNAL,
            signalArgs: [],
          })
        : await client.workflow.start(workflowType, {
            ...options,
            startDelay: timing.delayMs,
          });
      this.logger.debug(
        `Workflow started: ${workflowType} - ID: ${handle.workflowId}`,
      );
      return handle.workflowId;
    } catch (error) {
      if (error instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.debug(
          `Workflow deduped (already completed): ${workflowType} - ID: ${workflowId}`,
        );
        return workflowId;
      }
      this.logger.error(`Error starting workflow ${workflowType}:`, error);
      throw error;
    }
  }
}
