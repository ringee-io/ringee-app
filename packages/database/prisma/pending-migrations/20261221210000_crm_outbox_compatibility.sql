ALTER TYPE "CrmOutboxStatus" ADD VALUE IF NOT EXISTS 'pending_v2';
ALTER TYPE "CrmOutboxStatus" ADD VALUE IF NOT EXISTS 'in_progress_v2';

ALTER TABLE "CrmConnection" ADD COLUMN IF NOT EXISTS "contactImportCursor" TEXT;
