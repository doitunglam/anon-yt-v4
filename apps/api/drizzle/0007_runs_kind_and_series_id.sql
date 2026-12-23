ALTER TABLE "runs" ADD COLUMN "kind" text DEFAULT 'job' NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "series_id" text REFERENCES "series"("id") ON DELETE SET NULL;--> statement-breakpoint
UPDATE "runs" SET "kind" = 'series_plan' WHERE "prompt" LIKE 'series-plan:%' OR "id" IN (SELECT "active_run_id" FROM "series" WHERE "active_run_id" IS NOT NULL);--> statement-breakpoint
UPDATE "runs" r SET "series_id" = s."id" FROM "series" s WHERE s."active_run_id" = r."id" AND r."series_id" IS NULL;
