CREATE TABLE "user_plugins" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"pluginId" varchar(64) NOT NULL,
	"isEnabled" boolean DEFAULT true NOT NULL,
	"settingsJson" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"installedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_plugins_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX "user_plugins_user_plugin_unique" ON "user_plugins" USING btree ("userId", "pluginId");
--> statement-breakpoint
CREATE INDEX "user_plugins_user_id_idx" ON "user_plugins" USING btree ("userId");
