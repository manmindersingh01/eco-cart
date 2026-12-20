CREATE TABLE "payout_batch_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"seller_id" uuid NOT NULL,
	"amount_paise" bigint NOT NULL,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payout_batch_items_amount" CHECK (amount_paise > 0)
);
--> statement-breakpoint
ALTER TABLE "payout_batch_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payout_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cutoff_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"prepared_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payout_runs_cutoff_at_unique" UNIQUE("cutoff_at"),
	CONSTRAINT "payout_runs_status" CHECK (status in ('pending', 'prepared', 'failed')),
	CONSTRAINT "payout_runs_attempts" CHECK (attempts >= 0),
	CONSTRAINT "payout_runs_retry_state" CHECK ((status = 'pending') = (next_attempt_at is not null)),
	CONSTRAINT "payout_runs_prepared_state" CHECK ((status = 'prepared') = (prepared_at is not null))
);
--> statement-breakpoint
ALTER TABLE "payout_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payout_schedule" (
	"id" integer PRIMARY KEY NOT NULL,
	"interval_days" integer NOT NULL,
	"next_run_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payout_schedule_singleton" CHECK (id = 1),
	CONSTRAINT "payout_schedule_interval" CHECK (interval_days in (1, 5, 7))
);
--> statement-breakpoint
ALTER TABLE "payout_schedule" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payout_batch_items" ADD CONSTRAINT "payout_batch_items_run_id_payout_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payout_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_batch_items" ADD CONSTRAINT "payout_batch_items_seller_id_sellers_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."sellers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payout_batch_items_run_seller_idx" ON "payout_batch_items" USING btree ("run_id","seller_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payout_batch_items_open_seller_idx" ON "payout_batch_items" USING btree ("seller_id") WHERE released_at is null;--> statement-breakpoint
CREATE INDEX "payout_runs_cutoff_at_id_idx" ON "payout_runs" USING btree ("cutoff_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "payout_runs_pending_attempt_idx" ON "payout_runs" USING btree ("next_attempt_at","id") WHERE status = 'pending';--> statement-breakpoint
CREATE POLICY "web_select" ON "payout_batch_items" AS PERMISSIVE FOR SELECT TO "ecokart_web" USING (current_setting('app.role', true) = 'admin');--> statement-breakpoint
CREATE POLICY "worker_all" ON "payout_batch_items" AS PERMISSIVE FOR ALL TO "ecokart_worker" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "web_select" ON "payout_runs" AS PERMISSIVE FOR SELECT TO "ecokart_web" USING (current_setting('app.role', true) = 'admin');--> statement-breakpoint
CREATE POLICY "web_update" ON "payout_runs" AS PERMISSIVE FOR UPDATE TO "ecokart_web" USING (current_setting('app.role', true) = 'admin') WITH CHECK (current_setting('app.role', true) = 'admin');--> statement-breakpoint
CREATE POLICY "worker_all" ON "payout_runs" AS PERMISSIVE FOR ALL TO "ecokart_worker" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "web_select" ON "payout_schedule" AS PERMISSIVE FOR SELECT TO "ecokart_web" USING (current_setting('app.role', true) = 'admin');--> statement-breakpoint
CREATE POLICY "web_update" ON "payout_schedule" AS PERMISSIVE FOR UPDATE TO "ecokart_web" USING (current_setting('app.role', true) = 'admin') WITH CHECK (current_setting('app.role', true) = 'admin');--> statement-breakpoint
CREATE POLICY "worker_all" ON "payout_schedule" AS PERMISSIVE FOR ALL TO "ecokart_worker" USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, UPDATE ON payout_schedule, payout_runs TO ecokart_web;
--> statement-breakpoint
GRANT SELECT ON payout_batch_items TO ecokart_web;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON payout_schedule, payout_runs, payout_batch_items TO ecokart_worker;
--> statement-breakpoint
CREATE TRIGGER payout_schedule_set_updated_at BEFORE UPDATE ON payout_schedule FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER payout_runs_set_updated_at BEFORE UPDATE ON payout_runs FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER payout_batch_items_set_updated_at BEFORE UPDATE ON payout_batch_items FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
WITH cadence AS (
  SELECT coalesce((SELECT value::integer FROM platform_settings WHERE key = 'payout_interval_days'), 5) AS days
)
INSERT INTO payout_schedule (id, interval_days, next_run_at)
SELECT 1, days, (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') + make_interval(days => days, hours => 9)) AT TIME ZONE 'Asia/Kolkata'
FROM cadence;
