import { Logger, type INestApplicationContext } from "@nestjs/common";
import {
  AgentSessionService,
  CallbackService,
  CallerIdRotationService,
  CrmBulkSyncService,
  CrmSyncService,
  CustomIntegrationDeliveryService,
  DemoRequestReviewService,
  DispatchMaintenanceService,
  DispatchQueueService,
  EnrichmentDrainService,
  McpUsageService,
  MeetingEmailService,
  MeetingService,
  MeetingReminderCallService,
  NumberPurchasedService,
  PipelineRunService,
  ProductAnalyticsService,
  RecordingProcessingService,
  ReminderService,
  RetryEngine,
  StaleCallSweeperService,
  VoiceAgentBillingService,
  LeadQualificationService,
  QualificationCampaignService,
  VoiceAgentService,
  VoiceAgentTestSessionService,
  TranscriptionService,
} from "@ringee/services";
import { CampaignLeadRepository, CampaignRepository } from "@ringee/database";
import type {
  EscalateDemoRequestInput,
  ProcessCallRecordingInput,
  ReviewDemoRequestInput,
  TranscribeRecordingInput,
} from "@ringee/platform";

const CRM_DRAIN_BATCH_SIZE = 25;
const ENRICHMENT_DRAIN_BATCH_SIZE = 25;
/** How long one pass of the dispatch pump may run (CPS-006); the activity allows 3 minutes. */
const DISPATCH_PASS_BUDGET_MS = 55_000;
const CUSTOM_INTEGRATIONS_DRAIN_BATCH_SIZE = 100;

/**
 * Builds the Temporal activities object, closing over services resolved from
 * the NestJS application context. Activities run in the normal Node runtime
 * (no determinism constraints) — all durability/retry semantics come from the
 * workflows that invoke them.
 */
export function createActivities(app: INestApplicationContext) {
  const logger = new Logger("TemporalActivities");

  const recordingProcessor = app.get(RecordingProcessingService);
  const transcriptionService = app.get(TranscriptionService);
  const retryEngine = app.get(RetryEngine);
  const callbackService = app.get(CallbackService);
  const agentSessionService = app.get(AgentSessionService);
  const campaignRepo = app.get(CampaignRepository);
  const campaignLeadRepo = app.get(CampaignLeadRepository);
  const crmSyncService = app.get(CrmSyncService);
  const crmBulkSyncService = app.get(CrmBulkSyncService);
  const enrichmentDrainService = app.get(EnrichmentDrainService);
  const reminderService = app.get(ReminderService);
  const reminderCalls = app.get(MeetingReminderCallService);
  const meetingEmails = app.get(MeetingEmailService);
  const meetings = app.get(MeetingService);
  const customIntegrationsDelivery = app.get(CustomIntegrationDeliveryService);
  const numberPurchasedService = app.get(NumberPurchasedService);
  const pipelineRunService = app.get(PipelineRunService);
  const callerIdRotationService = app.get(CallerIdRotationService);
  const staleCallSweeper = app.get(StaleCallSweeperService);
  const voiceAgents = app.get(VoiceAgentService);
  const qualificationCampaigns = app.get(QualificationCampaignService);
  const qualifications = app.get(LeadQualificationService);
  const voiceAgentBilling = app.get(VoiceAgentBillingService);
  const voiceAgentTestSessions = app.get(VoiceAgentTestSessionService);
  const mcpUsage = app.get(McpUsageService);
  const productAnalytics = app.get(ProductAnalyticsService);
  const demoRequestReview = app.get(DemoRequestReviewService);
  const dispatchQueue = app.get(DispatchQueueService);
  const dispatchMaintenance = app.get(DispatchMaintenanceService);

  return {
    // ── Event-driven jobs (started by the backend via OrchestratorService) ──

    async processCallRecording(input: ProcessCallRecordingInput) {
      await recordingProcessor.processCallRecording(input);
    },

    async transcribeRecording(input: TranscribeRecordingInput) {
      await transcriptionService.runRecordingTranscription(input.callId);
    },

    async reviewDemoRequest(input: ReviewDemoRequestInput) {
      await demoRequestReview.review(input.demoRequestId);
    },

    async escalateDemoRequest(input: EscalateDemoRequestInput) {
      await demoRequestReview.escalate(input.demoRequestId, input.reason);
    },

    // ── Periodic jobs (fired by Temporal Schedules — see schedules.ts) ──

    async runRetryQueue() {
      const count = await retryEngine.processRetryQueue();
      if (count > 0) logger.debug(`RetryScheduler: ${count} leads re-queued`);
    },

    async processDueCallbacks() {
      const count = await callbackService.processDueCallbacks();
      if (count > 0)
        logger.debug(`CallbackScheduler: ${count} callbacks processed`);
    },

    async cleanupStaleSessions() {
      const count = await agentSessionService.cleanupStaleSessions();
      if (count > 0)
        logger.debug(`HeartbeatCheck: ${count} stale sessions cleaned`);
    },

    async checkCampaignCompletion() {
      const activeCampaigns = await campaignRepo.findAllActive();
      let count = 0;

      for (const campaign of activeCampaigns) {
        const allTerminal = await campaignLeadRepo.allLeadsTerminal(
          campaign.id,
        );
        if (allTerminal && campaign._count.leads > 0) {
          await campaignRepo.updateStatus(campaign.id, "completed");
          count++;
          logger.log(
            `Campaign ${campaign.id} auto-completed — all leads terminal`,
          );
        }
      }

      if (count > 0)
        logger.debug(`CompletionCheck: ${count} campaigns completed`);
    },

    async drainCrm() {
      const count = await crmSyncService.drain(CRM_DRAIN_BATCH_SIZE);
      if (count > 0) logger.debug(`CrmDrain: ${count} outbox events processed`);
    },

    async crmBulkSync() {
      await crmBulkSyncService.syncAllActiveConnections();
    },

    async syncCalendars() {
      await meetings.syncGoogleCalendars();
    },

    async drainEnrichment() {
      const count = await enrichmentDrainService.drain(
        ENRICHMENT_DRAIN_BATCH_SIZE,
      );
      if (count > 0) logger.debug(`EnrichmentDrain: ${count} jobs processed`);
    },

    /**
     * The reminder tick: the email/push reminders to the people who scheduled,
     * the reminder calls to leads (AGENT-019) and the attendance emails those
     * calls owe (AGENT-020). Each step is isolated so one failing never holds
     * up the others, and each is claim-based, so a retried tick is a no-op.
     */
    async processDueReminders() {
      const failures: string[] = [];
      try {
        const count = await reminderService.processDuePending();
        if (count > 0)
          logger.debug(`ReminderScheduler: ${count} reminders dispatched`);
      } catch (error) {
        failures.push(`reminders: ${(error as Error).message}`);
      }
      try {
        const placed = await reminderCalls.processDue();
        if (placed > 0)
          logger.log(`ReminderScheduler: ${placed} reminder calls placed`);
      } catch (error) {
        failures.push(`reminder calls: ${(error as Error).message}`);
      }
      // A repair that fails never holds up the receipts already owed.
      try {
        await meetings.repairAutomationActions();
      } catch (error) {
        failures.push(`meeting repair: ${(error as Error).message}`);
      }
      try {
        const sent = await meetingEmails.drain();
        if (sent > 0)
          logger.log(`ReminderScheduler: ${sent} meeting emails sent`);
      } catch (error) {
        failures.push(`meeting emails: ${(error as Error).message}`);
      }
      if (failures.length) {
        throw new Error(`ReminderScheduler: ${failures.join("; ")}`);
      }
    },

    async drainCustomIntegrations() {
      const count = await customIntegrationsDelivery.drain(
        CUSTOM_INTEGRATIONS_DRAIN_BATCH_SIZE,
      );
      if (count > 0)
        logger.debug(`CustomIntegrationsDrain: ${count} deliveries processed`);
    },

    async reconcileNumberVerifications() {
      const count =
        await numberPurchasedService.reconcilePendingVerifications();
      if (count > 0)
        logger.debug(`NumberVerification: ${count} numbers transitioned`);
    },

    async runDuePipelines() {
      const count = await pipelineRunService.runDueScheduled();
      if (count > 0)
        logger.debug(`PipelineScheduler: ${count} pipeline runs triggered`);
    },

    async sweepStaleCalls() {
      const closed = await staleCallSweeper.sweep();
      if (closed > 0)
        logger.warn(
          `StaleCallSweep: closed ${closed} calls with no hangup event — their owners were blocked from dialing`,
        );
    },

    /**
     * AI voice agent housekeeping. These operations share a
     * cadence: settle the usage the provider publishes after a call ends,
     * fetch the recordings and transcripts it publishes alongside them, and
     * close expired test sessions and settle completed human voice clones.
     */
    async sweepVoiceAgents() {
      const { settled, pending, recovered } = await voiceAgentBilling.sweep();
      await qualifications.sweep();
      await qualificationCampaigns.sweep();
      await voiceAgents.sweepRetiredQualificationInsights();
      if (settled > 0 || pending > 0) {
        logger.log(
          `VoiceAgentSweep: settled ${settled} agent calls, ${pending} still awaiting provider usage records`,
        );
      }
      if (recovered > 0) {
        logger.log(
          `VoiceAgentSweep: recovered recordings/transcripts for ${recovered} agent calls`,
        );
      }

      const closed = await voiceAgentTestSessions.sweepExpired();
      if (closed > 0) {
        logger.log(`VoiceAgentSweep: closed ${closed} expired test sessions`);
      }

      await voiceAgents.sweepCustomVoices();
    },

    /** Retention for the MCP / CLI usage log (MCP-008). */
    async pruneMcpUsage() {
      const deleted = await mcpUsage.pruneExpired();
      if (deleted > 0)
        logger.log(`McpUsagePrune: deleted ${deleted} expired usage events`);
    },

    /**
     * Product analytics (Stage 4B): project new evidence into facts, then
     * ship due facts with their original time and stable ids. Never throws —
     * analytics cannot fail a tick — and does nothing without a project.
     */
    async drainProductAnalytics() {
      const { projected, sent, retried, failed, skipped } =
        await productAnalytics.tick();
      if (projected || sent || retried || failed || skipped)
        logger.debug(
          `ProductAnalytics: projected ${projected}, sent ${sent}, retried ${retried}, failed ${failed}, skipped ${skipped}`,
        );
    },

    /**
     * One pass of the dispatch pump (CPS-006): places the agent calls waiting
     * for capacity, fairly, as the shared clock allows. The workflow keeps
     * calling it while there is something to do.
     */
    async runDispatchPass() {
      const summary = await dispatchQueue.runPass({
        budgetMs: DISPATCH_PASS_BUDGET_MS,
      });
      return {
        remaining: summary.remaining,
        progressed:
          summary.placed + summary.failed + summary.inDoubt + summary.expired >
          0,
        nextDueInMs: summary.nextDueInMs,
      };
    },

    /** The books of outbound pacing: hourly statistics, expiry, alerts. */
    async runDispatchMaintenance() {
      const summary = await dispatchMaintenance.run();
      if (summary.expired || summary.alerts)
        logger.debug(
          `DispatchMaintenance: flushed ${summary.flushedHours} hours, expired ${summary.expired}, raised ${summary.alerts} alerts`,
        );
    },

    async recomputeCallerIdHealth() {
      const { evaluated, cooled, recovered } =
        await callerIdRotationService.recomputeHealth();
      if (cooled > 0 || recovered > 0)
        logger.debug(
          `CallerIdHealth: evaluated ${evaluated}, cooled ${cooled}, recovered ${recovered}`,
        );
    },
  };
}

export type Activities = ReturnType<typeof createActivities>;
