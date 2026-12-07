CREATE TABLE "team_jira_connections" (
	"teamId" integer PRIMARY KEY NOT NULL,
	"clientId" varchar(255) NOT NULL,
	"clientSecretCiphertext" text NOT NULL,
	"accessTokenCiphertext" text,
	"refreshTokenCiphertext" text,
	"accessTokenExpiresAt" timestamp with time zone,
	"cloudId" varchar(255),
	"siteName" varchar(255),
	"siteUrl" varchar(512),
	"scope" varchar(1024),
	"oauthStateJti" varchar(64),
	"connectedById" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_jira_issue_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"teamId" integer NOT NULL,
	"taskId" integer NOT NULL,
	"jiraIssueId" varchar(128) NOT NULL,
	"issueKey" varchar(64) NOT NULL,
	"issueUrl" varchar(1024) NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team_jira_connections" ADD CONSTRAINT "team_jira_connections_teamId_teams_id_fk" FOREIGN KEY ("teamId") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_jira_connections" ADD CONSTRAINT "team_jira_connections_connectedById_users_id_fk" FOREIGN KEY ("connectedById") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_jira_issue_links" ADD CONSTRAINT "team_jira_issue_links_teamId_teams_id_fk" FOREIGN KEY ("teamId") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_jira_issue_links" ADD CONSTRAINT "team_jira_issue_links_taskId_team_tasks_id_fk" FOREIGN KEY ("taskId") REFERENCES "public"."team_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "team_jira_issue_links_team_issue_unique" ON "team_jira_issue_links" USING btree ("teamId","jiraIssueId");--> statement-breakpoint
CREATE UNIQUE INDEX "team_jira_issue_links_team_task_unique" ON "team_jira_issue_links" USING btree ("teamId","taskId");--> statement-breakpoint
CREATE INDEX "team_jira_issue_links_team_id_idx" ON "team_jira_issue_links" USING btree ("teamId");