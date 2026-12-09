ALTER TABLE "team_jira_browser_sessions" ADD COLUMN "siteUrl" varchar(512);
--> statement-breakpoint
ALTER TABLE "team_jira_browser_sessions" ADD COLUMN "storageStateCiphertext" text;
