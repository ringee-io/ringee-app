import { ExternalCarrierController } from "./external-carrier.controller";
import { InboundRouteController } from "./inbound-route.controller";
import { RingGroupController } from "./ring-group.controller";
import { InboundCallController } from "./inbound-call.controller";
import { Module } from "@nestjs/common";
import { SseRateLimitGuard } from "../guards/sse-rate-limit.guard";
import { SharedCallRateLimitGuard } from "../guards/shared-call-rate-limit.guard";
import { ChatAuthController } from "./chat.auth.controller";
import { WhatsappController } from "./whatsapp.controller";
import { McpModule } from "../../mcp/mcp.module";
import {
  AiModule,
  ChatModule,
  TelephonyModule,
  StripeModule,
  NotificationModule,
  DeepgramModule,
  RedisModule,
  RealtimeModule,
} from "@ringee/platform";
import { TranscriptionMediaGateway } from "@ringee/services";
import { ClerkController } from "./clerk.controller";
import { CallController } from "./call.controller";
import { WebRTCController } from "./webrtc.controller";
import { TelephonyController } from "./telephony.controller";
import { ContactController } from "./contact.controller";
import { ContactListController } from "./contact-list.controller";
import { StripeController } from "./stripe.controller";
import { CreditController } from "./credit.controller";
import { DashboardController } from "./dashboard.controller";
import { MyDayController } from "./my-day.controller";
import { DashboardLayoutController } from "./dashboard-layout.controller";
import { UserController } from "./user.controller";
import { RecordingsController } from "./recordings.controller";
import { SubscriptionController } from "./subscription.controller";
import { EncryptionController } from "./encryption.controller";
import { CampaignController } from "./campaign.controller";
import { DispositionController } from "./disposition.controller";
import { DialerController } from "./dialer.controller";
import { DNCController } from "./dnc.controller";
import { CallbackController } from "./callback.controller";
import { VoicemailAssetController } from "./voicemail-asset.controller";
import { OutboundAnalyticsController } from "./outbound-analytics.controller";
import { TagController, ContactTagController } from "./tag.controller";
import { CallScriptController } from "./call-script.controller";
import { OnboardingController } from "./onboarding.controller";
import { MeetingController } from "./meeting.controller";
import { CalendarController } from "./calendar.controller";
import { TriggerLoopModule } from "../../triggerloop/triggerloop.module";
import { CrmController } from "./crm.controller";
import { AttioAppController } from "./attio-app.controller";
import { EnrichmentController } from "./enrichment.controller";
import { CustomFieldsController } from "./custom-fields.controller";
import { EnrichmentFeatureGuard } from "../guards/enrichment-feature.guard";
import { InboxController } from "./inbox.controller";
import { MessagingWebhookController } from "./messaging.webhook.controller";
import { ReminderController } from "./reminder.controller";
import { RingeeAiController } from "./ringee-ai.controller";
import { MobileController } from "./mobile.controller";
import { CustomIntegrationsController } from "./custom-integrations.controller";
import { CustomIntegrationsWebhookController } from "./custom-integrations.webhook.controller";
import { McpController } from "./mcp.controller";
import { McpChatgptController } from "./mcp.chatgpt.controller";
import { CliAuthController } from "./cli-auth.controller";
import { PersonalApiKeyController } from "./personal-api-key.controller";
import { CallSessionController } from "./call-session.controller";
import { CallShareController } from "./call-share.controller";
import { SharedCallController } from "./shared-call.controller";
import { WellKnownController } from "./well-known.controller";
import { CallRecordingSettingsController } from "./call-recording-settings.controller";
import { TranscriptionController } from "./transcription.controller";
import { AiPipelineController } from "./ai-pipeline.controller";
import { AiVoiceAgentController } from "./ai-voice-agent.controller";
import { AiVoiceAgentWebhookController } from "./ai-voice-agent-webhook.controller";
import { AiVoiceAgentToolController } from "./ai-voice-agent-tool.controller";
import { AiVoiceAgentAccessController } from "./ai-voice-agent-access.controller";
import { ProductAnalyticsController } from "./product-analytics.controller";
import { AiVoiceAgentAutomationController } from "./ai-voice-agent-automation.controller";
import { ObjectionInsightController } from "./objection-insight.controller";
import { PendingActionController } from "./pending-action.controller";
import { ExtensionController } from "./extension.controller";
import { BackofficeController } from "./backoffice.controller";
import { BackofficeAccessController } from "./backoffice-access.controller";
import { BackofficeCampaignsController } from "./backoffice-campaigns.controller";
import { BackofficeDispatchController } from "./backoffice-dispatch.controller";
import { BackofficeOffersController } from "./backoffice-offers.controller";
import { OfferController } from "./offer.controller";
import { CallerIdRotationController } from "./caller-id-rotation.controller";
import { SipDeviceController } from "./sip-device.controller";
import { DeskPhoneWebhookController } from "./desk-phone.webhook.controller";
import { FreeTrialController } from "./free-trial.controller";
import { DemoRequestController } from "./demo-request.controller";
import { InfrastructureController } from "./infrastructure.controller";
import { StripeAbuseProtectionService } from "./stripe-abuse-protection.service";
import { UserAccessEnforcementService } from "./user-access-enforcement.service";
import { PublicAiVoiceAgentController } from "./public-api.controller";
import { PublicContactsController } from "./public-contacts.controller";
import { PublicCallsController } from "./public-calls.controller";
import { PublicCallbacksController } from "./public-callbacks.controller";
import { PublicCampaignsController } from "./public-campaigns.controller";
import { PublicContactListsController } from "./public-contact-lists.controller";
import { PublicDncController } from "./public-dnc.controller";
import { PublicMeetingsController } from "./public-meetings.controller";
import { PublicWorkspaceController } from "./public-workspace.controller";
import { PublicCapabilitiesController } from "./public-capabilities.controller";
import { CustomIntegrationApiKeyGuard } from "../guards/custom-integration-api-key.guard";
import { PublicApiRateLimitGuard } from "../guards/public-api-rate-limit.guard";
import { PersonalApiKeyGuard } from "../guards/personal-api-key.guard";
import { McpAuthGuard } from "../guards/mcp-auth.guard";

@Module({
  controllers: [
    ChatAuthController,
    WhatsappController,
    ClerkController,
    CallController,
    WebRTCController,
    TelephonyController,
    ContactController,
    ContactListController,
    StripeController,
    CreditController,
    DashboardController,
    MyDayController,
    DashboardLayoutController,
    UserController,
    RecordingsController,
    SubscriptionController,
    EncryptionController,
    CampaignController,
    DispositionController,
    DialerController,
    DNCController,
    CallbackController,
    VoicemailAssetController,
    OutboundAnalyticsController,
    TagController,
    ContactTagController,
    CallScriptController,
    OnboardingController,
    MeetingController,
    CalendarController,
    CrmController,
    AttioAppController,
    EnrichmentController,
    CustomFieldsController,
    InboxController,
    MessagingWebhookController,
    ReminderController,
    RingeeAiController,
    MobileController,
    CustomIntegrationsController,
    CustomIntegrationsWebhookController,
    // Register the static /mcp/chatgpt routes BEFORE McpController's
    // /mcp/:id/* param routes, or "chatgpt" would be captured as an :id.
    McpChatgptController,
    McpController,
    CliAuthController,
    PersonalApiKeyController,
    CallSessionController,
    CallShareController,
    SharedCallController,
    WellKnownController,
    CallRecordingSettingsController,
    TranscriptionController,
    AiPipelineController,
    AiVoiceAgentController,
    AiVoiceAgentWebhookController,
    AiVoiceAgentToolController,
    AiVoiceAgentAccessController,
    ProductAnalyticsController,
    AiVoiceAgentAutomationController,
    ObjectionInsightController,
    PendingActionController,
    ExtensionController,
    BackofficeController,
    BackofficeAccessController,
    BackofficeCampaignsController,
    BackofficeDispatchController,
    BackofficeOffersController,
    OfferController,
    CallerIdRotationController,
    SipDeviceController,
    ExternalCarrierController,
    DeskPhoneWebhookController,
    InboundRouteController,
    RingGroupController,
    InboundCallController,
    InfrastructureController,
    FreeTrialController,
    DemoRequestController,
    PublicAiVoiceAgentController,
    PublicContactsController,
    PublicCallsController,
    PublicCallbacksController,
    PublicCampaignsController,
    PublicContactListsController,
    PublicDncController,
    PublicMeetingsController,
    PublicWorkspaceController,
    PublicCapabilitiesController,
  ],
  // TranscriptionMediaGateway lives here (not in the shared ServicesModule) so
  // the Telnyx media-stream WS server binds its port only in the API process.
  providers: [
    SseRateLimitGuard,
    SharedCallRateLimitGuard,
    EnrichmentFeatureGuard,
    TranscriptionMediaGateway,
    StripeAbuseProtectionService,
    UserAccessEnforcementService,
    CustomIntegrationApiKeyGuard,
    PublicApiRateLimitGuard,
    PersonalApiKeyGuard,
    McpAuthGuard,
  ],
  imports: [
    McpModule,
    ChatModule,
    AiModule,
    TelephonyModule,
    StripeModule,
    NotificationModule,
    TriggerLoopModule,
    DeepgramModule,
    RedisModule,
    RealtimeModule,
  ],
})
export class RoutesModule {}
