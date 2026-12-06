CREATE TYPE "public"."team_feed_type" AS ENUM('message', 'poll', 'system');--> statement-breakpoint
CREATE TABLE "team_feed" (
	"id" serial PRIMARY KEY NOT NULL,
	"teamId" integer NOT NULL,
	"authorId" integer NOT NULL,
	"content" text NOT NULL,
	"type" "team_feed_type" DEFAULT 'message' NOT NULL,
	"pollId" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_poll_options" (
	"id" serial PRIMARY KEY NOT NULL,
	"pollId" integer NOT NULL,
	"text" varchar(200) NOT NULL,
	"votesCount" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_poll_votes" (
	"id" serial PRIMARY KEY NOT NULL,
	"pollId" integer NOT NULL,
	"optionId" integer NOT NULL,
	"userId" integer NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_polls" (
	"id" serial PRIMARY KEY NOT NULL,
	"teamId" integer NOT NULL,
	"question" varchar(500) NOT NULL,
	"createdById" integer NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_task_comments" (
	"id" serial PRIMARY KEY NOT NULL,
	"taskId" integer NOT NULL,
	"authorId" integer NOT NULL,
	"content" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team_feed" ADD CONSTRAINT "team_feed_teamId_teams_id_fk" FOREIGN KEY ("teamId") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_feed" ADD CONSTRAINT "team_feed_authorId_users_id_fk" FOREIGN KEY ("authorId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_feed" ADD CONSTRAINT "team_feed_pollId_team_polls_id_fk" FOREIGN KEY ("pollId") REFERENCES "public"."team_polls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_poll_options" ADD CONSTRAINT "team_poll_options_pollId_team_polls_id_fk" FOREIGN KEY ("pollId") REFERENCES "public"."team_polls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_poll_votes" ADD CONSTRAINT "team_poll_votes_pollId_team_polls_id_fk" FOREIGN KEY ("pollId") REFERENCES "public"."team_polls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_poll_votes" ADD CONSTRAINT "team_poll_votes_optionId_team_poll_options_id_fk" FOREIGN KEY ("optionId") REFERENCES "public"."team_poll_options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_poll_votes" ADD CONSTRAINT "team_poll_votes_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_polls" ADD CONSTRAINT "team_polls_teamId_teams_id_fk" FOREIGN KEY ("teamId") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_polls" ADD CONSTRAINT "team_polls_createdById_users_id_fk" FOREIGN KEY ("createdById") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_task_comments" ADD CONSTRAINT "team_task_comments_taskId_team_tasks_id_fk" FOREIGN KEY ("taskId") REFERENCES "public"."team_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_task_comments" ADD CONSTRAINT "team_task_comments_authorId_users_id_fk" FOREIGN KEY ("authorId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_feed_team_created_idx" ON "team_feed" USING btree ("teamId","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "team_feed_poll_id_unique" ON "team_feed" USING btree ("pollId");--> statement-breakpoint
CREATE INDEX "team_poll_options_poll_id_idx" ON "team_poll_options" USING btree ("pollId");--> statement-breakpoint
CREATE UNIQUE INDEX "team_poll_votes_poll_user_unique" ON "team_poll_votes" USING btree ("pollId","userId");--> statement-breakpoint
CREATE INDEX "team_poll_votes_option_id_idx" ON "team_poll_votes" USING btree ("optionId");--> statement-breakpoint
CREATE INDEX "team_polls_team_created_idx" ON "team_polls" USING btree ("teamId","createdAt");--> statement-breakpoint
CREATE INDEX "team_task_comments_task_created_idx" ON "team_task_comments" USING btree ("taskId","createdAt");