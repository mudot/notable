CREATE TABLE "team_jira_browser_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"teamId" integer NOT NULL,
	"userId" integer NOT NULL,
	"status" varchar(32) DEFAULT 'starting' NOT NULL,
	"challengeNumber" varchar(2),
	"requests" jsonb,
	"errorMessage" varchar(512),
	"expiresAt" timestamp with time zone NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team_jira_browser_sessions" ADD CONSTRAINT "team_jira_browser_sessions_teamId_teams_id_fk" FOREIGN KEY ("teamId") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "team_jira_browser_sessions" ADD CONSTRAINT "team_jira_browser_sessions_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "team_jira_browser_sessions_user_team_idx" ON "team_jira_browser_sessions" USING btree ("userId", "teamId");
--> statement-breakpoint
CREATE INDEX "team_jira_browser_sessions_expiry_idx" ON "team_jira_browser_sessions" USING btree ("expiresAt");
