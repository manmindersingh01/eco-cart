CREATE TABLE "payment_setting_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_user_id" uuid NOT NULL,
	"email" text NOT NULL,
	"commission_bps" integer NOT NULL,
	"payout_interval_days" integer NOT NULL,
	"revision" text NOT NULL,
	"sealed_code" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_setting_changes_admin_user_id_unique" UNIQUE("admin_user_id"),
	CONSTRAINT "payment_setting_changes_commission_check" CHECK (commission_bps between 0 and 10000),
	CONSTRAINT "payment_setting_changes_interval_check" CHECK (payout_interval_days in (1, 5, 7)),
	CONSTRAINT "payment_setting_changes_attempts_check" CHECK (attempts between 0 and 4)
);
--> statement-breakpoint
ALTER TABLE "payment_setting_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment_setting_changes" ADD CONSTRAINT "payment_setting_changes_admin_user_id_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "web_all" ON "payment_setting_changes" AS PERMISSIVE FOR ALL TO "ecokart_web" USING (current_setting('app.role', true) = 'admin' and admin_user_id = app.user_id()) WITH CHECK (current_setting('app.role', true) = 'admin' and admin_user_id = app.user_id());--> statement-breakpoint
CREATE POLICY "worker_all" ON "payment_setting_changes" AS PERMISSIVE FOR ALL TO "ecokart_worker" USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON payment_setting_changes TO ecokart_web, ecokart_worker;
--> statement-breakpoint
CREATE TRIGGER payment_setting_changes_set_updated_at
  BEFORE UPDATE ON payment_setting_changes
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
