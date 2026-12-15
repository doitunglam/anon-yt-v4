CREATE TABLE "playbook_move_uses" (
	"id" text PRIMARY KEY NOT NULL,
	"move_version_id" text NOT NULL,
	"cut_ref" text NOT NULL,
	"episode_id" text,
	"variant" text NOT NULL,
	"fills" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"anchors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "playbook_move_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"move_id" text NOT NULL,
	"version_number" integer NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"build_status" text DEFAULT 'idle' NOT NULL,
	"intent" text NOT NULL,
	"evidence_types" jsonb NOT NULL,
	"use_when" text DEFAULT '' NOT NULL,
	"avoid_when" text DEFAULT '' NOT NULL,
	"carries" text DEFAULT 'graphic' NOT NULL,
	"family" text DEFAULT 'document' NOT NULL,
	"slots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"variants" jsonb DEFAULT '["default"]'::jsonb NOT NULL,
	"beats" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sample" jsonb,
	"review_run" jsonb,
	"notes" text,
	"active_run_id" text,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"failed_task" text,
	"failed_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "playbook_moves" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "playbook_move_uses" ADD CONSTRAINT "playbook_move_uses_move_version_id_playbook_move_versions_id_fk" FOREIGN KEY ("move_version_id") REFERENCES "public"."playbook_move_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playbook_move_uses" ADD CONSTRAINT "playbook_move_uses_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playbook_move_versions" ADD CONSTRAINT "playbook_move_versions_move_id_playbook_moves_id_fk" FOREIGN KEY ("move_id") REFERENCES "public"."playbook_moves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playbook_move_versions" ADD CONSTRAINT "playbook_move_versions_active_run_id_runs_id_fk" FOREIGN KEY ("active_run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "playbook_move_uses_version_idx" ON "playbook_move_uses" USING btree ("move_version_id");--> statement-breakpoint
CREATE INDEX "playbook_move_uses_cut_ref_idx" ON "playbook_move_uses" USING btree ("cut_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "playbook_move_versions_move_id_version_uidx" ON "playbook_move_versions" USING btree ("move_id","version_number");--> statement-breakpoint
CREATE INDEX "playbook_move_versions_status_idx" ON "playbook_move_versions" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "playbook_moves_key_uidx" ON "playbook_moves" USING btree ("key");