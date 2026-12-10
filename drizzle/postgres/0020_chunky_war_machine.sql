CREATE TABLE "developer_api_keys" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"apiKeyHash" varchar(64) NOT NULL,
	"name" varchar(120) NOT NULL,
	"lastUsedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "developer_api_keys_apiKeyHash_unique" UNIQUE("apiKeyHash")
);
--> statement-breakpoint
ALTER TABLE "plugins" ADD COLUMN "manifest" jsonb;--> statement-breakpoint
ALTER TABLE "developer_api_keys" ADD CONSTRAINT "developer_api_keys_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "developer_api_keys_user_id_idx" ON "developer_api_keys" USING btree ("userId");