CREATE TABLE "order_acknowledgements" (
	"order_id" uuid NOT NULL,
	"seller_id" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_acknowledgements_order_id_seller_id_pk" PRIMARY KEY("order_id","seller_id")
);
--> statement-breakpoint
ALTER TABLE "order_acknowledgements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_acknowledgements" ADD CONSTRAINT "order_acknowledgements_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_acknowledgements" ADD CONSTRAINT "order_acknowledgements_seller_id_sellers_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."sellers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_acknowledgements" ADD CONSTRAINT "order_acknowledgements_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "web_select" ON "order_acknowledgements" AS PERMISSIVE FOR SELECT TO "ecokart_web" USING (app.has_full_access() or (seller_id = app.seller_id()));--> statement-breakpoint
CREATE POLICY "web_insert" ON "order_acknowledgements" AS PERMISSIVE FOR INSERT TO "ecokart_web" WITH CHECK (seller_id = app.seller_id() and actor_user_id = app.user_id()
      and exists (
        select 1 from order_items oi join orders o on o.id = oi.order_id
        where oi.order_id = order_acknowledgements.order_id
          and oi.seller_id = order_acknowledgements.seller_id
          and oi.status <> 'cancelled' and o.status = 'confirmed'
      ));--> statement-breakpoint
CREATE POLICY "worker_all" ON "order_acknowledgements" AS PERMISSIVE FOR ALL TO "ecokart_worker" USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT ON order_acknowledgements TO ecokart_web, ecokart_worker;
--> statement-breakpoint
CREATE TRIGGER order_acknowledgements_append_only
  BEFORE UPDATE OR DELETE ON order_acknowledgements
  FOR EACH ROW EXECUTE FUNCTION app.reject_change();
