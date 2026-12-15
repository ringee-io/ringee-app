import type { CampaignService } from "@ringee/services";

export function toCampaignView(
  campaign: {
    id: string;
    name: string;
    description: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
    _count?: { leads: number };
  } & Partial<{
    dialerMode: string;
    maxAttempts: number;
    timezone: string;
    respectLeadTimezone: boolean;
    workStartMin: number;
    workEndMin: number;
    workDays: number[];
    retryDelayMin: number;
    wrapUpTimeSec: number;
  }>,
  options?: { full?: boolean },
) {
  const base = {
    id: campaign.id,
    name: campaign.name,
    description: campaign.description,
    status: campaign.status,
    leadsCount: campaign._count?.leads ?? null,
    createdAt: campaign.createdAt,
    updatedAt: campaign.updatedAt,
  };

  if (!options?.full) return base;

  return {
    ...base,
    dialerMode: campaign.dialerMode ?? null,
    maxAttempts: campaign.maxAttempts ?? null,
    retryDelayMin: campaign.retryDelayMin ?? null,
    wrapUpTimeSec: campaign.wrapUpTimeSec ?? null,
    workingHours: {
      timezone: campaign.timezone ?? null,
      respectLeadTimezone: campaign.respectLeadTimezone ?? false,
      // Wall-clock minutes in the campaign zone, or each lead's estimated zone.
      start: formatMinutesOfDay(campaign.workStartMin),
      end: formatMinutesOfDay(campaign.workEndMin),
      // 0=Sunday … 6=Saturday.
      days: campaign.workDays ?? null,
    },
  };
}

/** 480 → "08:00". */
function formatMinutesOfDay(minutes: number | undefined): string | null {
  if (minutes == null) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function toCampaignLeadView(
  lead: Awaited<ReturnType<CampaignService["getLeads"]>>["data"][number],
) {
  return {
    leadId: lead.id,
    status: lead.status,
    priority: lead.priority,
    attempts: lead.attempts,
    lastCallAt: lead.lastCallAt,
    nextCallAt: lead.nextCallAt,
    deadAt: lead.deadAt,
    assignedUserId: lead.userId,
    ...("callingSchedule" in lead
      ? { callingSchedule: lead.callingSchedule }
      : {}),
    contact: lead.contact
      ? {
          id: lead.contact.id,
          name: lead.contact.name,
          phoneNumber: lead.contact.phoneNumber,
          email: lead.contact.email,
          company: lead.contact.company,
          jobTitle: lead.contact.jobTitle,
        }
      : null,
  };
}
