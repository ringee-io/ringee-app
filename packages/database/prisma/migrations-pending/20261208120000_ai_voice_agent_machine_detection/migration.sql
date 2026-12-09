-- Answering-machine detection on outbound AI voice agent calls (AGENT-026,
-- BILL-023). Apply before deploying the API and orchestrator that read these
-- columns: the new code selects them on every agent and agent-call read.
-- Additive. PostgreSQL 11+ adds each column with a constant default without
-- rewriting the table.
--
-- Run the whole file as ONE transaction, e.g.
--   psql -v ON_ERROR_STOP=1 --single-transaction -f migration.sql
-- so a failure leaves nothing behind and a retry starts clean. Run statement
-- by statement, a failure after the CREATE TYPEs would leave them committed,
-- and the retry would stop on types that already exist.
--
-- Agent settings default to "on, Standard detection, end the call", so every
-- existing agent has detection enabled the moment it is allowed. Nothing
-- changes on a call until AI_VOICE_AGENT_AMD_ENABLED is turned on: with it
-- off, no detection is requested, charged or synced to the provider.
--
-- The five agent-call columns stay null on every existing row: no detection
-- was requested for any call placed before this.
--
-- Rollback: turn AI_VOICE_AGENT_AMD_ENABLED off and restart the API and the
-- orchestrator; it takes effect from the restart, with no data change.
-- Detections that already ran are still charged. The columns are only
-- dropped once no deployed code reads them.

-- CreateEnum
CREATE TYPE "AiVoiceAgentAmdMode" AS ENUM ('standard', 'premium');

-- CreateEnum
CREATE TYPE "AiVoiceAgentVoicemailAction" AS ENUM ('end_call', 'leave_message', 'continue_conversation');

-- CreateEnum
CREATE TYPE "AiVoiceAgentAnsweredBy" AS ENUM ('human', 'machine', 'fax', 'unknown');

-- AlterTable
ALTER TABLE "AiVoiceAgent" ADD COLUMN     "amdEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "amdMode" "AiVoiceAgentAmdMode" NOT NULL DEFAULT 'standard',
ADD COLUMN     "voicemailAction" "AiVoiceAgentVoicemailAction" NOT NULL DEFAULT 'end_call',
ADD COLUMN     "voicemailMessage" TEXT;

-- AlterTable
ALTER TABLE "AiVoiceAgentCall" ADD COLUMN     "amdChargedCredits" DOUBLE PRECISION,
ADD COLUMN     "amdCostUsd" DOUBLE PRECISION,
ADD COLUMN     "amdDebitedAt" TIMESTAMP(3),
ADD COLUMN     "amdMode" "AiVoiceAgentAmdMode",
ADD COLUMN     "answeredBy" "AiVoiceAgentAnsweredBy";
