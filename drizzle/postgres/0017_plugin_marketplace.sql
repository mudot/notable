CREATE TYPE "public"."plugin_review_status" AS ENUM('pending', 'approved', 'rejected');
--> statement-breakpoint
CREATE TABLE "plugins" (
	"id" varchar(64) PRIMARY KEY NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" varchar(1000) NOT NULL,
	"authorId" integer,
	"iconUrl" varchar(2048),
	"repoUrl" varchar(2048) NOT NULL,
	"category" varchar(80) NOT NULL,
	"status" "plugin_review_status" DEFAULT 'pending' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugins_authorId_users_id_fk" FOREIGN KEY ("authorId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
INSERT INTO "plugins" ("id", "name", "description", "repoUrl", "category", "status") VALUES
	('finance', 'Finanças', 'Organize suas finanças e acompanhe informações importantes em um só lugar.', 'https://github.com/mudot/notable', 'Produtividade', 'approved'),
	('spreadsheet', 'Planilhas', 'Acesse um espaço para trabalhar com dados e planilhas dentro do Notable Tasks.', 'https://github.com/mudot/notable', 'Produtividade', 'approved')
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "user_plugins" ADD CONSTRAINT "user_plugins_pluginId_plugins_id_fk" FOREIGN KEY ("pluginId") REFERENCES "public"."plugins"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "plugins_status_created_idx" ON "plugins" USING btree ("status", "createdAt");
--> statement-breakpoint
CREATE INDEX "plugins_author_id_idx" ON "plugins" USING btree ("authorId");
