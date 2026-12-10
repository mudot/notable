CREATE TYPE "public"."plugin_visibility" AS ENUM('public', 'private');--> statement-breakpoint
ALTER TABLE "plugins" ADD COLUMN "visibility" "plugin_visibility" DEFAULT 'public' NOT NULL;