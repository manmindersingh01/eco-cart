ALTER TABLE "product_variants" ADD COLUMN "package_weight_grams" integer;--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "package_length_cm" integer;--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "package_breadth_cm" integer;--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "package_height_cm" integer;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_package_check" CHECK ((package_weight_grams is null and package_length_cm is null and package_breadth_cm is null and package_height_cm is null) or (package_weight_grams between 1 and 100000 and package_length_cm between 1 and 500 and package_breadth_cm between 1 and 500 and package_height_cm between 1 and 500));