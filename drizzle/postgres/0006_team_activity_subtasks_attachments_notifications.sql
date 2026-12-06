CREATE TYPE "public"."team_notification_type" AS ENUM('task_assigned', 'mention', 'new_poll', 'group_invite', 'new_task', 'new_message', 'task_completed', 'subtask_assigned');--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"userId" integer NOT NULL,
	"teamId" integer,
	"title" varchar(180) NOT NULL,
	"message" text NOT NULL,
	"type" "team_notification_type" NOT NULL,
	"isRead" boolean DEFAULT false NOT NULL,
	"link" varchar(512),
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_activity_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"teamId" integer NOT NULL,
	"userId" integer NOT NULL,
	"action" varchar(64) NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"teamId" integer NOT NULL,
	"taskId" integer,
	"feedId" integer,
	"uploaderId" integer NOT NULL,
	"fileUrl" varchar(512) NOT NULL,
	"fileName" varchar(255) NOT NULL,
	"fileType" varchar(127) NOT NULL,
	"sizeBytes" bigint NOT NULL,
	"status" "attachment_status" DEFAULT 'pending' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_attachments_fileUrl_unique" UNIQUE("fileUrl")
);
--> statement-breakpoint
CREATE TABLE "team_subtasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"taskId" integer NOT NULL,
	"title" varchar(240) NOT NULL,
	"isCompleted" boolean DEFAULT false NOT NULL,
	"assigneeId" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_teamId_teams_id_fk" FOREIGN KEY ("teamId") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_activity_log" ADD CONSTRAINT "team_activity_log_teamId_teams_id_fk" FOREIGN KEY ("teamId") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_activity_log" ADD CONSTRAINT "team_activity_log_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_attachments" ADD CONSTRAINT "team_attachments_teamId_teams_id_fk" FOREIGN KEY ("teamId") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_attachments" ADD CONSTRAINT "team_attachments_taskId_team_tasks_id_fk" FOREIGN KEY ("taskId") REFERENCES "public"."team_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_attachments" ADD CONSTRAINT "team_attachments_feedId_team_feed_id_fk" FOREIGN KEY ("feedId") REFERENCES "public"."team_feed"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_attachments" ADD CONSTRAINT "team_attachments_uploaderId_users_id_fk" FOREIGN KEY ("uploaderId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_subtasks" ADD CONSTRAINT "team_subtasks_taskId_team_tasks_id_fk" FOREIGN KEY ("taskId") REFERENCES "public"."team_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_subtasks" ADD CONSTRAINT "team_subtasks_assigneeId_users_id_fk" FOREIGN KEY ("assigneeId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_user_created_idx" ON "notifications" USING btree ("userId","createdAt");--> statement-breakpoint
CREATE INDEX "notifications_user_unread_idx" ON "notifications" USING btree ("userId","isRead","createdAt");--> statement-breakpoint
CREATE INDEX "team_activity_log_team_created_idx" ON "team_activity_log" USING btree ("teamId","createdAt");--> statement-breakpoint
CREATE INDEX "team_attachments_team_created_idx" ON "team_attachments" USING btree ("teamId","createdAt");--> statement-breakpoint
CREATE INDEX "team_attachments_task_idx" ON "team_attachments" USING btree ("taskId");--> statement-breakpoint
CREATE INDEX "team_attachments_feed_idx" ON "team_attachments" USING btree ("feedId");--> statement-breakpoint
CREATE INDEX "team_subtasks_task_id_idx" ON "team_subtasks" USING btree ("taskId");--> statement-breakpoint
CREATE INDEX "team_subtasks_assignee_id_idx" ON "team_subtasks" USING btree ("assigneeId");