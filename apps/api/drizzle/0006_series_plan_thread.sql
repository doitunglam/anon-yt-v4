ALTER TABLE "series" ADD COLUMN "plan_thread_id" text;--> statement-breakpoint
UPDATE "series" SET "plan_thread_id" = "active_run_id" WHERE "plan_thread_id" IS NULL;
