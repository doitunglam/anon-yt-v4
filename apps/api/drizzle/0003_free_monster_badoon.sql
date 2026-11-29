ALTER TABLE "channels" ADD COLUMN "create_payload" jsonb;
--> statement-breakpoint
UPDATE "channels"
SET "create_payload" = jsonb_build_object(
  'name', "name",
  'niche', "niche",
  'description', "description",
  'language', "language"
)
WHERE "create_payload" IS NULL;
