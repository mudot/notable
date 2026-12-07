CREATE TABLE "team_extensions" (
	"id" serial PRIMARY KEY NOT NULL,
	"teamId" integer NOT NULL,
	"extensionId" varchar(80) NOT NULL,
	"isEnabled" boolean DEFAULT true NOT NULL,
	"settingsJson" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_time_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"teamId" integer NOT NULL,
	"taskId" integer NOT NULL,
	"userId" integer NOT NULL,
	"startedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"endedAt" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "team_extensions" ADD CONSTRAINT "team_extensions_teamId_teams_id_fk" FOREIGN KEY ("teamId") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_time_sessions" ADD CONSTRAINT "team_time_sessions_teamId_teams_id_fk" FOREIGN KEY ("teamId") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_time_sessions" ADD CONSTRAINT "team_time_sessions_taskId_team_tasks_id_fk" FOREIGN KEY ("taskId") REFERENCES "public"."team_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_time_sessions" ADD CONSTRAINT "team_time_sessions_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "team_extensions_team_extension_unique" ON "team_extensions" USING btree ("teamId","extensionId");--> statement-breakpoint
CREATE INDEX "team_extensions_team_id_idx" ON "team_extensions" USING btree ("teamId");--> statement-breakpoint
CREATE UNIQUE INDEX "team_time_sessions_one_active_user_idx" ON "team_time_sessions" USING btree ("userId") WHERE "team_time_sessions"."endedAt" is null;--> statement-breakpoint
CREATE INDEX "team_time_sessions_team_user_idx" ON "team_time_sessions" USING btree ("teamId","userId");--> statement-breakpoint
CREATE INDEX "team_time_sessions_task_idx" ON "team_time_sessions" USING btree ("taskId");