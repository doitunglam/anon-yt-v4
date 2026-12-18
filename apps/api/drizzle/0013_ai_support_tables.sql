CREATE TABLE "assistant_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"thread_id" text NOT NULL,
	"turn_id" text NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"understood_request" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_proposal_actions" (
	"id" text PRIMARY KEY NOT NULL,
	"proposal_id" text NOT NULL,
	"order" integer NOT NULL,
	"action_id" text NOT NULL,
	"label" text NOT NULL,
	"kind" text NOT NULL,
	"item_kind" text NOT NULL,
	"item_id" text NOT NULL,
	"item_title" text NOT NULL,
	"input" jsonb NOT NULL,
	"base_snapshot" jsonb,
	"before_snapshot" jsonb,
	"after_snapshot" jsonb,
	"diff" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text NOT NULL,
	"run_id" text,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_proposals" (
	"id" text PRIMARY KEY NOT NULL,
	"thread_id" text NOT NULL,
	"turn_id" text NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"understood_request" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_threads" (
	"id" text PRIMARY KEY NOT NULL,
	"item_kind" text,
	"item_id" text,
	"item_title" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_turns" (
	"id" text PRIMARY KEY NOT NULL,
	"thread_id" text NOT NULL,
	"run_id" text NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"user_message" text NOT NULL,
	"understood_request" jsonb,
	"reply_text" text,
	"proposal_id" text,
	"failed_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "call_manifests" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"role" text NOT NULL,
	"contract_version" text NOT NULL,
	"blocks" jsonb NOT NULL,
	"system_chars" integer NOT NULL,
	"user_chars" integer NOT NULL,
	"steps_used" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_contexts" (
	"id" text PRIMARY KEY NOT NULL,
	"item_kind" text NOT NULL,
	"item_id" text NOT NULL,
	"output_revision" text NOT NULL,
	"entries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_thread_id_assistant_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."assistant_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_turn_id_assistant_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "public"."assistant_turns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_proposal_actions" ADD CONSTRAINT "assistant_proposal_actions_proposal_id_assistant_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."assistant_proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_thread_id_assistant_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."assistant_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_proposals" ADD CONSTRAINT "assistant_proposals_turn_id_assistant_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "public"."assistant_turns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_thread_id_assistant_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."assistant_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_messages_thread_id_idx" ON "assistant_messages" USING btree ("thread_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_proposal_actions_proposal_order_uidx" ON "assistant_proposal_actions" USING btree ("proposal_id","order");--> statement-breakpoint
CREATE INDEX "assistant_proposal_actions_proposal_id_idx" ON "assistant_proposal_actions" USING btree ("proposal_id");--> statement-breakpoint
CREATE INDEX "assistant_proposals_thread_id_idx" ON "assistant_proposals" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "assistant_turns_thread_id_idx" ON "assistant_turns" USING btree ("thread_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_turns_one_active_per_thread_idx" ON "assistant_turns" USING btree ("thread_id") WHERE status IN ('queued', 'running');--> statement-breakpoint
CREATE UNIQUE INDEX "work_contexts_item_kind_item_id_uidx" ON "work_contexts" USING btree ("item_kind","item_id");