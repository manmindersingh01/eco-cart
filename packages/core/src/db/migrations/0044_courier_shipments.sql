CREATE TABLE "courier_pickup_locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"address_hash" text NOT NULL,
	"location_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courier_pickup_locations_address_key" UNIQUE("provider","seller_id","address_hash"),
	CONSTRAINT "courier_pickup_locations_provider_check" CHECK (provider = 'shiprocket')
);
--> statement-breakpoint
ALTER TABLE "courier_pickup_locations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shipment_tracking_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"shipment_id" uuid NOT NULL,
	"courier_status" text NOT NULL,
	"status_code" integer,
	"location" text,
	"happened_at" timestamp with time zone,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipment_tracking_events_report_key" UNIQUE NULLS NOT DISTINCT("shipment_id","courier_status","happened_at"),
	CONSTRAINT "shipment_tracking_events_source_check" CHECK (source in ('webhook', 'refresh', 'booking'))
);
--> statement-breakpoint
ALTER TABLE "shipment_tracking_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shipments" DROP CONSTRAINT "shipments_status_check";--> statement-breakpoint
ALTER TABLE "shipments" ALTER COLUMN "tracking_number" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "provider" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "weight_grams" integer;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "length_cm" integer;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "breadth_cm" integer;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "height_cm" integer;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "provider_order_id" text;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "provider_shipment_id" text;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "collect_paise" bigint;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "courier_status" text;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "courier_status_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "tracking_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "label_storage_key" text;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "failure_reason" text;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "returned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "courier_pickup_locations" ADD CONSTRAINT "courier_pickup_locations_seller_id_sellers_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."sellers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_tracking_events" ADD CONSTRAINT "shipment_tracking_events_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shipment_tracking_events_shipment_id_idx" ON "shipment_tracking_events" USING btree ("shipment_id","created_at","id");--> statement-breakpoint
CREATE INDEX "shipments_provider_tracking_number_idx" ON "shipments" USING btree ("provider","tracking_number") WHERE tracking_number is not null;--> statement-breakpoint
CREATE INDEX "shipments_courier_refresh_idx" ON "shipments" USING btree ("status","tracking_checked_at") WHERE provider = 'shiprocket';--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_provider_check" CHECK (provider in ('manual', 'shiprocket'));--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_tracking_number_check" CHECK (tracking_number is not null or status in ('booking', 'booking_failed', 'cancelled'));--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_manual_status_check" CHECK (provider <> 'manual' or status in ('dispatched', 'delivered'));--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_parcel_check" CHECK (provider <> 'shiprocket' or (weight_grams between 1 and 100000 and length_cm between 1 and 500 and breadth_cm between 1 and 500 and height_cm between 1 and 500 and collect_paise >= 0));--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_status_check" CHECK (status in ('booking', 'booking_failed', 'dispatched', 'delivered', 'cancelled', 'returned'));--> statement-breakpoint
CREATE POLICY "web_select" ON "courier_pickup_locations" AS PERMISSIVE FOR SELECT TO "ecokart_web" USING (app.has_full_access());--> statement-breakpoint
CREATE POLICY "worker_all" ON "courier_pickup_locations" AS PERMISSIVE FOR ALL TO "ecokart_worker" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "web_select" ON "shipment_tracking_events" AS PERMISSIVE FOR SELECT TO "ecokart_web" USING (app.has_full_access() or exists (select 1 from shipments s where s.id = shipment_tracking_events.shipment_id));--> statement-breakpoint
CREATE POLICY "web_insert" ON "shipment_tracking_events" AS PERMISSIVE FOR INSERT TO "ecokart_web" WITH CHECK (app.has_full_access());--> statement-breakpoint
CREATE POLICY "worker_all" ON "shipment_tracking_events" AS PERMISSIVE FOR ALL TO "ecokart_worker" USING (true) WITH CHECK (true);