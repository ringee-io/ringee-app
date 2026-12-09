import { Injectable } from "@nestjs/common";
import type {
  VoiceClone,
  VoiceCloneInput,
  VoiceAgentAnsweredBy,
  VoiceAgentAssistant,
  VoiceAgentAssistantWriteFence,
  VoiceAgentCallHandle,
  VoiceAgentCallingAppSettings,
  VoiceAgentCallRequest,
  VoiceAgentInboundRequest,
  VoiceAgentConfig,
  VoiceAgentConversation,
  VoiceAgentEmbeddingStatus,
  VoiceAgentInsightDefinition,
  VoiceAgentInsightDelivery,
  VoiceAgentInsightGroupSettings,
  VoiceAgentProvider,
  VoiceAgentRecording,
  VoiceAgentRecordingQuery,
  VoiceAgentTranscriptTurn,
  VoiceAgentUsageQuery,
  VoiceAgentUsageRecord,
  VoiceAgentVoice,
  VoiceAgentHandoffMode,
} from "./interfaces/voice-agent.provider";
import { TelnyxVoiceAgentService } from "./telnyx/telnyx.voice-agent.service";

/**
 * The dispatcher every service talks to. One `telnyx` case today; a second
 * voice-AI provider plugs in at `getServiceProvider()` without the domain
 * learning about it — the same shape as `TelephonyService`.
 */
@Injectable()
export class VoiceAgentProviderService implements VoiceAgentProvider {
  constructor(private readonly telnyx: TelnyxVoiceAgentService) {}

  private getServiceProvider(provider = "telnyx"): VoiceAgentProvider {
    switch (provider) {
      default:
        return this.telnyx;
    }
  }

  assistantHandoffMode(): VoiceAgentHandoffMode {
    return this.getServiceProvider().assistantHandoffMode();
  }

  createAssistant(config: VoiceAgentConfig): Promise<VoiceAgentAssistant> {
    return this.getServiceProvider().createAssistant(config);
  }

  updateAssistant(
    assistantId: string,
    config: VoiceAgentConfig,
    writeFence?: VoiceAgentAssistantWriteFence,
  ): Promise<VoiceAgentAssistant> {
    return this.getServiceProvider().updateAssistant(
      assistantId,
      config,
      writeFence,
    );
  }

  getAssistant(assistantId: string): Promise<VoiceAgentAssistant | null> {
    return this.getServiceProvider().getAssistant(assistantId);
  }

  deleteAssistant(assistantId: string): Promise<void> {
    return this.getServiceProvider().deleteAssistant(assistantId);
  }

  configureTestAccess(
    assistantId: string,
    options: {
      enabled: boolean;
      dynamicVariables?: Record<string, string>;
    },
  ): Promise<void> {
    return this.getServiceProvider().configureTestAccess(assistantId, options);
  }

  startCall(request: VoiceAgentCallRequest): Promise<VoiceAgentCallHandle> {
    return this.getServiceProvider().startCall(request);
  }

  startInboundCall(request: VoiceAgentInboundRequest) {
    return this.getServiceProvider().startInboundCall(request);
  }

  stopInboundAssistant(callControlId: string, commandId: string) {
    return this.getServiceProvider().stopInboundAssistant(
      callControlId,
      commandId,
    );
  }

  configureCallingApp(
    callingAppId: string,
    settings: VoiceAgentCallingAppSettings,
  ): Promise<void> {
    return this.getServiceProvider().configureCallingApp(
      callingAppId,
      settings,
    );
  }

  createInsightGroup(group: VoiceAgentInsightGroupSettings): Promise<string> {
    return this.getServiceProvider().createInsightGroup(group);
  }

  updateInsightGroup(
    groupId: string,
    group: VoiceAgentInsightGroupSettings,
  ): Promise<void> {
    return this.getServiceProvider().updateInsightGroup(groupId, group);
  }

  deleteInsightGroup(groupId: string): Promise<void> {
    return this.getServiceProvider().deleteInsightGroup(groupId);
  }

  createInsight(
    groupId: string,
    definition: VoiceAgentInsightDefinition,
  ): Promise<string> {
    return this.getServiceProvider().createInsight(groupId, definition);
  }

  updateInsight(
    insightId: string,
    definition: VoiceAgentInsightDefinition,
  ): Promise<void> {
    return this.getServiceProvider().updateInsight(insightId, definition);
  }

  deleteInsight(groupId: string, insightId: string): Promise<void> {
    return this.getServiceProvider().deleteInsight(groupId, insightId);
  }

  storeSecret(identifier: string, token: string): Promise<string> {
    return this.getServiceProvider().storeSecret(identifier, token);
  }

  deleteSecret(identifier: string): Promise<void> {
    return this.getServiceProvider().deleteSecret(identifier);
  }

  cloneVoice(input: VoiceCloneInput): Promise<VoiceClone> {
    return this.getServiceProvider().cloneVoice(input);
  }

  listClonedVoices(): Promise<VoiceClone[]> {
    return this.getServiceProvider().listClonedVoices();
  }

  listVoices(): Promise<VoiceAgentVoice[]> {
    return this.getServiceProvider().listVoices();
  }

  renderVoicePreview(
    voiceId: string,
    text: string,
  ): Promise<{ audio: Buffer; contentType: string }> {
    return this.getServiceProvider().renderVoicePreview(voiceId, text);
  }

  parseInsightWebhook(body: unknown): VoiceAgentInsightDelivery | null {
    return this.getServiceProvider().parseInsightWebhook(body);
  }

  parseMachineDetection(body: unknown): VoiceAgentAnsweredBy | null {
    return this.getServiceProvider().parseMachineDetection(body);
  }

  fetchTranscript(conversationId: string): Promise<VoiceAgentTranscriptTurn[]> {
    return this.getServiceProvider().fetchTranscript(conversationId);
  }

  fetchUsageRecords(
    query: VoiceAgentUsageQuery,
  ): Promise<VoiceAgentUsageRecord[]> {
    return this.getServiceProvider().fetchUsageRecords(query);
  }

  fetchRecordings(
    query: VoiceAgentRecordingQuery,
  ): Promise<VoiceAgentRecording[]> {
    return this.getServiceProvider().fetchRecordings(query);
  }

  fetchConversation(
    conversationId: string,
  ): Promise<VoiceAgentConversation | null> {
    return this.getServiceProvider().fetchConversation(conversationId);
  }

  createKnowledgeStore(store: string): Promise<void> {
    return this.getServiceProvider().createKnowledgeStore(store);
  }

  deleteKnowledgeStore(store: string): Promise<void> {
    return this.getServiceProvider().deleteKnowledgeStore(store);
  }

  putKnowledgeDocument(
    store: string,
    fileName: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    return this.getServiceProvider().putKnowledgeDocument(
      store,
      fileName,
      body,
      contentType,
    );
  }

  readKnowledgeDocument(
    store: string,
    fileName: string,
  ): Promise<{ body: Buffer; contentType: string }> {
    return this.getServiceProvider().readKnowledgeDocument(store, fileName);
  }

  deleteKnowledgeDocument(store: string, fileName: string): Promise<void> {
    return this.getServiceProvider().deleteKnowledgeDocument(store, fileName);
  }

  indexKnowledgeStore(store: string): Promise<string> {
    return this.getServiceProvider().indexKnowledgeStore(store);
  }

  indexKnowledgeUrl(store: string, url: string): Promise<string> {
    return this.getServiceProvider().indexKnowledgeUrl(store, url);
  }

  getIndexingStatus(taskId: string): Promise<VoiceAgentEmbeddingStatus> {
    return this.getServiceProvider().getIndexingStatus(taskId);
  }
}
