-- Apply manually before deploying the calendar synchronization worker/API.
CREATE TABLE "CalendarExternalSnapshot" (
    "calendarId" UUID NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CalendarExternalSnapshot_pkey" PRIMARY KEY ("calendarId"),
    CONSTRAINT "CalendarExternalSnapshot_calendarId_fkey" FOREIGN KEY ("calendarId") REFERENCES "Calendar"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- These are external reservations, intentionally outside Meeting and Contact:
-- importing one must never enroll its attendees in AI voice follow-up.
CREATE TABLE "CalendarExternalEvent" (
    "id" UUID NOT NULL,
    "calendarId" UUID NOT NULL,
    "integrationId" UUID NOT NULL,
    "externalCalendarId" TEXT NOT NULL,
    "externalEventId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "start" TIMESTAMP(3) NOT NULL,
    "end" TIMESTAMP(3) NOT NULL,
    "allDay" BOOLEAN NOT NULL DEFAULT false,
    "blocksTime" BOOLEAN NOT NULL DEFAULT true,
    "location" TEXT,
    "externalUrl" TEXT,
    "syncedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CalendarExternalEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CalendarExternalEvent_calendarId_fkey" FOREIGN KEY ("calendarId") REFERENCES "Calendar"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CalendarExternalEvent_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "CalendarIntegration"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CalendarExternalEvent_destination_event_key" ON "CalendarExternalEvent"("calendarId", "integrationId", "externalCalendarId", "externalEventId");
CREATE INDEX "CalendarExternalEvent_calendarId_start_end_idx" ON "CalendarExternalEvent"("calendarId", "start", "end");
