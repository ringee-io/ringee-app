'use client';

import { useMemo } from 'react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import type { RealtimeDevice } from '@ringee/frontend-shared/realtime';

export type { RealtimeDevice };

export type AccountType = 'user' | 'org';

export type PipelineType =
  | 'follow_up_recommendations'
  | 'script_optimization'
  | 'objection_intelligence';

export interface CallerActivityRow {
  id: string;
  type: AccountType;
  name: string;
  email: string | null;
  calls: number;
  answered: number;
  totalCost: number;
  totalDurationSec: number;
  lastCallAt: string | null;
}

export interface BackofficeDashboard {
  range: { start: string; end: string };
  totals: {
    calls: number;
    totalCost: number;
    users: number;
    organizations: number;
  };
  users: CallerActivityRow[];
  organizations: CallerActivityRow[];
}

export type AgentSurface = 'cli' | 'mcp';
export type AgentAuthMethod = 'api_key' | 'url' | 'oauth';

/** Usage of the MCP endpoint and the `ringee` CLI (GET /backoffice/agents). */
export interface AgentUsageStats {
  range: { start: string; end: string };
  totals: {
    users: number;
    cliUsers: number;
    mcpUsers: number;
    toolCalls: number;
    toolErrors: number;
    connects: number;
    activeApiKeys: number;
    apiKeysCreated: { dashboard: number; cli: number };
    cliLogins: {
      started: number;
      completed: number;
      denied: number;
      abandoned: number;
    };
  };
  surfaces: {
    surface: AgentSurface;
    users: number;
    connects: number;
    toolCalls: number;
    errors: number;
  }[];
  clients: {
    surface: AgentSurface;
    clientName: string | null;
    users: number;
    toolCalls: number;
    lastSeenAt: string;
  }[];
  authMethods: {
    authMethod: AgentAuthMethod;
    users: number;
    toolCalls: number;
  }[];
  tools: {
    toolName: string;
    calls: number;
    users: number;
    errors: number;
    avgDurationMs: number | null;
  }[];
  daily: {
    day: string;
    surface: AgentSurface;
    users: number;
    toolCalls: number;
  }[];
  users: {
    userId: string;
    firstName: string | null;
    lastName: string | null;
    email: string | null;
    surfaces: AgentSurface[];
    clients: string[];
    toolCalls: number;
    lastSeenAt: string;
  }[];
}

/**
 * Usage of the floating assistant (GET /backoffice/assistant). Counts only:
 * what people write to it is never sent (WRK-008).
 */
export interface AssistantUsageStats {
  range: { start: string; end: string; timeZone: string };
  totals: {
    people: number;
    newPeople: number;
    returningPeople: number;
    messages: number;
    conversations: number;
    callers: number;
    callersUsingIt: number;
    changes: { made: number; undone: number };
    credit: number;
  };
  daily: { day: string; messages: number; people: number }[];
  endings: {
    end: string | null;
    messages: number;
    medianSeconds: number;
    p90Seconds: number;
  }[];
  topics: { topic: string; conversations: number; people: number }[];
  pages: { page: string | null; messages: number; people: number }[];
  tools: {
    /** Null for the names that are not one of the assistant's tools. */
    toolName: string | null;
    calls: number;
    people: number;
    failed: number;
  }[];
  approvals: {
    toolName: string;
    asked: number;
    approved: number;
    declined: number;
    failed: number;
  }[];
  people: {
    userId: string;
    firstName: string | null;
    lastName: string | null;
    email: string | null;
    organizationId: string | null;
    organizationName: string | null;
    messages: number;
    conversations: number;
    days: number;
    credit: number;
    lastMessageAt: string;
  }[];
}

/** POST /backoffice/accounts — a login made from a name and an email. */
export interface CreatedAccount {
  /** The Ringee user; null until the Clerk webhook writes it. */
  userId: string | null;
  clerkUserId: string;
  email: string;
  /** Whether the credentials email (cc edison@getringee.com) went out. */
  emailSent: boolean;
  /** Only when the email failed, so it can be handed over by hand. */
  temporaryPassword: string | null;
}

export interface AccountListItem {
  id: string;
  type: AccountType;
  name: string;
  email: string | null;
  slug: string | null;
  creditBalance: number;
  numbersCount: number;
  callsCount: number;
  recordAllCalls: boolean;
  transcribeRealtime: boolean;
  transcribeRecordings: boolean;
  aiPipelineEnabled: boolean;
  createdAt: string;
}

export interface AccountListResult {
  items: AccountListItem[];
  total: number;
}

export interface AssignedNumber {
  id: string;
  phoneNumber: string;
  isoCountry: string;
  status: string | null;
}

export interface PipelineFlag {
  type: PipelineType;
  name: string;
  implemented: boolean;
  enabled: boolean;
}

export interface AccountDetail extends AccountListItem {
  numbers: AssignedNumber[];
  pipelines: PipelineFlag[];
  userSettings: UserGeneralSettings | null;
}

export interface UserGeneralSettings {
  canCall: boolean;
  minimumCreditPurchase: number;
  freeCallTrial: boolean;
  numberPurchaseLimit: number | null;
  phoneRequired: boolean;
  access: UserAccessAdminState;
}

export type EditableUserGeneralSettings = Omit<UserGeneralSettings, 'access'>;

export interface UserAccessAdminState {
  ringeeBlocked: boolean;
  blockedAt: string | null;
  blockedReason: string | null;
  canCall: boolean;
  clerkBanned: boolean | null;
}

/** What a ban / forced disconnect actually did, reported back to the admin. */
export interface EnforcementResult {
  calls: {
    callIds: string[];
    terminated: number;
    withoutControlId: number;
    failed: number;
  };
  devicesNotified: number;
  sessionsDisabled: number;
}

export interface UserAccessEnforcementResponse {
  access: UserAccessAdminState;
  enforcement: EnforcementResult;
}

/** `retired`: its subscription ended and it left the inventory. */
export type NumberInventoryStatus =
  | 'available'
  | 'assigned'
  | 'retired'
  | 'all';

export interface NumberListItem {
  id: string;
  phoneNumber: string;
  isoCountry: string;
  status: string | null;
  assigned: boolean;
  userId: string | null;
  organizationId: string | null;
  phoneNumberType: string | null;
  /** When its subscription ended and it left the inventory; null while in it. */
  retiredAt: string | null;
  createdAt: string;
  assignedDate: string | null;
  /** The member holding it — for an organization's number, one of its members. */
  user: { id: string; name: string; email: string | null } | null;
  organization: { id: string; name: string; slug: string | null } | null;
}

/**
 * `existing`: it was already in the inventory (and, when an account was named
 * and it was free, it was assigned to it).
 */
export type NumberRegistrationOutcome =
  | 'added'
  | 'restored'
  | 'existing'
  | 'failed';

export interface NumberRegistrationResult {
  /** E.164 once the server could read it; as typed otherwise. */
  phoneNumber: string;
  outcome: NumberRegistrationOutcome;
  numberId: string | null;
  /** Whether it is now assigned to the account the request named. */
  assigned: boolean;
  error: string | null;
}

/** POST /backoffice/numbers accepts at most this many numbers. */
export const MAX_NUMBERS_PER_REGISTRATION = 50;

export interface RecordingSettings {
  recordAllCalls: boolean;
  transcribeRealtime: boolean;
  transcribeRecordings: boolean;
}

// ── Campaign analytics ───────────────────────────────────────

export type CampaignSortKey =
  | 'attempts'
  | 'cost'
  | 'connected'
  | 'conversions'
  | 'leads'
  | 'created'
  | 'lastActivity'
  | 'name';

export type CampaignStatusFilter =
  | 'all'
  | 'draft'
  | 'active'
  | 'paused'
  | 'completed';

/** Rates are already percentages (0-100); cost figures are absolute money. */
export interface CampaignMetrics {
  attempts: number;
  connected: number;
  conversions: number;
  uniqueLeadsDialed: number;
  talkSec: number;
  cost: number;
  contactRate: number;
  conversionRate: number;
  avgHandleTimeSec: number;
  costPerAttempt: number;
  costPerConnect: number;
  costPerConversion: number;
}

export interface CampaignListItem extends CampaignMetrics {
  id: string;
  name: string;
  status: string;
  dialerMode: string;
  createdAt: string;
  isNew: boolean;
  lastActivityAt: string | null;
  totalLeads: number;
  pendingLeads: number;
  ownerUserId: string;
  ownerName: string;
  ownerEmail: string | null;
  organizationId: string | null;
  organizationName: string | null;
  organizationSlug: string | null;
}

export interface CampaignListResult {
  items: CampaignListItem[];
  total: number;
  totals: CampaignMetrics & {
    campaigns: number;
    newCampaigns: number;
    activeCampaigns: number;
    totalLeads: number;
  };
}

export interface CampaignOrganizationOption {
  id: string | null;
  name: string;
  campaigns: number;
}

export interface CampaignConfig {
  id: string;
  name: string;
  description: string | null;
  status: string;
  dialerMode: string;
  maxAttempts: number;
  timezone: string;
  workStartMin: number;
  workEndMin: number;
  workDays: number[];
  wrapUpTimeSec: number;
  retryDelayMin: number;
  createdAt: string;
  updatedAt: string;
  ownerUserId: string;
  ownerName: string;
  ownerEmail: string | null;
  organizationId: string | null;
  organizationName: string | null;
  organizationSlug: string | null;
  callerIdNumber: string | null;
  outboundNumber: string | null;
  rotationNumbers: string[];
}

export interface CampaignDailyPoint {
  day: string;
  attempts: number;
  connected: number;
  conversions: number;
  cost: number;
  talkSec: number;
}

export interface CampaignHourlyPoint {
  hour: number;
  attempts: number;
  connected: number;
  cost: number;
}

export interface CampaignDispositionRow {
  code: string;
  label: string | null;
  category: string | null;
  count: number;
  percentage: number;
}

export interface CampaignAgentRow {
  agentUserId: string;
  name: string;
  email: string | null;
  attempts: number;
  connected: number;
  conversions: number;
  talkSec: number;
  cost: number;
  contactRate: number;
  avgHandleTimeSec: number;
}

export interface CampaignLeadStatusRow {
  status: string;
  count: number;
}

export interface CampaignListRow {
  id: string;
  name: string;
  source: string | null;
  leads: number;
  createdAt: string;
}

export interface CampaignMemberRow {
  userId: string;
  name: string;
  email: string | null;
  role: string;
  assignedAt: string;
}

export interface CampaignRetryRuleRow {
  dispositionCategory: string;
  maxAttempts: number;
  delayMinutes: number;
  delayMultiplier: number;
}

export interface CampaignDetail {
  range: { start: string; end: string };
  campaign: CampaignConfig;
  metrics: CampaignMetrics;
  daily: CampaignDailyPoint[];
  hourly: CampaignHourlyPoint[];
  dispositions: CampaignDispositionRow[];
  agents: CampaignAgentRow[];
  leadsByStatus: CampaignLeadStatusRow[];
  lists: CampaignListRow[];
  members: CampaignMemberRow[];
  retryRules: CampaignRetryRuleRow[];
}

export interface CampaignAttemptRow {
  id: string;
  initiatedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  status: string;
  attemptNumber: number;
  durationSec: number | null;
  hangupCause: string | null;
  dispositionCode: string | null;
  cost: number | null;
  callId: string | null;
  agentUserId: string;
  agentName: string;
  contactName: string | null;
  contactPhone: string | null;
}

export interface CampaignAttemptsResult {
  items: CampaignAttemptRow[];
  total: number;
}

// ── Offers ───────────────────────────────────────────────────

export type OfferStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'ENDED' | 'ARCHIVED';

export type OfferPlacement =
  | 'TOP_BANNER'
  | 'DASHBOARD_CARD'
  | 'MODAL'
  | 'SIDEBAR'
  | 'SETTINGS'
  | 'CHECKOUT'
  | 'CAMPAIGN_PAGE'
  | 'INBOX';

export type OfferAudienceType = 'PERSONAL' | 'ORGANIZATION' | 'BOTH';

export type OfferParticipationStatus =
  | 'ELIGIBLE'
  | 'STARTED'
  | 'SUBMITTED'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'COMPLETED'
  | 'REWARDED';

export interface OfferListItem {
  id: string;
  slug: string;
  name: string;
  internalName: string | null;
  status: OfferStatus;
  placement: OfferPlacement;
  audienceType: OfferAudienceType;
  priority: number;
  requiresApproval: boolean;
  startsAt: string | null;
  endsAt: string | null;
  participants: number;
  completed: number;
  rewardsIssued: number;
  creditsIssued: number;
  impressions: number;
  dismissals: number;
  pendingApproval: number;
  createdAt: string;
}

export interface OfferDetail extends OfferListItem {
  title: string;
  description: string | null;
  maxClaims: number | null;
  maxClaimsPerUser: number;
  eligibilityConfig: unknown;
  actionConfig: unknown;
  rewardConfig: unknown;
  displayConfig: unknown;
  frequencyConfig: unknown;
  events: Record<string, number>;
  conversion: { clickThrough: number; submission: number; completion: number };
}

export interface OfferParticipationRow {
  id: string;
  userId: string;
  userName: string | null;
  userEmail: string | null;
  organizationId: string | null;
  organizationName: string | null;
  status: OfferParticipationStatus;
  submissionData: unknown;
  rewardAmount: number | null;
  rewardCurrency: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  rewardedAt: string | null;
  approvedBy: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

/** Only the fields the backoffice edits; the JSON blocks stay opaque. */
export interface OfferWriteBody {
  slug?: string;
  name?: string;
  internalName?: string | null;
  title?: string;
  description?: string | null;
  status?: OfferStatus;
  placement?: OfferPlacement;
  audienceType?: OfferAudienceType;
  priority?: number;
  startsAt?: string;
  endsAt?: string;
  maxClaims?: number | null;
  maxClaimsPerUser?: number;
  requiresApproval?: boolean;
  eligibilityConfig?: unknown;
  actionConfig?: unknown;
  rewardConfig?: unknown;
  displayConfig?: unknown;
  frequencyConfig?: unknown;
}

const BASE = '/backoffice';

export function useBackofficeApi() {
  const api = useApi();

  return useMemo(
    () => ({
      getAgentUsage: (start: Date, end: Date) =>
        api.get<AgentUsageStats>(`${BASE}/agents`, {
          start: start.toISOString(),
          end: end.toISOString()
        }),
      /** The days come in this browser's time zone, like the range. */
      getAssistantUsage: (start: Date, end: Date) =>
        api.get<AssistantUsageStats>(`${BASE}/assistant`, {
          start: start.toISOString(),
          end: end.toISOString(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
        }),
      getDashboard: (start: Date, end: Date) =>
        api.get<BackofficeDashboard>(`${BASE}/dashboard`, {
          start: start.toISOString(),
          end: end.toISOString()
        }),

      listAccounts: (params: {
        type: AccountType;
        search?: string;
        page?: number;
        pageSize?: number;
      }) => api.get<AccountListResult>(`${BASE}/accounts`, params),

      getAccount: (type: AccountType, id: string) =>
        api.get<AccountDetail>(`${BASE}/accounts/${type}/${id}`),

      /** Generates the password server-side and emails the credentials. */
      createAccount: (body: {
        firstName: string;
        lastName: string;
        email: string;
      }) => api.post<CreatedAccount>(`${BASE}/accounts`, body),

      setCredit: (
        type: AccountType,
        id: string,
        body: { mode: 'set' | 'adjust'; amount: number }
      ) =>
        api.post<{ balance: number }>(
          `${BASE}/accounts/${type}/${id}/credit`,
          body
        ),

      updateUserGeneralSettings: (
        type: AccountType,
        id: string,
        body: Partial<EditableUserGeneralSettings>
      ) =>
        api.patch<EditableUserGeneralSettings>(
          `${BASE}/accounts/${type}/${id}/general-settings`,
          body
        ),

      restoreStripeAbuse: (id: string) =>
        api.post<UserAccessAdminState>(
          `${BASE}/accounts/user/${id}/access/stripe-abuse/restore`,
          {}
        ),

      removeRingeeBlock: (id: string) =>
        api.post<UserAccessAdminState>(
          `${BASE}/accounts/user/${id}/access/ringee-block/remove`,
          {}
        ),

      /**
       * Full lockdown: Clerk ban + Ringee block + every live call hung up at
       * the provider + `account.blocked` pushed to every connected device.
       */
      banInClerk: (id: string) =>
        api.post<UserAccessEnforcementResponse>(
          `${BASE}/accounts/user/${id}/access/clerk/ban`,
          {}
        ),

      unbanInClerk: (id: string) =>
        api.post<UserAccessEnforcementResponse>(
          `${BASE}/accounts/user/${id}/access/clerk/unban`,
          {}
        ),

      /** Devices holding an open realtime socket right now. */
      listConnectedDevices: (id: string) =>
        api.get<RealtimeDevice[]>(`${BASE}/accounts/user/${id}/access/devices`),

      /** Drop live calls without changing the account's access. */
      terminateActiveCalls: (id: string, reason?: string) =>
        api.post<EnforcementResult>(
          `${BASE}/accounts/user/${id}/access/terminate-calls`,
          reason ? { reason } : {}
        ),

      updateRecordingSettings: (
        type: AccountType,
        id: string,
        body: Partial<RecordingSettings>
      ) =>
        api.put<RecordingSettings>(
          `${BASE}/accounts/${type}/${id}/recording-settings`,
          body
        ),

      setAiPipeline: (
        type: AccountType,
        id: string,
        body: { enabled: boolean; pipelineType?: PipelineType }
      ) =>
        api.put<{ enabled: boolean; pipelines: PipelineType[] }>(
          `${BASE}/accounts/${type}/${id}/ai-pipeline`,
          body
        ),

      listNumbers: (params: {
        status: NumberInventoryStatus;
        search?: string;
        limit?: number;
      }) => api.get<NumberListItem[]>(`${BASE}/numbers`, params),

      /**
       * Ringee's records only — nothing is ordered or changed at the carrier.
       * Each number reports its own outcome.
       */
      registerNumbers: (body: {
        phoneNumbers: string[];
        accountType?: AccountType;
        accountId?: string;
      }) =>
        api.post<{ results: NumberRegistrationResult[] }>(
          `${BASE}/numbers`,
          body
        ),

      listCampaigns: (params: {
        start: Date;
        end: Date;
        search?: string;
        status?: CampaignStatusFilter;
        organizationId?: string;
        onlyNew?: boolean;
        sort?: CampaignSortKey;
        page?: number;
        pageSize?: number;
      }) =>
        api.get<CampaignListResult>(`${BASE}/campaigns`, {
          ...params,
          start: params.start.toISOString(),
          end: params.end.toISOString()
        }),

      listCampaignOrganizations: () =>
        api.get<CampaignOrganizationOption[]>(
          `${BASE}/campaigns/organizations`
        ),

      getCampaign: (id: string, start: Date, end: Date) =>
        api.get<CampaignDetail>(`${BASE}/campaigns/${id}`, {
          start: start.toISOString(),
          end: end.toISOString()
        }),

      listCampaignAttempts: (
        id: string,
        params: { start: Date; end: Date; page?: number; pageSize?: number }
      ) =>
        api.get<CampaignAttemptsResult>(`${BASE}/campaigns/${id}/attempts`, {
          ...params,
          start: params.start.toISOString(),
          end: params.end.toISOString()
        }),

      listOffers: (params: {
        status?: OfferStatus | 'all';
        placement?: OfferPlacement | 'all';
        search?: string;
        page?: number;
        pageSize?: number;
      }) =>
        api.get<{ items: OfferListItem[]; total: number }>(
          `${BASE}/offers`,
          params
        ),

      getOffer: (id: string) => api.get<OfferDetail>(`${BASE}/offers/${id}`),

      createOffer: (body: OfferWriteBody) =>
        api.post<OfferDetail>(`${BASE}/offers`, body),

      updateOffer: (id: string, body: OfferWriteBody) =>
        api.patch<OfferDetail>(`${BASE}/offers/${id}`, body),

      /** Refused by the server once anyone has participated — archive instead. */
      deleteOffer: (id: string) =>
        api.delete<{ deleted: true }>(`${BASE}/offers/${id}`),

      listOfferParticipations: (
        id: string,
        params?: {
          status?: OfferParticipationStatus | 'all';
          page?: number;
          pageSize?: number;
        }
      ) =>
        api.get<{ items: OfferParticipationRow[]; total: number }>(
          `${BASE}/offers/${id}/participations`,
          params
        ),

      /** Idempotent server-side: a double click still issues one reward. */
      approveParticipation: (participationId: string) =>
        api.post<OfferParticipationRow>(
          `${BASE}/offers/participations/${participationId}/approve`,
          {}
        ),

      rejectParticipation: (participationId: string, reason?: string) =>
        api.post<OfferParticipationRow>(
          `${BASE}/offers/participations/${participationId}/reject`,
          reason ? { reason } : {}
        ),

      assignNumber: (type: AccountType, id: string, numberId: string) =>
        api.post(`${BASE}/accounts/${type}/${id}/numbers`, { numberId }),

      unassignNumber: (type: AccountType, id: string, numberId: string) =>
        api.delete(`${BASE}/accounts/${type}/${id}/numbers/${numberId}`)
    }),
    [api]
  );
}
