CREATE TYPE "public"."ociosity_report_type" AS ENUM('daily', 'compiled');
--> statement-breakpoint
CREATE TABLE "ociosity_reports" (
  "id" uuid PRIMARY KEY NOT NULL,
  "userId" integer NOT NULL,
  "filename" varchar(255) NOT NULL,
  "type" "ociosity_report_type" NOT NULL,
  "rawFileUrl" text NOT NULL,
  "processedFileUrl" text NOT NULL,
  "periodStart" date NOT NULL,
  "periodEnd" date NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ociosity_reports_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX "ociosity_reports_user_created_idx" ON "ociosity_reports" USING btree ("userId", "createdAt");
--> statement-breakpoint
INSERT INTO "plugins" ("id", "name", "description", "repoUrl", "category", "status") VALUES
  ('ociosity', 'Ociosidade', 'Processamento de relatórios Excel de ocupação e ociosidade de estacionamento.', 'https://github.com/mudot/notable', 'Produtividade', 'approved')
ON CONFLICT ("id") DO NOTHING;
