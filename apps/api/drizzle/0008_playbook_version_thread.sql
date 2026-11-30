ALTER TABLE "playbook_move_versions" ADD COLUMN "thread_id" text;--> statement-breakpoint
UPDATE "playbook_move_versions" AS "v"
SET "thread_id" = "first_run"."run_id"
FROM (
	SELECT DISTINCT ON ("e"."payload" #>> '{startInput,versionId}')
		"e"."payload" #>> '{startInput,versionId}' AS "version_id",
		"e"."run_id"
	FROM "run_events" AS "e"
	INNER JOIN "runs" AS "r" ON "r"."id" = "e"."run_id"
	WHERE "e"."seq" = 1
		AND "e"."type" = 'queued'
		AND "e"."payload" #>> '{startInput,versionId}' IS NOT NULL
	ORDER BY "e"."payload" #>> '{startInput,versionId}', "r"."created_at" ASC, "e"."run_id" ASC
) AS "first_run"
WHERE "v"."id" = "first_run"."version_id";--> statement-breakpoint
UPDATE "playbook_move_versions" SET "thread_id" = "active_run_id" WHERE "thread_id" IS NULL;
