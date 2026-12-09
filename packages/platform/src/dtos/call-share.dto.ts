import { IsBoolean, IsIn, IsOptional } from "class-validator";

/** How long a shared call link may live, in days. `null` never expires. */
export const CALL_SHARE_EXPIRY_DAYS = [7, 30] as const;
export type CallShareExpiryDays = (typeof CALL_SHARE_EXPIRY_DAYS)[number];

/**
 * What a shared call's page shows (CALL-017). Every field is optional: a new
 * link starts from the defaults, an update changes only what it names. Cost,
 * call ids and routing are not among the choices — they are never shared.
 */
export class CallShareSettingsDto {
  @IsOptional()
  @IsBoolean()
  showRecording?: boolean;

  @IsOptional()
  @IsBoolean()
  showTranscript?: boolean;

  @IsOptional()
  @IsBoolean()
  showOutcome?: boolean;

  @IsOptional()
  @IsBoolean()
  showContact?: boolean;

  @IsOptional()
  @IsBoolean()
  showAgent?: boolean;

  @IsOptional()
  @IsBoolean()
  showNotes?: boolean;

  @IsOptional()
  @IsBoolean()
  showPhones?: boolean;

  @IsOptional()
  @IsBoolean()
  allowDownload?: boolean;

  /** 7 or 30 days from now; `null` never expires. */
  @IsOptional()
  @IsIn(CALL_SHARE_EXPIRY_DAYS)
  expiresInDays?: CallShareExpiryDays | null;
}
