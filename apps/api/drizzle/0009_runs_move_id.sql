ALTER TABLE "runs" ADD COLUMN "move_id" text REFERENCES "playbook_moves"("id") ON DELETE SET NULL;--> statement-breakpoint
UPDATE "runs" SET "kind" = 'playbook-move' WHERE "prompt" LIKE 'playbook-move:%' OR "id" IN (SELECT "active_run_id" FROM "playbook_move_versions" WHERE "active_run_id" IS NOT NULL);--> statement-breakpoint
UPDATE "runs" r SET "move_id" = v."move_id" FROM "playbook_move_versions" v WHERE v."active_run_id" = r."id" AND r."move_id" IS NULL;--> statement-breakpoint
UPDATE "runs" r SET "move_id" = v."move_id", "kind" = 'playbook-move' FROM "run_events" e INNER JOIN "playbook_move_versions" v ON v."id" = e."payload" #>> '{startInput,versionId}' WHERE e."run_id" = r."id" AND e."seq" = 1 AND e."type" = 'queued' AND r."move_id" IS NULL;
