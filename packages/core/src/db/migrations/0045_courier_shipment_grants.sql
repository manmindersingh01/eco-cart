-- Courier booking with Shiprocket (backend spec step 21). The web app reads
-- the courier's reports and adds them from the tracking webhook; only the
-- worker registers pickup addresses. The reports are append only, like the
-- order events.
GRANT SELECT, INSERT ON shipment_tracking_events TO ecokart_web, ecokart_worker;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE shipment_tracking_events_id_seq TO ecokart_web, ecokart_worker;
--> statement-breakpoint
GRANT SELECT ON courier_pickup_locations TO ecokart_web;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON courier_pickup_locations TO ecokart_worker;
--> statement-breakpoint
CREATE TRIGGER shipment_tracking_events_append_only
  BEFORE UPDATE OR DELETE ON shipment_tracking_events
  FOR EACH ROW EXECUTE FUNCTION app.reject_change();
