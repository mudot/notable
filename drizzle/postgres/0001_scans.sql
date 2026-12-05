CREATE TABLE "scans" (
  "id" varchar(36) PRIMARY KEY,
  "userId" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "storagePath" varchar(512) NOT NULL UNIQUE,
  "name" varchar(255) NOT NULL,
  "mimeType" varchar(127) NOT NULL,
  "sizeBytes" bigint NOT NULL,
  "ocrText" text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "scans_user_created_idx" ON "scans" ("userId", "createdAt" DESC);
