CREATE TABLE "team_jira_service_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"teamId" integer NOT NULL,
	"issueId" varchar(128) NOT NULL,
	"issueKey" varchar(64) NOT NULL,
	"summary" varchar(500) NOT NULL,
	"status" varchar(255),
	"reporterName" varchar(255),
	"requestCreatedAt" timestamp with time zone,
	"assigneeName" varchar(255),
	"priorityName" varchar(128),
	"lastCommentId" varchar(128),
	"lastCommentAt" timestamp with time zone,
	"hasNewReply" boolean DEFAULT false NOT NULL,
	"syncedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team_jira_service_requests" ADD CONSTRAINT "team_jira_service_requests_teamId_teams_id_fk" FOREIGN KEY ("teamId") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "team_jira_service_requests_team_issue_unique" ON "team_jira_service_requests" USING btree ("teamId","issueId");--> statement-breakpoint
CREATE UNIQUE INDEX "team_jira_service_requests_team_issue_key_unique" ON "team_jira_service_requests" USING btree ("teamId","issueKey");--> statement-breakpoint
CREATE INDEX "team_jira_service_requests_team_created_idx" ON "team_jira_service_requests" USING btree ("teamId","requestCreatedAt");