UPDATE "channels"
SET "create_payload" = jsonb_build_object(
  'name', "name",
  'niche', "niche",
  'description', "description",
  'language', "language"
)
WHERE "create_payload" IS NULL;
--> statement-breakpoint
UPDATE "channels"
SET "create_payload" = ("create_payload" #>> '{}')::jsonb
WHERE jsonb_typeof("create_payload") = 'string';
