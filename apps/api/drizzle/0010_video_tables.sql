ALTER TABLE "episodes" ADD COLUMN "requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "pending_action" jsonb;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "current_step" text;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "active_run_id" text;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "thread_id" text;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "retry_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "failed_task" text;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "failed_error" text;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "checklist_exhausted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE TABLE "episode_steps" (
	"episode_id" text NOT NULL,
	"step" text NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"round" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "episode_outputs" (
	"id" text PRIMARY KEY NOT NULL,
	"episode_id" text NOT NULL,
	"output_type_id" text NOT NULL,
	"step" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"approver" text NOT NULL,
	"status" text DEFAULT 'drafting' NOT NULL,
	"approved_by" text,
	"content" jsonb,
	"review_run" jsonb,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cuts" (
	"id" text PRIMARY KEY NOT NULL,
	"episode_id" text NOT NULL,
	"chapter_order" integer NOT NULL,
	"order" integer NOT NULL,
	"word_start" integer NOT NULL,
	"word_end" integer NOT NULL,
	"start_sec" real NOT NULL,
	"end_sec" real NOT NULL,
	"narration" text NOT NULL,
	"scene_need" jsonb NOT NULL,
	"move_version_id" text,
	"move_use_id" text,
	"status" text DEFAULT 'planned' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "production_settings" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"episodes_in_production" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "production_settings_episodes_in_production_check" CHECK ("episodes_in_production" between 1 and 10)
);
--> statement-breakpoint
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_active_run_id_runs_id_fk" FOREIGN KEY ("active_run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_steps" ADD CONSTRAINT "episode_steps_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_outputs" ADD CONSTRAINT "episode_outputs_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cuts" ADD CONSTRAINT "cuts_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cuts" ADD CONSTRAINT "cuts_move_version_id_playbook_move_versions_id_fk" FOREIGN KEY ("move_version_id") REFERENCES "public"."playbook_move_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cuts" ADD CONSTRAINT "cuts_move_use_id_playbook_move_uses_id_fk" FOREIGN KEY ("move_use_id") REFERENCES "public"."playbook_move_uses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "episode_steps_episode_step_uidx" ON "episode_steps" USING btree ("episode_id","step");--> statement-breakpoint
CREATE INDEX "episode_steps_episode_id_idx" ON "episode_steps" USING btree ("episode_id");--> statement-breakpoint
CREATE UNIQUE INDEX "episode_outputs_episode_type_uidx" ON "episode_outputs" USING btree ("episode_id","output_type_id");--> statement-breakpoint
CREATE INDEX "episode_outputs_episode_id_idx" ON "episode_outputs" USING btree ("episode_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cuts_episode_chapter_order_uidx" ON "cuts" USING btree ("episode_id","chapter_order","order");--> statement-breakpoint
CREATE INDEX "cuts_episode_id_idx" ON "cuts" USING btree ("episode_id");--> statement-breakpoint
CREATE INDEX "episodes_status_requested_idx" ON "episodes" USING btree ("status","requested_at");--> statement-breakpoint
INSERT INTO "production_settings" ("id", "episodes_in_production") VALUES ('default', 1) ON CONFLICT ("id") DO NOTHING;
