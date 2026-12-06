CREATE TYPE "calendar_sync_direction" AS ENUM ('app', 'google');

ALTER TABLE "google_calendar_connections"
  ADD COLUMN "syncToken" text,
  ADD COLUMN "channelId" varchar(255),
  ADD COLUMN "resourceId" varchar(512),
  ADD COLUMN "channelExpiresAt" timestamptz,
  ADD COLUMN "channelTokenHash" varchar(64);

ALTER TABLE "task_calendar_events"
  ADD COLUMN "lastSyncedAt" timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN "syncDirection" "calendar_sync_direction" NOT NULL DEFAULT 'app';

CREATE UNIQUE INDEX "task_calendar_events_user_event_unique"
  ON "task_calendar_events" ("userId", "eventId");
CREATE UNIQUE INDEX "google_calendar_connections_channel_unique"
  ON "google_calendar_connections" ("channelId");
