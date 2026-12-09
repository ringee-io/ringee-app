-- Public call links (CALL-017). Apply before deploying the API that reads
-- them: the Activities detail asks for a call's link as soon as it opens.
-- Additive: one new, empty table. Nothing changes for any existing row.
--
-- Run the whole file as ONE transaction, e.g.
--   psql -v ON_ERROR_STOP=1 --single-transaction -f migration.sql
-- so a failure leaves nothing behind and a retry starts clean.
--
-- The foreign key to "Call" takes a brief SHARE ROW EXCLUSIVE lock on "Call"
-- (the new table is empty, so there is nothing to scan). The lock timeout
-- keeps that moment from queueing behind a long transaction and holding every
-- call write behind it: on a timeout the transaction rolls back — retry.
--
-- A call has at most one live link. Prisma cannot express a partial unique
-- index, so "CallShareLink_live_callId_key" exists only here; the link
-- repository relies on it to settle two creations racing for the same call.
--
-- Rollback: drop the table once no deployed code reads it. Every link it held
-- stops opening, which is what revoking them all would do.

-- CreateTable
CREATE TABLE "CallShareLink" (
    "id" UUID NOT NULL,
    "callId" UUID NOT NULL,
    "userId" UUID,
    "organizationId" UUID,
    "tokenHash" TEXT NOT NULL,
    "tokenEncrypted" TEXT NOT NULL,
    "showRecording" BOOLEAN NOT NULL DEFAULT true,
    "showTranscript" BOOLEAN NOT NULL DEFAULT true,
    "showOutcome" BOOLEAN NOT NULL DEFAULT true,
    "showContact" BOOLEAN NOT NULL DEFAULT true,
    "showAgent" BOOLEAN NOT NULL DEFAULT true,
    "showNotes" BOOLEAN NOT NULL DEFAULT false,
    "showPhones" BOOLEAN NOT NULL DEFAULT false,
    "allowDownload" BOOLEAN NOT NULL DEFAULT false,
    "expiresInDays" INTEGER,
    "expiresAt" TIMESTAMP(3),
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "lastViewedAt" TIMESTAMP(3),
    "reportCount" INTEGER NOT NULL DEFAULT 0,
    "lastReportedAt" TIMESTAMP(3),
    "createdByUserId" UUID,
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CallShareLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CallShareLink_tokenHash_key" ON "CallShareLink"("tokenHash");

-- CreateIndex
CREATE INDEX "CallShareLink_callId_idx" ON "CallShareLink"("callId");

-- CreateIndex
CREATE INDEX "CallShareLink_organizationId_idx" ON "CallShareLink"("organizationId");

-- CreateIndex
CREATE INDEX "CallShareLink_userId_idx" ON "CallShareLink"("userId");

-- One live link per call (CALL-017). SQL only: see the header.
CREATE UNIQUE INDEX "CallShareLink_live_callId_key" ON "CallShareLink"("callId") WHERE "revokedAt" IS NULL;

SET LOCAL lock_timeout = '3s';

-- AddForeignKey
ALTER TABLE "CallShareLink" ADD CONSTRAINT "CallShareLink_callId_fkey" FOREIGN KEY ("callId") REFERENCES "Call"("id") ON DELETE CASCADE ON UPDATE CASCADE;
