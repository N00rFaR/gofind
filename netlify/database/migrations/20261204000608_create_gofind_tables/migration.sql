CREATE TABLE "audit_log" (
	"id" serial PRIMARY KEY,
	"actor_id" integer,
	"action" text NOT NULL,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "counters" (
	"name" text PRIMARY KEY,
	"value" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "login_attempts" (
	"key" text PRIMARY KEY,
	"count" integer NOT NULL,
	"until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" serial PRIMARY KEY,
	"user_id" integer NOT NULL,
	"report_id" integer,
	"message" text NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_updates" (
	"id" serial PRIMARY KEY,
	"report_id" integer NOT NULL,
	"status" text,
	"note" text,
	"visibility" text DEFAULT 'reporter' NOT NULL,
	"actor_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_updates_visibility_check" CHECK ("visibility" in ('reporter', 'staff'))
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" serial PRIMARY KEY,
	"code" text NOT NULL UNIQUE,
	"type" text NOT NULL,
	"user_id" integer NOT NULL,
	"item_name" text NOT NULL,
	"category" text NOT NULL,
	"color" text,
	"description" text NOT NULL,
	"features" text,
	"area" text NOT NULL,
	"location_detail" text,
	"event_date" text NOT NULL,
	"event_time" text,
	"handed_in" text,
	"contact_phone" text,
	"image_key" text,
	"status" text DEFAULT 'submitted' NOT NULL,
	"matched_report_id" integer,
	"client_key" text,
	"staff_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reports_user_client_key" UNIQUE("user_id","client_key"),
	CONSTRAINT "reports_type_check" CHECK ("type" in ('lost', 'found'))
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY,
	"user_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY,
	"aui_id" text NOT NULL UNIQUE,
	"email" text NOT NULL UNIQUE,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"password_hash" text,
	"source" text DEFAULT 'local' NOT NULL,
	"theme" text DEFAULT 'light' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_login_at" timestamp with time zone,
	CONSTRAINT "users_role_check" CHECK ("role" in ('student', 'staff')),
	CONSTRAINT "users_theme_check" CHECK ("theme" in ('light', 'dark'))
);
--> statement-breakpoint
CREATE INDEX "idx_notifications_user" ON "notifications" ("user_id","read_at");--> statement-breakpoint
CREATE INDEX "idx_updates_report" ON "report_updates" ("report_id");--> statement-breakpoint
CREATE INDEX "idx_reports_user" ON "reports" ("user_id");--> statement-breakpoint
CREATE INDEX "idx_reports_status" ON "reports" ("status");--> statement-breakpoint
CREATE INDEX "idx_sessions_user" ON "sessions" ("user_id");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_report_id_reports_id_fkey" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "report_updates" ADD CONSTRAINT "report_updates_report_id_reports_id_fkey" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "report_updates" ADD CONSTRAINT "report_updates_actor_id_users_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_matched_report_id_reports_id_fkey" FOREIGN KEY ("matched_report_id") REFERENCES "reports"("id");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;