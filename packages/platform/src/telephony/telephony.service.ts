import {
  CarrierConnectionConfig,
  CarrierConnectionIdentity,
  CarrierOutboundTransfer,
  DeskPhoneInboundTransfer,
} from "./interfaces/carrier-connection";
import { Injectable } from "@nestjs/common";
import { TelephonyCountryRate } from "./interfaces/telephony.rate";
import {
  RecordingDownload,
  TelephonyService as TelephonyServiceInterface,
} from "./interfaces/telephony.service";
import { TelnyxService } from "./telnyx";
import {
  AddressValidationInput,
  AddressValidationResult,
  CostInformation,
  NumberCoverageCountry,
  NumberListPrice,
  SearchAvailableParams,
  PurchaseNumbers,
  AssignedNumber,
  AvailableNumber,
  AvailableNumberLookup,
  NumberOrderRequirements,
  RegulatoryRequirementsQuery,
  RegulatoryRequirementsResult,
  RegulatoryRequirementValue,
  TelnyxAddressInput,
  UploadedDocument,
} from "./interfaces/available.number";

@Injectable()
export class TelephonyService implements TelephonyServiceInterface {
  constructor(private readonly telnyxService: TelnyxService) {}

  submitCallIdVerificationCode(
    phoneNumber: string,
    verificationCode: string,
  ): Promise<{ isVerified: boolean }> {
    return this.getServiceProvider().submitCallIdVerificationCode(
      phoneNumber,
      verificationCode,
    );
  }

  requestCallIdVerification(
    phoneNumber: string,
    method: "sms" | "call",
    extension?: string,
  ): Promise<void> {
    return this.getServiceProvider().requestCallIdVerification(
      phoneNumber,
      method,
      extension,
    );
  }

  listVerifiedNumbers(): Promise<
    Array<{ phoneNumber: string; verified: boolean }>
  > {
    return this.getServiceProvider().listVerifiedNumbers();
  }

  deleteVerifiedNumber(phoneNumber: string): Promise<void> {
    return this.getServiceProvider().deleteVerifiedNumber(phoneNumber);
  }

  getRates(): Promise<TelephonyCountryRate[]> {
    return this.getServiceProvider().getRates();
  }

  getRateByCountry(codeOrName: string): Promise<TelephonyCountryRate | null> {
    return this.getServiceProvider().getRateByCountry(codeOrName);
  }

  createCarrierConnection(config: CarrierConnectionConfig) {
    return this.getServiceProvider().createCarrierConnection(config);
  }
  updateCarrierConnection(id: string, config: CarrierConnectionConfig) {
    return this.getServiceProvider().updateCarrierConnection(id, config);
  }
  deleteCarrierConnection(id: string) {
    return this.getServiceProvider().deleteCarrierConnection(id);
  }
  verifyCarrierConnection(id: string, expected: CarrierConnectionIdentity) {
    return this.getServiceProvider().verifyCarrierConnection(id, expected);
  }
  findCarrierConnection(reference: string) {
    return this.getServiceProvider().findCarrierConnection(reference);
  }
  checkCarrierRegistration(id: string) {
    return this.getServiceProvider().checkCarrierRegistration(id);
  }
  getCarrierDialDestination(id: string, destination: string) {
    return this.getServiceProvider().getCarrierDialDestination(id, destination);
  }
  getCarrierOutboundEntry(callKey: string) {
    return this.getServiceProvider().getCarrierOutboundEntry(callKey);
  }
  connectOutboundToCarrier(
    callControlId: string,
    params: CarrierOutboundTransfer,
  ) {
    return this.getServiceProvider().connectOutboundToCarrier(
      callControlId,
      params,
    );
  }
  refuseCarrierOutbound(callControlId: string, commandId: string) {
    return this.getServiceProvider().refuseCarrierOutbound(
      callControlId,
      commandId,
    );
  }
  connectInboundToDeskPhone(
    callControlId: string,
    params: DeskPhoneInboundTransfer,
  ) {
    return this.getServiceProvider().connectInboundToDeskPhone(
      callControlId,
      params,
    );
  }

  private getServiceProvider(provider = "telnyx"): TelephonyServiceInterface {
    switch (provider) {
      default:
        return this.telnyxService;
    }
  }

  getNumberCoverage(): Promise<NumberCoverageCountry[]> {
    return this.getServiceProvider().getNumberCoverage();
  }

  searchAvailableNumbers(
    params: SearchAvailableParams,
  ): Promise<AvailableNumber[]> {
    return this.getServiceProvider().searchAvailableNumbers(params);
  }

  lookupAvailableNumbers(
    params: SearchAvailableParams,
  ): Promise<AvailableNumberLookup> {
    return this.getServiceProvider().lookupAvailableNumbers(params);
  }

  getNumberListPrices(): Promise<NumberListPrice[]> {
    return this.getServiceProvider().getNumberListPrices();
  }

  getAvailableNumberCost(phoneNumber: string): Promise<CostInformation> {
    return this.getServiceProvider().getAvailableNumberCost(phoneNumber);
  }

  purchaseNumbers(phoneNumbers: string[]): Promise<PurchaseNumbers> {
    return this.getServiceProvider().purchaseNumbers(phoneNumbers);
  }

  deletePhoneNumber(phoneNumber: string): Promise<void> {
    return this.getServiceProvider().deletePhoneNumber(phoneNumber);
  }

  assignNumberToConnection(
    phoneNumber: string,
    connectionId?: string,
  ): Promise<AssignedNumber> {
    return this.getServiceProvider().assignNumberToConnection(
      phoneNumber,
      connectionId,
    );
  }

  allowDeskPhoneInternalCalls(connectionId: string) {
    return this.getServiceProvider().allowDeskPhoneInternalCalls(connectionId);
  }

  answerInboundCall(callControlId: string, commandId: string) {
    return this.getServiceProvider().answerInboundCall(
      callControlId,
      commandId,
    );
  }

  bridgeCalls(
    callControlId: string,
    otherCallControlId: string,
    commandId: string,
  ) {
    return this.getServiceProvider().bridgeCalls(
      callControlId,
      otherCallControlId,
      commandId,
    );
  }

  dialInboundEndpoint(params: {
    sipUsername: string;
    from: string;
    correlation: string;
    commandId: string;
    timeoutSecs: number;
  }) {
    return this.getServiceProvider().dialInboundEndpoint(params);
  }

  setMessagingProfile(
    phoneNumber: string,
    messagingProfileId: string,
  ): Promise<string | null> {
    return this.getServiceProvider().setMessagingProfile(
      phoneNumber,
      messagingProfileId,
    );
  }

  getRegulatoryRequirements(
    query: RegulatoryRequirementsQuery,
  ): Promise<RegulatoryRequirementsResult> {
    return this.getServiceProvider().getRegulatoryRequirements(query);
  }

  getNumberOrderRequirements(
    numberOrderPhoneNumberId: string,
  ): Promise<NumberOrderRequirements> {
    return this.getServiceProvider().getNumberOrderRequirements(
      numberOrderPhoneNumberId,
    );
  }

  uploadDocument(file: {
    buffer: Buffer;
    filename: string;
    contentType: string;
  }): Promise<UploadedDocument> {
    return this.getServiceProvider().uploadDocument(file);
  }

  validateAddress(
    input: AddressValidationInput,
  ): Promise<AddressValidationResult> {
    return this.getServiceProvider().validateAddress(input);
  }

  createAddress(input: TelnyxAddressInput): Promise<{ addressId: string }> {
    return this.getServiceProvider().createAddress(input);
  }

  submitNumberOrderRequirements(
    numberOrderPhoneNumberId: string,
    requirements: RegulatoryRequirementValue[],
  ): Promise<NumberOrderRequirements> {
    return this.getServiceProvider().submitNumberOrderRequirements(
      numberOrderPhoneNumberId,
      requirements,
    );
  }

  createTelephonyCredential(
    userId: string,
    tag: string = "webrtc",
  ): Promise<{
    sipUsername: string;
    sipPassword: string;
    expiresAt: string;
    connectionId: string;
  }> {
    return this.getServiceProvider().createTelephonyCredential(userId, tag);
  }

  transferCallToUser(
    callControlId: string,
    userId: string,
    creds: {
      sipUsername: string;
      sipPassword: string;
      expiresAt?: string;
      connectionId?: string;
    },
  ): Promise<{ sipUsername: string; sipPassword: string }> {
    return this.getServiceProvider().transferCallToUser(
      callControlId,
      userId,
      creds,
    );
  }

  hangupCall(callControlId: string, commandId?: string): Promise<void> {
    return this.getServiceProvider().hangupCall(callControlId, commandId);
  }

  isCallAlive(callControlId: string): Promise<boolean | null> {
    return this.getServiceProvider().isCallAlive(callControlId);
  }

  startRecording(callControlId: string): Promise<void> {
    return this.getServiceProvider().startRecording(callControlId);
  }

  stopRecording(callControlId: string): Promise<void> {
    return this.getServiceProvider().stopRecording(callControlId);
  }

  startStreaming(
    callControlId: string,
    streamUrl: string,
    track?: "both_tracks" | "inbound_track" | "outbound_track",
  ): Promise<void> {
    return this.getServiceProvider().startStreaming(
      callControlId,
      streamUrl,
      track,
    );
  }

  stopStreaming(callControlId: string): Promise<void> {
    return this.getServiceProvider().stopStreaming(callControlId);
  }

  downloadRecording(recording: RecordingDownload): Promise<ArrayBuffer> {
    return this.getServiceProvider().downloadRecording(recording);
  }

  playbackStart(
    callControlId: string,
    audioUrl: string,
    clientState?: Record<string, unknown>,
  ): Promise<void> {
    return this.getServiceProvider().playbackStart(
      callControlId,
      audioUrl,
      clientState,
    );
  }

  dial(params: {
    to: string;
    from: string;
    connectionId?: string;
    clientState?: Record<string, unknown>;
    answeringMachineDetection?:
      | "disabled"
      | "detect"
      | "detect_beep"
      | "detect_words"
      | "greeting_end"
      | "premium";
    timeoutSecs?: number;
    timeLimitSecs?: number;
  }): Promise<{
    callControlId: string;
    callSessionId: string | null;
    callLegId: string | null;
  }> {
    return this.getServiceProvider().dial(params);
  }

  sendMessage(params: {
    from: string;
    to: string;
    text?: string;
    mediaUrls?: string[];
    messagingProfileId?: string;
    type?: "SMS" | "MMS";
    webhookUrl?: string;
    webhookFailoverUrl?: string;
  }): Promise<{ id: string; messagingProfileId?: string; raw: any }> {
    return this.getServiceProvider().sendMessage(params);
  }

  getPhoneNumberFeatures(phoneNumber: string): Promise<{
    sms?: boolean;
    mms?: boolean;
    voice?: boolean;
    fax?: boolean;
    hdVoice?: boolean;
    internationalSms?: boolean;
    emergency?: boolean;
    raw?: any;
  }> {
    return this.getServiceProvider().getPhoneNumberFeatures(phoneNumber);
  }
}
