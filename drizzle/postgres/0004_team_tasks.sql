CREATE TABLE "team_tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"teamId" integer NOT NULL,
	"title" varchar(240) NOT NULL,
	"description" text,
	"status" "task_status" DEFAULT 'todo' NOT NULL,
	"priority" "task_priority" DEFAULT 'medium' NOT NULL,
	"assigneeId" integer,
	"createdById" integer NOT NULL,
	"dueDate" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team_tasks" ADD CONSTRAINT "team_tasks_teamId_teams_id_fk" FOREIGN KEY ("teamId") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_tasks" ADD CONSTRAINT "team_tasks_assigneeId_users_id_fk" FOREIGN KEY ("assigneeId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_tasks" ADD CONSTRAINT "team_tasks_createdById_users_id_fk" FOREIGN KEY ("createdById") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_tasks_team_id_idx" ON "team_tasks" USING btree ("teamId");--> statement-breakpoint
CREATE INDEX "team_tasks_assignee_id_idx" ON "team_tasks" USING btree ("assigneeId");--> statement-breakpoint
CREATE INDEX "team_tasks_due_date_idx" ON "team_tasks" USING btree ("dueDate");