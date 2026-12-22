ALTER TYPE "CrmProviderType" ADD VALUE IF NOT EXISTS 'pipedrive';
ALTER TYPE "CrmProviderType" ADD VALUE IF NOT EXISTS 'kommo';
ALTER TYPE "CrmProviderType" ADD VALUE IF NOT EXISTS 'zoho';
ALTER TYPE "CrmProviderType" ADD VALUE IF NOT EXISTS 'nocrm';
ALTER TYPE "CrmProviderType" ADD VALUE IF NOT EXISTS 'capsule';
ALTER TYPE "CrmProviderType" ADD VALUE IF NOT EXISTS 'monday';
ALTER TYPE "CrmProviderType" ADD VALUE IF NOT EXISTS 'bitrix24';
ALTER TYPE "CrmProviderType" ADD VALUE IF NOT EXISTS 'activecampaign';

CREATE INDEX IF NOT EXISTS "CrmConnection_provider_account_status_idx"
  ON "CrmConnection" ("provider", "externalAccountId", "status");
