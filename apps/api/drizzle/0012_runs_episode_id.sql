ALTER TABLE "runs" ADD COLUMN "episode_id" text;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "runs_episode_id_idx" ON "runs" USING btree ("episode_id");