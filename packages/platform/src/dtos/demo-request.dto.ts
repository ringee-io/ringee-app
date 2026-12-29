import {
  Allow,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from "class-validator";

/** Public demo request submitted from the marketing site (/request-demo). */
export class CreateDemoRequestDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  firstName!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  lastName!: string;

  @IsEmail()
  @MaxLength(255)
  email!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  phoneNumber!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  companyWebsite!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  numberOfUsers!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  referralSource!: string;

  /** ISO 3166-1 alpha-2 country detected from the visitor's browser locale. */
  @IsOptional()
  @IsString()
  @MaxLength(10)
  country?: string;

  /** Optional browser attribution; accepted only as analytics metadata. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  landingPath?: string;

  @IsOptional()
  @IsString()
  @MaxLength(24)
  acquisitionChannel?: string;

  /**
   * The browser's anonymous analytics id: correlation only, never a claim. Not
   * validated here, because analytics may not refuse a request; whatever is
   * not a visitor's id is ignored where it is used.
   */
  @Allow()
  visitorId?: unknown;

  /** Honeypot — hidden on the form, so only bots fill it. */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  fax?: string;
}
