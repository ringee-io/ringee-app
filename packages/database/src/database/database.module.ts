import { ExternalCarrierRepository } from "./repositories/external-carrier.repository";
import { InboundRouteRepository } from "./repositories/inbound-route.repository";
import { RingGroupRepository } from "./repositories/ring-group.repository";
import { InboundRingAttemptRepository } from "./repositories/inbound-ring-attempt.repository";
import { Global, Module } from "@nestjs/common";
import { PrismaService } from "./prisma.service";
import { UserRepository } from "./repositories/user.repository";
import { ChatAuthRepository } from "./repositories/chat.auth.repository";
import { DeletedUserRepository } from "./repositories/deleted.user.respository";
import { CallTranscriptionRepository } from "./repositories/call.transcription.repository";
import { CallRecordingSettingsRepository } from "./repositories/call-recording-settings.repository";
import { CallRepository } from "./repositories/call.repository";
import { TelnyxRatePerMinuteRepository } from "./repositories/telnyx.rate.per.minute.repository";
import { NumberPurchasedRepository } from "./repositories/number.purchased.repository";
import { CallerIdRotationRepository } from "./repositories/caller-id-rotation.repository";
import { ContactRepository } from "./repositories/contact.repository";
import { ContactListRepository } from "./repositories/contact-list.repository";
import { CreditRepository } from "./repositories/credit.repository";
import { CreditAutoReloadRepository } from "./repositories/credit-auto-reload.repository";
import { CreditTopupRepository } from "./repositories/credit-topup.repository";
import { DashboardRepository } from "./repositories/dashboard.repository";
import { DashboardLayoutRepository } from "./repositories/dashboard-layout.repository";
import { UserDeviceRepository } from "./repositories/user.device.repository";
import { RecordingRepository } from "./repositories/recording.repository";
import { PublicRecordingRepository } from "./repositories/public-recording.repository";
import { CallShareLinkRepository } from "./repositories/call-share-link.repository";
import { OrganizationRepository } from "./repositories/organization.repository";
import { SubscriptionRepository } from "./repositories/subscription.repository";
import { CampaignRepository } from "./repositories/campaign.repository";
import { CampaignMemberRepository } from "./repositories/campaign-member.repository";
import { CampaignLeadRepository } from "./repositories/campaign-lead.repository";
import { CampaignListRepository } from "./repositories/campaign-list.repository";
import { CallAttemptRepository } from "./repositories/call-attempt.repository";
import { DispositionRepository } from "./repositories/disposition.repository";
import { RetryRuleRepository } from "./repositories/retry-rule.repository";
import { CallbackTaskRepository } from "./repositories/callback-task.repository";
import { DNCEntryRepository } from "./repositories/dnc-entry.repository";
import { ReminderRepository } from "./repositories/reminder.repository";
import { VoicemailDropAssetRepository } from "./repositories/voicemail-drop-asset.repository";
import { AgentSessionRepository } from "./repositories/agent-session.repository";
import { OutboundAnalyticsRepository } from "./repositories/outbound-analytics.repository";
import { TagRepository } from "./repositories/tag.repository";
import { CallScriptRepository } from "./repositories/call-script.repository";
import { MeetingRepository } from "./repositories/meeting.repository";
import { CalendarRepository } from "./repositories/calendar.repository";
import { CalendarIntegrationRepository } from "./repositories/calendar-integration.repository";
import { CalendarAvailabilityRepository } from "./repositories/calendar-availability.repository";
import { TriggerLoopActionExecutionRepository } from "./repositories/triggerloop-action-execution.repository";
import { TriggerLoopOutboxRepository } from "./repositories/triggerloop-outbox.repository";
import { ProductAnalyticsRepository } from "./repositories/product-analytics.repository";
import { FollowUpActivationRepository } from "./repositories/follow-up-activation.repository";
import { UserActivitySnapshotRepository } from "./repositories/user-activity-snapshot.repository";
import { ContactPhoneRepository } from "./repositories/contact-phone.repository";
import { ContactEmailRepository } from "./repositories/contact-email.repository";
import { CompanyRepository } from "./repositories/company.repository";
import { ContactAffiliationRepository } from "./repositories/contact-affiliation.repository";
import { CrmConnectionRepository } from "./repositories/crm-connection.repository";
import { CrmContactLinkRepository } from "./repositories/crm-contact-link.repository";
import { CrmCompanyLinkRepository } from "./repositories/crm-company-link.repository";
import { CrmCallSyncRepository } from "./repositories/crm-call-sync.repository";
import { CrmOutboxRepository } from "./repositories/crm-outbox.repository";
import { CrmFieldMappingRepository } from "./repositories/crm-field-mapping.repository";
import { CrmMemberLinkRepository } from "./repositories/crm-member-link.repository";
import { EnrichmentConnectionRepository } from "./repositories/enrichment-connection.repository";
import { EnrichmentJobRepository } from "./repositories/enrichment-job.repository";
import { LeadSearchJobRepository } from "./repositories/lead-search-job.repository";
import { CustomFieldRepository } from "./repositories/custom-field.repository";
import { SocialLinkRepository } from "./repositories/social-link.repository";
import { InboxThreadRepository } from "./repositories/inbox-thread.repository";
import { InboxEventRepository } from "./repositories/inbox-event.repository";
import { MessageRepository } from "./repositories/message.repository";
import { MessageEventRepository } from "./repositories/message-event.repository";
import { AiConversationRepository } from "./repositories/ai-conversation.repository";
import { AiMessageRepository } from "./repositories/ai-message.repository";
import { AiToolEventRepository } from "./repositories/ai-tool-event.repository";
import { AssistantUsageRepository } from "./repositories/assistant-usage.repository";
import { CustomIntegrationRepository } from "./repositories/custom-integration.repository";
import {
  CustomIntegrationContactLinkRepository,
  CustomIntegrationCompanyLinkRepository,
} from "./repositories/custom-integration-link.repository";
import { CustomIntegrationInboundRepository } from "./repositories/custom-integration-inbound.repository";
import { CustomIntegrationDeliveryRepository } from "./repositories/custom-integration-delivery.repository";
import { PersonalApiKeyRepository } from "./repositories/personal-api-key.repository";
import { CliAuthRequestRepository } from "./repositories/cli-auth-request.repository";
import { McpUsageRepository } from "./repositories/mcp-usage.repository";
import { CallSessionRepository } from "./repositories/call-session.repository";
import { RegulatoryDocumentRepository } from "./repositories/regulatory-document.repository";
import { NumberRequirementValueRepository } from "./repositories/number-requirement-value.repository";
import { AiPipelineActivationRepository } from "./repositories/ai-pipeline-activation.repository";
import { AiPipelineRunRepository } from "./repositories/ai-pipeline-run.repository";
import { CallAnalysisRepository } from "./repositories/call-analysis.repository";
import { PendingActionRepository } from "./repositories/pending-action.repository";
import { ObjectionInsightRepository } from "./repositories/objection-insight.repository";
import { ObjectionCallAnalysisRepository } from "./repositories/objection-call-analysis.repository";
import { BackofficeRepository } from "./repositories/backoffice.repository";
import { BackofficeCampaignRepository } from "./repositories/backoffice-campaign.repository";
import { SipDeviceRepository } from "./repositories/sip-device.repository";
import { BlockedCallLogRepository } from "./repositories/blocked-call-log.repository";
import { InfrastructureRepository } from "./repositories/infrastructure.repository";
import { FreeTrialCallRequestRepository } from "./repositories/free-trial-call-request.repository";
import { DemoRequestRepository } from "./repositories/demo-request.repository";
import { OfferRepository } from "./repositories/offer.repository";
import { OfferParticipationRepository } from "./repositories/offer-participation.repository";
import { OfferDismissalRepository } from "./repositories/offer-dismissal.repository";
import { OfferEventRepository } from "./repositories/offer-event.repository";
import { OfferStatsRepository } from "./repositories/offer-stats.repository";
import { AiVoiceAgentRepository } from "./repositories/ai-voice-agent.repository";
import { AiVoiceAgentCallRepository } from "./repositories/ai-voice-agent-call.repository";
import { AiVoiceAgentCallDispatchRepository } from "./repositories/ai-voice-agent-call-dispatch.repository";
import { ProviderDispatchHourRepository } from "./repositories/provider-dispatch-hour.repository";
import { ProviderDispatchSettingRepository } from "./repositories/provider-dispatch-setting.repository";
import { AiVoiceAgentAutomationRepository } from "./repositories/ai-voice-agent-automation.repository";
import { AiVoiceAgentHandoffRepository } from "./repositories/ai-voice-agent-handoff.repository";
import { MeetingReminderPolicyRepository } from "./repositories/meeting-reminder-policy.repository";
import { MeetingReminderExecutionRepository } from "./repositories/meeting-reminder-execution.repository";
import { MeetingEmailDeliveryRepository } from "./repositories/meeting-email-delivery.repository";
import { WorkspaceCompanyProfileRepository } from "./repositories/workspace-company-profile.repository";

const databaseProviders = [
  PrismaService,
  UserRepository,
  ChatAuthRepository,
  DeletedUserRepository,
  CallRepository,
  CallTranscriptionRepository,
  CallRecordingSettingsRepository,
  TelnyxRatePerMinuteRepository,
  NumberPurchasedRepository,
  CallerIdRotationRepository,
  ContactRepository,
  ContactListRepository,
  CreditRepository,
  CreditAutoReloadRepository,
  CreditTopupRepository,
  DashboardRepository,
  DashboardLayoutRepository,
  UserDeviceRepository,
  RecordingRepository,
  PublicRecordingRepository,
  CallShareLinkRepository,
  OrganizationRepository,
  SubscriptionRepository,
  CampaignRepository,
  CampaignMemberRepository,
  CampaignLeadRepository,
  CampaignListRepository,
  CallAttemptRepository,
  DispositionRepository,
  RetryRuleRepository,
  CallbackTaskRepository,
  DNCEntryRepository,
  ReminderRepository,
  VoicemailDropAssetRepository,
  AgentSessionRepository,
  OutboundAnalyticsRepository,
  TagRepository,
  MeetingRepository,
  CalendarRepository,
  CalendarIntegrationRepository,
  CalendarAvailabilityRepository,
  TriggerLoopActionExecutionRepository,
  TriggerLoopOutboxRepository,
  ProductAnalyticsRepository,
  FollowUpActivationRepository,
  UserActivitySnapshotRepository,
  ContactPhoneRepository,
  ContactEmailRepository,
  CompanyRepository,
  ContactAffiliationRepository,
  CrmConnectionRepository,
  CrmContactLinkRepository,
  CrmCompanyLinkRepository,
  CrmCallSyncRepository,
  CrmOutboxRepository,
  CrmFieldMappingRepository,
  CrmMemberLinkRepository,
  EnrichmentConnectionRepository,
  EnrichmentJobRepository,
  LeadSearchJobRepository,
  CustomFieldRepository,
  SocialLinkRepository,
  CallScriptRepository,
  InboxThreadRepository,
  InboxEventRepository,
  MessageRepository,
  MessageEventRepository,
  AiConversationRepository,
  AiMessageRepository,
  AiToolEventRepository,
  AssistantUsageRepository,
  CustomIntegrationRepository,
  CustomIntegrationContactLinkRepository,
  CustomIntegrationCompanyLinkRepository,
  CustomIntegrationInboundRepository,
  CustomIntegrationDeliveryRepository,
  PersonalApiKeyRepository,
  CliAuthRequestRepository,
  McpUsageRepository,
  CallSessionRepository,
  RegulatoryDocumentRepository,
  NumberRequirementValueRepository,
  AiPipelineActivationRepository,
  AiPipelineRunRepository,
  CallAnalysisRepository,
  PendingActionRepository,
  ObjectionInsightRepository,
  ObjectionCallAnalysisRepository,
  BackofficeRepository,
  BackofficeCampaignRepository,
  ExternalCarrierRepository,
  SipDeviceRepository,
  BlockedCallLogRepository,
  InfrastructureRepository,
  FreeTrialCallRequestRepository,
  DemoRequestRepository,
  OfferRepository,
  OfferParticipationRepository,
  OfferDismissalRepository,
  OfferEventRepository,
  OfferStatsRepository,
  InfrastructureRepository,
  AiVoiceAgentRepository,
  AiVoiceAgentCallRepository,
  AiVoiceAgentCallDispatchRepository,
  ProviderDispatchHourRepository,
  ProviderDispatchSettingRepository,
  AiVoiceAgentAutomationRepository,
  AiVoiceAgentHandoffRepository,
  MeetingReminderPolicyRepository,
  MeetingReminderExecutionRepository,
  MeetingEmailDeliveryRepository,
  WorkspaceCompanyProfileRepository,
  // Inbound call routing
  InboundRouteRepository,
  RingGroupRepository,
  InboundRingAttemptRepository,
];

@Global()
@Module({
  providers: databaseProviders,
  exports: databaseProviders,
})
export class DatabaseModule {}
