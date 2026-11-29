ALTER TABLE "channels" ADD COLUMN "create_request_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "channels_create_request_id_uidx" ON "channels" USING btree ("create_request_id");