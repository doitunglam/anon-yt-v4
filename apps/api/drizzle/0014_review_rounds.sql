ALTER TABLE "production_settings" ADD COLUMN "series_plan_review_rounds" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "production_settings" ADD COLUMN "playbook_move_review_rounds" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "production_settings" ADD COLUMN "episode_review_rounds" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "production_settings" ADD CONSTRAINT "production_settings_series_plan_review_rounds_check" CHECK ("series_plan_review_rounds" between 1 and 5);--> statement-breakpoint
ALTER TABLE "production_settings" ADD CONSTRAINT "production_settings_playbook_move_review_rounds_check" CHECK ("playbook_move_review_rounds" between 1 and 5);--> statement-breakpoint
ALTER TABLE "production_settings" ADD CONSTRAINT "production_settings_episode_review_rounds_check" CHECK ("episode_review_rounds" between 1 and 5);
