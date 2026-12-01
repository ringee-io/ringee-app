-- Manual, additive migration. Apply before starting API/worker builds using the new client.
ALTER TYPE "AiVoiceAgentType" ADD VALUE IF NOT EXISTS 'lead_qualification';
ALTER TYPE "CustomIntegrationEventType" ADD VALUE IF NOT EXISTS 'lead_qualification_completed';
ALTER TYPE "CustomIntegrationEventType" ADD VALUE IF NOT EXISTS 'lead_qualification_updated';
ALTER TYPE "CustomIntegrationEventType" ADD VALUE IF NOT EXISTS 'lead_qualified';
ALTER TYPE "CustomIntegrationEventType" ADD VALUE IF NOT EXISTS 'lead_disqualified';
ALTER TABLE "AiVoiceAgent"
  ADD COLUMN IF NOT EXISTS "qualificationConfig" JSONB,
  ADD COLUMN IF NOT EXISTS "qualificationVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "qualificationConfiguredByUserId" UUID;
ALTER TABLE "AiVoiceAgentCall"
  ADD COLUMN IF NOT EXISTS "qualificationSnapshot" JSONB,
  ADD COLUMN IF NOT EXISTS "qualificationAnswers" JSONB,
  ADD COLUMN IF NOT EXISTS "qualificationAnalysis" JSONB,
  ADD COLUMN IF NOT EXISTS "qualificationResult" JSONB,
  ADD COLUMN IF NOT EXISTS "qualificationScore" INTEGER,
  ADD COLUMN IF NOT EXISTS "qualificationClassification" TEXT,
  ADD COLUMN IF NOT EXISTS "qualificationStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "qualificationCompletedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "qualificationOverrides" JSONB;
CREATE TABLE IF NOT EXISTS "LeadQualificationAction" (
  "id" UUID NOT NULL,
  "agentCallId" UUID NOT NULL,
  "actionId" TEXT NOT NULL,
  "configuration" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "leaseUntil" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LeadQualificationAction_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeadQualificationAction_agentCallId_fkey" FOREIGN KEY ("agentCallId") REFERENCES "AiVoiceAgentCall"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "LeadQualificationAction_agentCallId_actionId_key" ON "LeadQualificationAction"("agentCallId", "actionId");
CREATE INDEX IF NOT EXISTS "LeadQualificationAction_status_leaseUntil_idx" ON "LeadQualificationAction"("status", "leaseUntil");
CREATE INDEX IF NOT EXISTS "AiVoiceAgentCall_qualification_filter_idx" ON "AiVoiceAgentCall"("organizationId", "qualificationClassification", "qualificationScore");
CREATE INDEX IF NOT EXISTS "AiVoiceAgentCall_contactId_qualificationCompletedAt_idx" ON "AiVoiceAgentCall"("contactId", "qualificationCompletedAt");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AiVoiceAgentCall_qualificationScore_range' AND conrelid = '"AiVoiceAgentCall"'::regclass) THEN
    ALTER TABLE "AiVoiceAgentCall" ADD CONSTRAINT "AiVoiceAgentCall_qualificationScore_range" CHECK ("qualificationScore" BETWEEN 0 AND 100);
  END IF;
END $$;

ALTER TABLE "Campaign" ADD COLUMN IF NOT EXISTS "qualificationSettings" JSONB;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Campaign_qualification_ringee_number' AND conrelid = '"Campaign"'::regclass) THEN
    ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_qualification_ringee_number" CHECK ("qualificationSettings" IS NULL OR "externalNumberId" IS NULL);
  END IF;
END $$;
ALTER TABLE "CallAttempt" ADD COLUMN IF NOT EXISTS "qualificationKey" TEXT, ADD COLUMN IF NOT EXISTS "qualificationAgentCallId" UUID;
CREATE UNIQUE INDEX IF NOT EXISTS "CallAttempt_qualificationKey_key" ON "CallAttempt"("qualificationKey");
CREATE UNIQUE INDEX IF NOT EXISTS "CallAttempt_qualificationAgentCallId_key" ON "CallAttempt"("qualificationAgentCallId");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CallAttempt_qualificationAgentCallId_fkey' AND conrelid = '"CallAttempt"'::regclass) THEN
    ALTER TABLE "CallAttempt" ADD CONSTRAINT "CallAttempt_qualificationAgentCallId_fkey" FOREIGN KEY ("qualificationAgentCallId") REFERENCES "AiVoiceAgentCall"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "CallbackTask" ADD COLUMN IF NOT EXISTS "qualificationSourceCallId" UUID;
CREATE UNIQUE INDEX IF NOT EXISTS "CallbackTask_qualificationSourceCallId_key" ON "CallbackTask"("qualificationSourceCallId");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CallbackTask_qualificationSourceCallId_fkey' AND conrelid = '"CallbackTask"'::regclass) THEN
    ALTER TABLE "CallbackTask" ADD CONSTRAINT "CallbackTask_qualificationSourceCallId_fkey" FOREIGN KEY ("qualificationSourceCallId") REFERENCES "AiVoiceAgentCall"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
