import { QualificationCampaignService } from "./outbound/qualification-campaign.service";
import { ExternalCarrierService } from "./external-carrier/external-carrier.service";
import {
  AiReceptionistDestinationHandler,
  DeskPhoneDestinationHandler,
  InboundCallRouterService,
  InboundRingService,
  InboundRouteResolverService,
  InboundRouteService,
  IvrDestinationHandler,
  RingGroupDestinationHandler,
  RingGroupService,
  UserDestinationHandler,
} from "./inbound-routing";
import { Global, Module, Provider } from "@nestjs/common";
import { UserService } from "./user.service";
import {
  EMAIL_PROVIDER,
  PRODUCT_ANALYTICS_PROVIDER,
  createProductAnalyticsProvider,
  ResendProvider,
  AuthModule,
  NotificationModule,
  TelephonyModule,
  RealtimeModule,
  RedisModule,
  StripeModule,
  CrmModule,
  CryptoModule,
  EnrichmentModule,
  AiAgentsPlatformModule,
  DeepgramModule,
  TemporalModule,
  VoiceAgentModule,
} from "@ringee/platform";
import { ChatAuthService } from "./chat.auth.service";
import { CallTranscriptionService } from "./call.transcription.service";
import { CallService } from "./call.service";
import { NumberPurchasedService } from "./number.purchased.service";
import { RegulatoryDocumentService } from "./regulatory-document.service";
import { ContactService } from "./contact.service";
import { ContactListService } from "./contact-lists";
import { CallerIdService } from "./caller.id.service";
import { CallerIdRotationService } from "./caller-id-rotation/caller-id-rotation.service";
import { CreditService } from "./credit.service";
import { CreditBalanceAlertService } from "./credit-balance-alert.service";
import { EncryptionKeyService } from "./encryption-key.service";
import { TelephonyRateService } from "./telephony-rate.service";
import { NumberPricingCatalogService } from "./number-pricing-catalog.service";
import { MobileReadService } from "./mobile";
import { DashboardService } from "./dashboard.service";
import { DashboardLayoutService } from "./dashboard-layout.service";
import { UserDeviceService } from "./user.device.service";
import { RecordingService } from "./recording.service";
import { RecordingProcessingService } from "./recording-processing.service";
import { OrganizationService } from "./organization.service";
import { SubscriptionService } from "./subscription.service";
import { BillingNotificationService } from "./billing-notification.service";
import { CampaignService } from "./campaign.service";
import { CampaignLeadWriteService } from "./campaign-lead-write.service";
import { TagService } from "./tag.service";
import { CallScriptService } from "./call-script.service";
import { OnboardingService } from "./onboarding.service";
import { ProductAnalyticsService } from "./analytics/product-analytics.service";
import { FreeTrialService } from "./free-trial.service";
import { DemoRequestReviewService, DemoRequestService } from "./demo-requests";
import { AccountProvisioningService } from "./accounts";
import {
  OfferService,
  OfferAdminService,
  OfferContextBuilder,
  OfferEligibilityEngine,
  OfferRewardCalculator,
  OfferRewardService,
  OfferActionService,
  OfferPresenter,
  OfferAnalyticsService,
} from "./offers";
import { MeetingService } from "./meeting.service";
import { MeetingEmailService } from "./meeting-email.service";
import { MyDayService } from "./my-day";
import {
  AppointmentBookingBlueprint,
  LeadQualificationBlueprint,
  LeadQualificationService,
  CompanyProfileService,
  ReceptionistBlueprint,
  RemindersNotificationsBlueprint,
  VoiceAgentBillingService,
  VoiceAgentBlueprintRegistry,
  VoiceAgentCallService,
  VoiceAgentKnowledgeService,
  VoiceAgentHumanSupportService,
  VoiceCloneReadingSampleService,
  VoiceAgentResultService,
  VoiceAgentService,
  VoiceAgentTestSessionService,
  VoiceAgentToolService,
  VOICE_AGENT_BLUEPRINTS,
  MeetingReminderCallService,
  VoiceAgentAutomationService,
  VoiceAgentConversationContextService,
  VoiceAgentHandoffService,
} from "./voice-agents";
import { CalendarService } from "./calendar.service";
import {
  ComplianceService,
  DispositionService,
  RetryEngine,
  CallbackService,
  AgentSessionService,
  LeadQueueService,
  CallAttemptService,
  DialerOrchestrationService,
  VoicemailDropService,
  OutboundAnalyticsService,
  CampaignConfigService,
  SSEBridgeService,
  CampaignMemberService,
} from "./outbound";
import { AttioAppService } from "./attio-app.service";
import {
  CrmConnectionService,
  CrmOdooConnectionService,
  CrmOAuthService,
  CrmMatchingService,
  CrmCallLogService,
  CrmSyncService,
  CrmStatusService,
  CrmFieldMappingService,
  CrmContactSyncService,
  CrmCompanySyncService,
  CrmNoteSyncService,
  CrmTaskSyncService,
  CrmBulkSyncService,
  CrmMeetingSyncService,
  CrmRecordingUploadService,
  CrmMemberLinkService,
} from "./crm";
import {
  EnrichmentConnectionService,
  EnrichmentMergeService,
  EnrichmentService,
  EnrichmentDrainService,
  LeadSearchService,
  CustomFieldsService,
} from "./enrichment";
import {
  InboxTimelineService,
  MessageService,
  MissedCallNotificationService,
} from "./inbox";
import {
  EmailReminderChannel,
  PushReminderChannel,
  REMINDER_CHANNELS,
  ReminderService,
} from "./reminders";
import {
  AgentRegistry,
  AiChatOrchestrator,
  AiConfirmationService,
  AiContextBuilder,
  AiConversationService,
  AiSummarizerService,
  PastBuyerAnalyzerService,
  ProspectDedupService,
  ProspectingExpertAgent,
  ProspectingTools,
  ProspectScoringService,
} from "./ai-agents";
import {
  CustomIntegrationService,
  CustomIntegrationAuthService,
  CustomIntegrationInboundService,
  CustomIntegrationOutboundService,
  CustomIntegrationDeliveryService,
  CustomIntegrationFailureNotifierService,
  CustomIntegrationClickToCallService,
} from "./custom-integrations";
import {
  CliAuthService,
  McpAccessService,
  McpUsageService,
  PersonalApiKeyService,
} from "./mcp-access";
import { AssistantUsageService } from "./assistant";
import {
  CallSessionService,
  CallSessionAccessTokenService,
} from "./call-session";
import { CallShareService } from "./call-share";
import {
  CallRecordingSettingsService,
  TranscriptionService,
} from "./transcription";
import {
  PIPELINE_DEFINITIONS,
  PipelineContextResolver,
  CallAnalysisService,
  PipelineRegistry,
  PipelineActivationService,
  PipelineResultsService,
  PipelineRunService,
  PendingActionService,
  PipelineFanoutService,
  AiPipelineCreditService,
  FollowUpAiBatchService,
  FollowUpRecommendationsPipeline,
  ObjectionCallExtractionService,
  ObjectionAiBatchService,
  ObjectionIntelligencePipeline,
  ObjectionInsightService,
} from "./ai-pipeline";
import { BackofficeService } from "./backoffice.service";
import { BackofficeCampaignService } from "./backoffice-campaign.service";
import { SipDeviceService, DeskPhoneCallService } from "./sip-device";
import { InfrastructureService } from "./infrastructure";
import {
  SdkPublishableKeyService,
  SdkEmailAuthService,
  SdkSessionService,
  SdkCallerIdResolver,
  SdkContactResolver,
  SdkTelnyxTokenService,
  SdkCallService,
} from "./sdk";
import {
  ActiveCallTerminationService,
  ConcurrentCallGuardService,
  StaleCallSweeperService,
} from "./security";
import {
  DialPacingService,
  DispatchAlertService,
  DispatchKickService,
  DispatchMaintenanceService,
  DispatchQueueService,
  DispatchSettingsService,
  DispatchStatsService,
} from "./dispatch";

const servicesProviders = [
  UserService,
  ChatAuthService,
  CallTranscriptionService,
  CallService,
  NumberPurchasedService,
  RegulatoryDocumentService,
  ContactService,
  ContactListService,
  CallerIdService,
  CallerIdRotationService,
  CreditService,
  CreditBalanceAlertService,
  EncryptionKeyService,
  TelephonyRateService,
  NumberPricingCatalogService,
  MobileReadService,
  DashboardService,
  DashboardLayoutService,
  UserDeviceService,
  RecordingService,
  OrganizationService,
  SubscriptionService,
  BillingNotificationService,
  CampaignService,
  CampaignLeadWriteService,
  TagService,
  CallScriptService,
  OnboardingService,
  ProductAnalyticsService,
  FreeTrialService,
  DemoRequestService,
  DemoRequestReviewService,
  AccountProvisioningService,
  OfferService,
  OfferAdminService,
  OfferContextBuilder,
  OfferEligibilityEngine,
  OfferRewardCalculator,
  OfferRewardService,
  OfferActionService,
  OfferPresenter,
  OfferAnalyticsService,
  MeetingService,
  CalendarService,
  // "My day" on the Call page (today queue + day summary)
  MyDayService,
  // Outbound system services
  ComplianceService,
  DispositionService,
  RetryEngine,
  CallbackService,
  AgentSessionService,
  LeadQueueService,
  CallAttemptService,
  DialerOrchestrationService,
  VoicemailDropService,
  OutboundAnalyticsService,
  CampaignConfigService,
  CampaignMemberService,
  SSEBridgeService,
  // CRM services
  CrmConnectionService,
  CrmOdooConnectionService,
  CrmOAuthService,
  CrmMatchingService,
  CrmCallLogService,
  CrmSyncService,
  CrmStatusService,
  CrmFieldMappingService,
  CrmContactSyncService,
  CrmCompanySyncService,
  CrmNoteSyncService,
  CrmTaskSyncService,
  CrmBulkSyncService,
  CrmMeetingSyncService,
  CrmRecordingUploadService,
  CrmMemberLinkService,
  // Attio App SDK integration
  AttioAppService,
  // Data Enrichment & Lead Search
  EnrichmentConnectionService,
  EnrichmentMergeService,
  EnrichmentService,
  EnrichmentDrainService,
  LeadSearchService,
  CustomFieldsService,
  // Inbox / messaging
  InboxTimelineService,
  MessageService,
  MissedCallNotificationService,
  // Reminders
  ReminderService,
  EmailReminderChannel,
  PushReminderChannel,
  // Ringee AI
  ProspectScoringService,
  PastBuyerAnalyzerService,
  ProspectDedupService,
  ProspectingTools,
  ProspectingExpertAgent,
  AgentRegistry,
  AiContextBuilder,
  AiConversationService,
  AiSummarizerService,
  AiChatOrchestrator,
  AiConfirmationService,
  // Custom Integrations
  CustomIntegrationService,
  CustomIntegrationAuthService,
  CustomIntegrationInboundService,
  CustomIntegrationOutboundService,
  CustomIntegrationDeliveryService,
  CustomIntegrationFailureNotifierService,
  CustomIntegrationClickToCallService,
  // MCP / CLI access (personal API keys, OAuth, `ringee login`, usage)
  PersonalApiKeyService,
  McpAccessService,
  CliAuthService,
  McpUsageService,
  // Call Sessions (magic-link dialing)
  CallSessionService,
  CallSessionAccessTokenService,
  // Public call links (CALL-017)
  CallShareService,
  // Call Recording & Transcription
  // (TranscriptionMediaGateway is registered only in the backend app so the
  //  Telnyx media WS server binds a single port — see RoutesModule.)
  CallRecordingSettingsService,
  TranscriptionService,
  // Recording post-processing pipeline (runs as a Temporal activity in
  // apps/orchestrator)
  RecordingProcessingService,
  // AI Pipeline & Pending Actions
  PipelineContextResolver,
  CallAnalysisService,
  PipelineRegistry,
  PipelineActivationService,
  PipelineRunService,
  PendingActionService,
  PipelineResultsService,
  PipelineFanoutService,
  AiPipelineCreditService,
  FollowUpAiBatchService,
  FollowUpRecommendationsPipeline,
  // AI Pipeline — Objection Intelligence
  ObjectionCallExtractionService,
  ObjectionAiBatchService,
  ObjectionIntelligencePipeline,
  ObjectionInsightService,
  // Backoffice (super admin)
  BackofficeService,
  BackofficeCampaignService,
  AssistantUsageService,
  // Desk Phones (SIP Devices)
  ExternalCarrierService,
  SipDeviceService,
  DeskPhoneCallService,
  // Inbound call routing (number → route → destination → ring)
  InboundRouteResolverService,
  InboundCallRouterService,
  InboundRingService,
  UserDestinationHandler,
  RingGroupDestinationHandler,
  DeskPhoneDestinationHandler,
  IvrDestinationHandler,
  AiReceptionistDestinationHandler,
  InboundRouteService,
  RingGroupService,
  // Ringee Infra (visual architecture console)
  InfrastructureService,
  // Ringee Dialer SDK (publishable keys, agent OTP auth, call authorize)
  SdkPublishableKeyService,
  SdkEmailAuthService,
  SdkSessionService,
  SdkCallerIdResolver,
  SdkContactResolver,
  SdkTelnyxTokenService,
  SdkCallService,
  // Account enforcement (ban / forced disconnect) + one-call-at-a-time rule
  ActiveCallTerminationService,
  ConcurrentCallGuardService,
  StaleCallSweeperService,
  // Outbound call pacing and the dispatch queue (CPS-001..CPS-012)
  DialPacingService,
  DispatchKickService,
  DispatchQueueService,
  DispatchSettingsService,
  DispatchStatsService,
  DispatchAlertService,
  DispatchMaintenanceService,
  QualificationCampaignService,
  // AI Voice Agents
  LeadQualificationBlueprint,
  LeadQualificationService,
  AppointmentBookingBlueprint,
  RemindersNotificationsBlueprint,
  ReceptionistBlueprint,
  VoiceAgentBlueprintRegistry,
  VoiceAgentService,
  VoiceAgentCallService,
  VoiceAgentResultService,
  VoiceAgentBillingService,
  VoiceAgentTestSessionService,
  VoiceAgentKnowledgeService,
  VoiceAgentHumanSupportService,
  VoiceCloneReadingSampleService,
  VoiceAgentToolService,
  CompanyProfileService,
  // AI Voice Agent automations (the "Ringee IA Voice Agents" rail)
  VoiceAgentConversationContextService,
  VoiceAgentHandoffService,
  MeetingReminderCallService,
  VoiceAgentAutomationService,
  MeetingEmailService,
];

/**
 * Pipeline registry source of truth. Adding a pipeline = implement its
 * AiPipelineDefinition, add the class to servicesProviders, and add it here
 * (one line). Nothing in the pipeline core changes.
 */
const pipelineDefinitionsProvider: Provider = {
  provide: PIPELINE_DEFINITIONS,
  useFactory: (
    followUp: FollowUpRecommendationsPipeline,
    objection: ObjectionIntelligencePipeline,
  ) => [followUp, objection],
  inject: [FollowUpRecommendationsPipeline, ObjectionIntelligencePipeline],
};

/**
 * Blueprint registry source of truth. Adding an agent type = implement its
 * blueprint, add the class to servicesProviders, and add it here (one line).
 */
const voiceAgentBlueprintsProvider: Provider = {
  provide: VOICE_AGENT_BLUEPRINTS,
  useFactory: (
    appointments: AppointmentBookingBlueprint,
    reminders: RemindersNotificationsBlueprint,
    receptionist: ReceptionistBlueprint,
    qualification: LeadQualificationBlueprint,
  ) => [appointments, reminders, receptionist, qualification],
  inject: [
    AppointmentBookingBlueprint,
    RemindersNotificationsBlueprint,
    ReceptionistBlueprint,
    LeadQualificationBlueprint,
  ],
};

const reminderChannelsProvider: Provider = {
  provide: REMINDER_CHANNELS,
  useFactory: (email: EmailReminderChannel, push: PushReminderChannel) => [
    email,
    push,
  ],
  inject: [EmailReminderChannel, PushReminderChannel],
};

const allProviders: Provider[] = [
  { provide: EMAIL_PROVIDER, useClass: ResendProvider },
  // Product analytics and scoped error tracking (Stage 4B): PostHog when a
  // project token is configured, a disabled provider otherwise.
  {
    provide: PRODUCT_ANALYTICS_PROVIDER,
    useFactory: createProductAnalyticsProvider,
  },
  ...servicesProviders,
  reminderChannelsProvider,
  pipelineDefinitionsProvider,
  voiceAgentBlueprintsProvider,
];

@Global()
@Module({
  imports: [
    AuthModule,
    NotificationModule,
    TelephonyModule,
    // InboundRingService offers a call to a member's live sessions and tells
    // the losers to stop; every app that resolves a service needs it.
    RealtimeModule,
    StripeModule,
    CrmModule,
    EnrichmentModule,
    RedisModule,
    CryptoModule,
    AiAgentsPlatformModule,
    DeepgramModule,
    TemporalModule,
    VoiceAgentModule,
  ],
  providers: allProviders,
  exports: [...allProviders, NotificationModule],
})
export class ServicesModule {}
