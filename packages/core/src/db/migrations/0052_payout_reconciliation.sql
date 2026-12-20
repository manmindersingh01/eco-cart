ALTER TABLE "payout_batch_items" ADD COLUMN "payout_entry_id" bigint;--> statement-breakpoint
ALTER TABLE "payout_batch_items" ADD COLUMN "release_reason" text;--> statement-breakpoint
ALTER TABLE "payout_batch_items" ADD CONSTRAINT "payout_batch_items_payout_entry_id_seller_ledger_entries_id_fk" FOREIGN KEY ("payout_entry_id") REFERENCES "public"."seller_ledger_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_batch_items" ADD CONSTRAINT "payout_batch_items_payout_entry_id_unique" UNIQUE("payout_entry_id");--> statement-breakpoint
ALTER TABLE "payout_batch_items" ADD CONSTRAINT "payout_batch_items_resolution" CHECK (
      (released_at is null and payout_entry_id is null and release_reason is null)
      or (released_at is not null and (payout_entry_id is null) <> (release_reason is null))
    );--> statement-breakpoint
CREATE POLICY "web_update" ON "payout_batch_items" AS PERMISSIVE FOR UPDATE TO "ecokart_web" USING (current_setting('app.role', true) = 'admin') WITH CHECK (current_setting('app.role', true) = 'admin');
--> statement-breakpoint
GRANT UPDATE (released_at, payout_entry_id, release_reason) ON payout_batch_items TO ecokart_web;
