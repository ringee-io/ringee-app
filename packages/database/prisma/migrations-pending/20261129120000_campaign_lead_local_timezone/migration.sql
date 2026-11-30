-- Optional lead-local calling schedule. Existing campaigns retain their
-- campaign-timezone schedule. Resolutions are estimates of the phone's origin,
-- cached per campaign lead and invalidated by destination/dataset changes.
-- Apply manually before releasing the application; never from deployment CI.
ALTER TABLE "Campaign"
  ADD COLUMN "respectLeadTimezone" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "CampaignLead"
  ADD COLUMN "phoneTimezone" TEXT,
  ADD COLUMN "phoneTimezonePhone" TEXT,
  ADD COLUMN "phoneTimezoneVersion" TEXT;
