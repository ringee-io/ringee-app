'use client';

import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { useMemo } from 'react';
import type {
  CompanyProfile,
  LeadQualificationConfig,
  MachineDetectionOffer,
  QualificationOptions,
  QualificationTemplate,
  QualificationSimulation,
  QualificationLead,
  QualificationAnalytics,
  QualificationHistory,
  Paginated,
  ReusableCompanyContext,
  TestSession,
  VoiceAgent,
  VoiceAgentAmdMode,
  VoiceAgentCall,
  VoiceAgentCallerNumber,
  VoiceAgentCallResult,
  VoiceAgentConversationSettings,
  VoiceAgentExtractionField,
  VoiceAgentKnowledgeLibraryEntry,
  VoiceAgentKnowledgeSource,
  VoiceAgentModelOption,
  VoiceAgentModelProvider,
  VoiceAgentType,
  VoiceAgentTypeInfo,
  VoiceAgentVoice,
  VoiceAgentVoicemailAction,
  VoiceAgentVoicePreview,
  VoiceCloneReadingSample,
  VoiceCloneQuote
} from './types';
import type { CalendarIntegrationOption, RingeeCalendarOption } from './types';

const BASE = '/ai-voice-agents';

export interface SaveAgentBody {
  qualificationConfig?: LeadQualificationConfig;
  name?: string;
  type?: VoiceAgentType;
  modelProvider?: VoiceAgentModelProvider;
  apiKey?: string;
  voiceId?: string | null;
  companyName?: string | null;
  companyWebsite?: string | null;
  companyDescription?: string | null;
  analysis?: { summary?: boolean; sentiment?: boolean };
  extractionFields?: VoiceAgentExtractionField[];
  conversation?: VoiceAgentConversationSettings;
  callerNumberId?: string | null;
  calendarId?: string | null;
  calendarIntegrationId?: string | null;
  meetingDurationMinutes?: number;
  timezone?: string | null;
  meetingTitle?: string | null;
  amdEnabled?: boolean;
  amdMode?: VoiceAgentAmdMode;
  voicemailAction?: VoiceAgentVoicemailAction;
  voicemailMessage?: string | null;
}

/**
 * One typed client for the module. Components call these instead of building
 * paths inline, so a route rename is a single edit and every caller shares the
 * same response types.
 */
export function useVoiceAgentApi() {
  const api = useApi();

  return useMemo(
    () => ({
      qualificationTemplates: () =>
        api.get<QualificationTemplate[]>(`${BASE}/qualification/templates`),
      qualificationOptions: () =>
        api.get<QualificationOptions>(`${BASE}/qualification/options`),
      simulateQualification: (
        config: LeadQualificationConfig,
        answers: unknown[]
      ) =>
        api.post<QualificationSimulation>(`${BASE}/qualification/simulate`, {
          config,
          answers
        }),
      qualificationResults: (query: URLSearchParams) =>
        api.get<Paginated<QualificationLead>>(
          `${BASE}/qualification/results?${query}`
        ),
      qualificationAnalytics: (query: URLSearchParams) =>
        api.get<QualificationAnalytics>(
          `${BASE}/qualification/analytics?${query}`
        ),
      contactQualifications: (id: string) =>
        api.get<QualificationHistory[]>(`${BASE}/qualification/contacts/${id}`),
      overrideQualification: (
        callId: string,
        classificationId: string,
        reason: string
      ) =>
        api.post(`${BASE}/qualification/results/${callId}/override`, {
          classificationId,
          reason
        }),
      listTypes: () => api.get<VoiceAgentTypeInfo[]>(`${BASE}/types`),
      listVoices: () => api.get<VoiceAgentVoice[]>(`${BASE}/voices`),
      listCustomVoices: () =>
        api.get<VoiceAgentVoice[]>(`${BASE}/voices/custom`),
      getCloneQuote: () =>
        api.get<VoiceCloneQuote>(`${BASE}/voices/custom/quote`),
      getCloneReadingSample: (language: string) =>
        api.get<VoiceCloneReadingSample>(
          `${BASE}/voices/custom/reading-sample?language=${encodeURIComponent(language)}`
        ),
      cloneVoice: (
        file: Blob,
        details: {
          requestId: string;
          expectedPriceUsd: number;
          name: string;
          language: string;
          gender: VoiceAgentVoice['gender'];
        }
      ) => {
        const form = new FormData();
        form.append('file', file, 'reference.wav');
        for (const [key, value] of Object.entries(details))
          form.append(key, String(value));
        return api.upload<VoiceAgentVoice>(`${BASE}/voices/custom`, form);
      },
      previewVoice: (voiceId: string) =>
        api.get<VoiceAgentVoicePreview>(
          `${BASE}/voices/${encodeURIComponent(voiceId)}/preview`
        ),
      listModels: () => api.get<VoiceAgentModelOption[]>(`${BASE}/models`),

      /** Whether answering-machine detection is offered, and its price. */
      machineDetectionOffer: () =>
        api.get<MachineDetectionOffer>(`${BASE}/answering-machine-detection`),

      /**
       * Optional outbound calendar sync targets. Ringee remains the source of
       * truth for availability and bookings when none is connected.
       */
      listCalendars: () =>
        api.get<CalendarIntegrationOption[]>('/calendar/integrations'),

      /**
       * The Ringee calendars an agent may be pointed at. The global calendar is
       * always first; archived ones are not offered.
       */
      listRingeeCalendars: () =>
        api.get<RingeeCalendarOption[]>('/calendar/calendars'),

      /**
       * The numbers this workspace may call from. Eligibility is the server's
       * call, so this is the only list the form and the trigger dialog offer.
       */
      listCallerNumbers: () =>
        api.get<VoiceAgentCallerNumber[]>(`${BASE}/phone-numbers`),

      verifyCredential: (provider: VoiceAgentModelProvider, apiKey: string) =>
        api.post<{ valid: boolean; reason?: string }>(
          `${BASE}/credentials/verify`,
          { provider, apiKey }
        ),

      getCompanyProfile: () =>
        api.get<CompanyProfile | null>(`${BASE}/company-profile`),
      listCompanyContexts: () =>
        api.get<ReusableCompanyContext[]>(`${BASE}/company-contexts`),
      saveCompanyProfile: (body: CompanyProfile) =>
        api.patch<CompanyProfile>(`${BASE}/company-profile`, body),
      generateCompanyDescription: (website: string) =>
        api.post<{ description: string }>(`${BASE}/company-profile/generate`, {
          website
        }),

      list: () => api.get<Paginated<VoiceAgent>>(BASE),
      get: (id: string) => api.get<VoiceAgent>(`${BASE}/${id}`),
      create: (body: SaveAgentBody) => api.post<VoiceAgent>(BASE, body),
      update: (id: string, body: SaveAgentBody) =>
        api.patch<VoiceAgent>(`${BASE}/${id}`, body),
      remove: (id: string) => api.delete<{ deleted: boolean }>(`${BASE}/${id}`),
      setStatus: (id: string, status: 'active' | 'disabled') =>
        api.post<VoiceAgent>(`${BASE}/${id}/status`, { status }),

      listKnowledge: (id: string) =>
        api.get<VoiceAgentKnowledgeSource[]>(`${BASE}/${id}/knowledge`),
      addKnowledgeUrl: (id: string, url: string, label?: string) =>
        api.post<VoiceAgentKnowledgeSource>(`${BASE}/${id}/knowledge/url`, {
          url,
          label
        }),
      addKnowledgeText: (id: string, label: string, content: string) =>
        api.post<VoiceAgentKnowledgeSource>(`${BASE}/${id}/knowledge/text`, {
          label,
          content
        }),
      addKnowledgeDocument: (id: string, file: File) => {
        const form = new FormData();
        form.append('file', file);
        return api.upload<VoiceAgentKnowledgeSource>(
          `${BASE}/${id}/knowledge/document`,
          form
        );
      },
      /** Sources already uploaded on the workspace's other agents. */
      listKnowledgeLibrary: (id: string) =>
        api.get<VoiceAgentKnowledgeLibraryEntry[]>(
          `${BASE}/${id}/knowledge/library`
        ),
      reuseKnowledge: (id: string, sourceId: string) =>
        api.post<VoiceAgentKnowledgeSource>(`${BASE}/${id}/knowledge/reuse`, {
          sourceId
        }),
      removeKnowledge: (id: string, sourceId: string) =>
        api.delete<{ removed: boolean }>(`${BASE}/${id}/knowledge/${sourceId}`),

      startCall: (
        id: string,
        body: {
          to: string;
          from_number_id?: string;
          variables?: Record<string, string>;
          metadata?: Record<string, unknown>;
        }
      ) =>
        api.post<{ id: string; status: string }>(`${BASE}/${id}/calls`, body),
      listCalls: (id: string, page = 1) =>
        api.get<Paginated<VoiceAgentCall>>(`${BASE}/${id}/calls`, {
          page: String(page)
        }),
      getCall: (callId: string) =>
        api.get<VoiceAgentCallResult>(`${BASE}/calls/${callId}`),

      startTestSession: (id: string, variables?: Record<string, string>) =>
        api.post<TestSession>(`${BASE}/${id}/test-session`, { variables }),
      endTestSession: (id: string) =>
        api.delete<{ closed: boolean }>(`${BASE}/${id}/test-session`)
    }),
    [api]
  );
}
