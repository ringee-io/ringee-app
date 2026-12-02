import { Logger } from "@nestjs/common";
import {
  Client,
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
} from "@temporalio/client";
import type { Duration } from "@temporalio/common";
import { WORKFLOW_NAMES, WorkflowName } from "@ringee/platform";

interface ScheduleDef {
  id: string;
  workflow: WorkflowName;
  /** Interval between runs, e.g. "30s", "15m". */
  every: Duration;
  /**
   * After downtime, missed runs inside this window are executed on recovery
   * (collapsed to one by the SKIP overlap policy) — this is what guarantees
   * the pollers catch up instead of silently losing ticks.
   */
  catchupWindow: Duration;
}

/**
 * Replaces the old worker's setInterval pollers. Cadence notes: CRM and
 * enrichment drains run every 60s to keep workflow-history volume (and
 * therefore Temporal/Postgres CPU on a self-hosted cluster) low. Custom
 * Integrations is latency-sensitive and runs every 5s; its larger batches
 * absorb bursts while the SKIP overlap policy prevents concurrent drains.
 * Tightening a schedule directly raises self-hosted billing.
 */
const SCHEDULES: ScheduleDef[] = [
  {
    id: "ringee.calendar-sync",
    workflow: WORKFLOW_NAMES.calendarSync,
    every: "5m",
    catchupWindow: "15m",
  },
  {
    id: "ringee.retry-scheduler",
    workflow: WORKFLOW_NAMES.retryScheduler,
    every: "60s",
    catchupWindow: "2m",
  },
  {
    id: "ringee.callback-scheduler",
    workflow: WORKFLOW_NAMES.callbackScheduler,
    every: "60s",
    catchupWindow: "2m",
  },
  {
    id: "ringee.heartbeat-check",
    workflow: WORKFLOW_NAMES.heartbeatCheck,
    every: "30s",
    catchupWindow: "1m",
  },
  {
    id: "ringee.campaign-completion-check",
    workflow: WORKFLOW_NAMES.campaignCompletionCheck,
    every: "2m",
    catchupWindow: "5m",
  },
  {
    id: "ringee.crm-drain",
    workflow: WORKFLOW_NAMES.crmDrain,
    every: "60s",
    catchupWindow: "2m",
  },
  {
    id: "ringee.crm-bulk-sync",
    workflow: WORKFLOW_NAMES.crmBulkSync,
    every: "30m",
    catchupWindow: "10m",
  },
  {
    id: "ringee.enrichment-drain",
    workflow: WORKFLOW_NAMES.enrichmentDrain,
    every: "60s",
    catchupWindow: "2m",
  },
  {
    id: "ringee.reminder-scheduler",
    workflow: WORKFLOW_NAMES.reminderScheduler,
    every: "60s",
    catchupWindow: "2m",
  },
  {
    id: "ringee.custom-integrations-drain",
    workflow: WORKFLOW_NAMES.customIntegrationsDrain,
    every: "5s",
    catchupWindow: "2m",
  },
  {
    // Carriers review regulatory documents over hours/days, so a slow cadence
    // is plenty; this reconciles pending number orders → approved/rejected.
    id: "ringee.number-verification-check",
    workflow: WORKFLOW_NAMES.numberVerificationCheck,
    every: "5m",
    catchupWindow: "30m",
  },
  {
    // AI pipeline batch cadence. Per-(pipeline,context) time/volume gating is
    // decided inside PipelineRunService; this poller just ticks often enough
    // to honor those definitions without much lag.
    id: "ringee.ai-pipeline-scheduler",
    workflow: WORKFLOW_NAMES.pipelineScheduler,
    every: "15m",
    catchupWindow: "1h",
  },
  {
    // Close calls whose `call.hangup` never arrived. Each one occupies its
    // owner's single call slot, so this runs often: the cost of a miss is a
    // user who simply cannot dial any more.
    id: "ringee.stale-call-sweep",
    workflow: WORKFLOW_NAMES.staleCallSweep,
    every: "2m",
    catchupWindow: "10m",
  },
  {
    // AI voice agent housekeeping: settle the provider's AI usage for finished
    // calls, and close test sessions that left an agent open to anonymous web
    // calls. Usage records are published a few minutes after a call ends, so a
    // 5m cadence catches most calls on the first pass and the rest on the next.
    id: "ringee.voice-agent-sweep",
    workflow: WORKFLOW_NAMES.voiceAgentSweep,
    every: "5m",
    catchupWindow: "30m",
  },
  {
    // Recompute caller-ID health scores from a moving window and apply
    // active⇄cooling transitions. Reputation moves slowly, so a 30m cadence is
    // plenty and keeps workflow-history volume low.
    id: "ringee.caller-id-health",
    workflow: WORKFLOW_NAMES.callerIdHealthRecompute,
    every: "30m",
    catchupWindow: "1h",
  },
  {
    // Product analytics (Stage 4B): projects facts from durable evidence and
    // ships the outbox. Analytics tolerates minutes of lag; 60s keeps history
    // volume with the other drains. Without POSTHOG_* it only skips due rows.
    id: "ringee.product-analytics-drain",
    workflow: WORKFLOW_NAMES.productAnalyticsDrain,
    every: "60s",
    catchupWindow: "5m",
  },
  {
    // Outbound pacing (CPS-006): the pump that places agent calls waiting for
    // provider capacity. The backend also starts it the moment a call has to
    // wait, so this is the safety net — a pump that stopped, a deploy — and its
    // cadence only has to be short enough that a missed wake-up costs seconds.
    // SKIP overlap: while a pump runs the tick is simply not started.
    id: "ringee.dispatch-queue",
    workflow: WORKFLOW_NAMES.dispatchQueue,
    every: "15s",
    catchupWindow: "2m",
  },
  {
    // Outbound pacing (CPS-009/011): flushes the hour's counters to PostgreSQL,
    // expires what waited too long and evaluates the alerts. Nothing here is
    // latency sensitive, so it keeps the minute the other drains use.
    id: "ringee.dispatch-maintenance",
    workflow: WORKFLOW_NAMES.dispatchMaintenance,
    every: "60s",
    catchupWindow: "5m",
  },
  {
    // Retention for the MCP / CLI usage log. Events only age out by the day,
    // so one run a day is enough; a missed day is simply caught up next run.
    id: "ringee.mcp-usage-prune",
    workflow: WORKFLOW_NAMES.mcpUsagePrune,
    every: "24h",
    catchupWindow: "1h",
  },
];

/**
 * Idempotently converge Temporal Schedules to the table above. Existing
 * schedules are updated in place (preserving run history and pause state), so
 * cadence changes take effect on the next deploy without manual cleanup.
 */
export async function ensureSchedules(
  client: Client,
  taskQueue: string,
): Promise<void> {
  const logger = new Logger("TemporalSchedules");

  for (const def of SCHEDULES) {
    const action = {
      type: "startWorkflow" as const,
      workflowType: def.workflow,
      taskQueue,
      args: [] as unknown[],
    };
    const spec = { intervals: [{ every: def.every }] };
    const policies = {
      overlap: ScheduleOverlapPolicy.SKIP,
      catchupWindow: def.catchupWindow,
    };

    try {
      await client.schedule.create({
        scheduleId: def.id,
        action,
        spec,
        policies,
      });
      logger.log(`Schedule created: ${def.id} (every ${def.every})`);
    } catch (err) {
      if (err instanceof ScheduleAlreadyRunning) {
        const handle = client.schedule.getHandle(def.id);
        await handle.update((prev) => ({
          ...prev,
          action: { ...prev.action, ...action },
          spec,
          policies: { ...prev.policies, ...policies },
        }));
        logger.log(`Schedule updated: ${def.id} (every ${def.every})`);
      } else {
        throw err;
      }
    }
  }
}
