import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import {
  AssistantUsageRepository,
  type AssistantUsageApprovalRow,
  type AssistantUsageChanges,
  type AssistantUsageDayRow,
  type AssistantUsageEndingRow,
  type AssistantUsagePageRow,
  type AssistantUsagePersonRow,
  type AssistantUsageReach,
  type AssistantUsageToolRow,
  type AssistantUsageTopicRow,
  type AssistantUsageTotals,
} from "@ringee/database";
import { safeTimeZone } from "./assistant-context.service";
import { INTERFACE_TOOLS } from "./assistant-interface-tools";
import { ASSISTANT_TOOLS, type AssistantToolsPort } from "./assistant.types";

export interface AssistantUsageStats {
  /** `timeZone` is the one the days are in. */
  range: { start: Date; end: Date; timeZone: string };
  totals: AssistantUsageTotals &
    AssistantUsageReach & {
      changes: AssistantUsageChanges;
      /** Credit charged for it (BILL-024), summaries included. */
      credit: number;
    };
  daily: AssistantUsageDayRow[];
  endings: AssistantUsageEndingRow[];
  topics: AssistantUsageTopicRow[];
  pages: AssistantUsagePageRow[];
  tools: AssistantUsageToolRow[];
  approvals: AssistantUsageApprovalRow[];
  people: AssistantUsagePersonRow[];
}

/** Each day is a row and a column: a century of them is a mistyped year. */
const MAX_RANGE_MS = 5 * 366 * 24 * 60 * 60 * 1000;

/**
 * How much people use the assistant, across every workspace, for the backoffice.
 * Counts only: what they write to it is theirs alone, for Ringee too (WRK-008).
 */
@Injectable()
export class AssistantUsageService {
  constructor(
    private readonly usage: AssistantUsageRepository,
    @Inject(ASSISTANT_TOOLS) private readonly tools: AssistantToolsPort,
  ) {}

  /** `timeZone` is the reader's: it decides where each day starts. */
  async getStats(
    start: Date,
    end: Date,
    timeZone?: unknown,
  ): Promise<AssistantUsageStats> {
    if (end.getTime() - start.getTime() > MAX_RANGE_MS)
      throw new BadRequestException("Choose a range of five years at most.");
    const window = { start, end, timeZone: safeTimeZone(timeZone) };
    const known = [...this.tools.list(), ...INTERFACE_TOOLS].map(
      ({ name }) => name,
    );
    const [
      totals,
      reach,
      changes,
      credit,
      daily,
      endings,
      topics,
      pages,
      tools,
      approvals,
      people,
    ] = await Promise.all([
      this.usage.totals(window),
      this.usage.reach(window),
      this.usage.changes(window),
      this.usage.credit(window),
      this.usage.daily(window),
      this.usage.endings(window),
      this.usage.topics(window),
      this.usage.pages(window),
      this.usage.tools(window, known),
      this.usage.approvals(window),
      this.usage.people(window),
    ]);
    return {
      range: window,
      totals: { ...totals, ...reach, changes, credit },
      daily,
      endings,
      topics,
      pages,
      tools,
      approvals,
      people,
    };
  }
}
