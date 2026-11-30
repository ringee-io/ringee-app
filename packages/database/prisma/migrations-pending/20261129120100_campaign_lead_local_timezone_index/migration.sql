-- Apply manually after 20261129120000_campaign_lead_local_timezone.
-- Run outside a transaction: keep the populated campaign queue writable.
-- Partial indexes are intentionally represented only in migration SQL.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "CampaignLead_local_calling_window_idx"
  ON "CampaignLead" ("campaignId", "phoneTimezoneVersion", "phoneTimezone", "priority" DESC, "nextCallAt", "createdAt")
  WHERE "status" = 'queued'::"CampaignLeadStatus" AND "lockedBy" IS NULL;
