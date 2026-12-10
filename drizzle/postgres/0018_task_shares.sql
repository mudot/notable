CREATE TABLE "task_shares" (
	"id" serial PRIMARY KEY NOT NULL,
	"taskId" integer NOT NULL,
	"sharedWithUserId" integer NOT NULL,
	"createdById" integer NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task_shares" ADD CONSTRAINT "task_shares_taskId_tasks_id_fk" FOREIGN KEY ("taskId") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_shares" ADD CONSTRAINT "task_shares_sharedWithUserId_users_id_fk" FOREIGN KEY ("sharedWithUserId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_shares" ADD CONSTRAINT "task_shares_createdById_users_id_fk" FOREIGN KEY ("createdById") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_shares_task_recipient_unique" ON "task_shares" USING btree ("taskId","sharedWithUserId");--> statement-breakpoint
CREATE INDEX "task_shares_recipient_id_idx" ON "task_shares" USING btree ("sharedWithUserId");--> statement-breakpoint
CREATE INDEX "task_shares_task_id_idx" ON "task_shares" USING btree ("taskId");