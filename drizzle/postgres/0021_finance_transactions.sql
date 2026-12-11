CREATE TYPE "public"."finance_transaction_type" AS ENUM('income', 'expense');--> statement-breakpoint
CREATE TABLE "finance_transactions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"type" "finance_transaction_type" NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"description" varchar(240) NOT NULL,
	"category" varchar(80) NOT NULL,
	"date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "finance_transactions" ADD CONSTRAINT "finance_transactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finance_transactions_user_date_idx" ON "finance_transactions" USING btree ("user_id","date");--> statement-breakpoint
CREATE INDEX "finance_transactions_user_id_idx" ON "finance_transactions" USING btree ("user_id");